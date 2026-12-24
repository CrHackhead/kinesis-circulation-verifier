import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { DailyResponse, EventsPage, SupplyResponse, WebhookView } from '../src/signals/types';
import { stroopsToDecimal } from '../src/domain/money';
import { handleSignalApi, type SignalApiConfig } from '../server/signal/api';
import { SERVICE_VERSION, openSignalDb, readIndexState, writeIndexState, type SignalDb } from '../server/signal/db';
import { syncAll } from '../server/signal/indexer';
import { FakeHorizon, buildScenario, makeToken } from './fake-horizon';

const TOKEN = 's3cret-admin-token-for-tests';
const NOW = new Date('2026-01-02T03:04:05.000Z');
const openServers: Array<{ server: Server; close: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(openServers.splice(0).map((entry) => entry.close()));
});

async function startApi(
  db: SignalDb,
  options: { token?: string; allowPrivate?: boolean; now?: () => Date } = {},
): Promise<{ base: string }> {
  const config: SignalApiConfig = {
    db,
    adminToken: options.token,
    allowPrivateWebhooks: options.allowPrivate ?? true,
    now: options.now ?? (() => NOW),
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    void handleSignalApi(req, res, url, config)
      .then((handled) => {
        if (!handled) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end('{"error":"not an API path"}');
        }
      })
      .catch((error: unknown) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(error) }));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const close = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  openServers.push({ server, close });
  return { base: `http://127.0.0.1:${address.port}` };
}

interface Seeded {
  db: SignalDb;
  fake: FakeHorizon;
  totals: Record<'KAU' | 'KAG', { minted: bigint; redeemed: bigint; qualifying: number; lastQualifying: number }>;
}

async function seededDb(blocks: { KAU: number; KAG: number } = { KAU: 3, KAG: 2 }): Promise<Seeded> {
  const db = openSignalDb(':memory:');
  const fake = new FakeHorizon();
  const totals = {
    KAU: buildScenario(fake, 'KAU', { blocks: blocks.KAU }),
    KAG: buildScenario(fake, 'KAG', { blocks: blocks.KAG }),
  };
  const states = await syncAll({ db, fetchImpl: fake.fetchImpl });
  expect(states.every((state) => state.status === 'live')).toBe(true);
  return { db, fake, totals };
}

function bearer(token = TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('Supply Signals HTTP API', () => {
  it('publishes discovery, latest supply and health with open CORS', async () => {
    const { db, totals } = await seededDb();
    const { base } = await startApi(db);

    const discovery = await fetch(`${base}/api/v1`);
    expect(discovery.status).toBe(200);
    expect(discovery.headers.get('access-control-allow-origin')).toBe('*');
    expect(discovery.headers.get('cache-control')).toBe('no-store');
    const document = (await discovery.json()) as { service: string; endpoints: Array<{ path: string }> };
    expect(document.service).toBe('kinesis-supply-signals');
    expect(document.endpoints.map((entry) => entry.path)).toContain('/api/v1/events');
    expect(document.endpoints.map((entry) => entry.path)).toContain('/api/v1/webhooks');

    const supplyResponse = await fetch(`${base}/api/v1/supply`);
    expect(supplyResponse.status).toBe(200);
    expect(supplyResponse.headers.get('access-control-allow-origin')).toBe('*');
    expect(supplyResponse.headers.get('cache-control')).toBe('no-store');
    const supply = (await supplyResponse.json()) as SupplyResponse;
    expect(supply.service).toBe('kinesis-supply-signals');
    expect(supply.version).toBe(SERVICE_VERSION);
    expect(supply.generatedAt).toBe(NOW.toISOString());
    expect(supply.metals.map((entry) => entry.metal)).toEqual(['KAU', 'KAG']);
    for (const entry of supply.metals) {
      const expected = totals[entry.metal];
      expect(entry.state).toBe('live');
      expect(entry.minted).toBe(stroopsToDecimal(expected.minted));
      expect(entry.redeemed).toBe(stroopsToDecimal(expected.redeemed));
      expect(entry.circulation).toBe(stroopsToDecimal(expected.minted - expected.redeemed));
      expect(entry.mintEvents + entry.redemptionEvents).toBe(expected.qualifying);
      expect(entry.asOfLedger).toBe(expected.lastQualifying);
      expect(entry.asOfTimestamp).toBeTruthy();
      expect(entry.verification.status).toBe('matched');
      expect(entry.verification.checkedLedger).toBe(expected.lastQualifying);
      expect(entry.lastError).toBeNull();
    }

    const preflight = await fetch(`${base}/api/v1/events`, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    expect(preflight.headers.get('access-control-allow-methods')).toContain('GET');

    const head = await fetch(`${base}/api/v1/supply`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');

    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    expect(health.headers.get('access-control-allow-origin')).toBe('*');
    const healthBody = (await health.json()) as { status: string; metals: Array<{ metal: string; state: string }> };
    expect(healthBody.status).toBe('ok');
    expect(healthBody.metals.map((entry) => `${entry.metal}:${entry.state}`)).toEqual(['KAU:live', 'KAG:live']);
  });

  it('paginates events in both directions with exact running totals and filters', async () => {
    const { db, totals } = await seededDb();
    const { base } = await startApi(db);

    const allResponse = await fetch(`${base}/api/v1/events?limit=200`);
    expect(allResponse.status).toBe(200);
    expect(allResponse.headers.get('access-control-allow-origin')).toBe('*');
    const all = (await allResponse.json()) as EventsPage;
    const total = totals.KAU.qualifying + totals.KAG.qualifying;
    expect(all.events).toHaveLength(total);
    expect(all.page.order).toBe('asc');
    expect(all.page.next).toBeNull();
    // Chronological across both metals: ties on the same second break by operation token then metal.
    expect(all.events.map((event) => event.id)).toEqual([
      `KAG:${makeToken(1001)}`,
      `KAU:${makeToken(1001)}`,
      `KAG:${makeToken(1002)}`,
      `KAU:${makeToken(1002)}`,
      `KAG:${makeToken(1004)}`,
      `KAU:${makeToken(1004)}`,
      `KAU:${makeToken(1007)}`,
    ]);
    expect(all.events.every((event) => event.cursor.length > 0)).toBe(true);
    expect(new Set(all.events.map((event) => event.cursor)).size).toBe(total);
    expect(all.events.some((event) => 'seq' in (event as unknown as Record<string, unknown>))).toBe(false);
    const firstEvent = all.events[0];
    expect(firstEvent).toMatchObject({
      metal: 'KAG',
      kind: 'mint',
      operationType: 'create_account',
      amount: '100.0000000',
      ledger: 1001,
      supplyAfter: { minted: '100.0000000', redeemed: '0.0000000', circulation: '100.0000000' },
    });
    expect(firstEvent?.id).toBe(`KAG:${firstEvent?.pagingToken}`);
    expect(firstEvent?.transactionHash).toMatch(/^tx-/);

    // Descending keyset paging: several pages, each following `page.next` verbatim.
    let next: string | null = `${base}/api/v1/events?limit=3&order=desc`;
    const collected: string[] = [];
    let pages = 0;
    while (next) {
      const pageResponse = await fetch(next);
      expect(pageResponse.status).toBe(200);
      const page = (await pageResponse.json()) as EventsPage;
      collected.push(...page.events.map((event) => event.id));
      if (page.page.nextCursor !== null) {
        expect(page.page.nextCursor).toBe(page.events.at(-1)?.cursor);
        expect(page.page.next).toContain(`before=${page.page.nextCursor}`);
        next = `${base}${page.page.next}`;
      } else {
        next = null;
      }
      pages += 1;
    }
    expect(pages).toBe(3);
    expect(collected).toEqual([...all.events].reverse().map((event) => event.id));

    const kag = (await (await fetch(`${base}/api/v1/events?metal=Kag`)).json()) as EventsPage;
    expect(kag.events).toHaveLength(totals.KAG.qualifying);
    expect(kag.events.every((event) => event.metal === 'KAG')).toBe(true);

    const redemptions = (await (await fetch(`${base}/api/v1/events?metal=KAU&kind=redemption`)).json()) as EventsPage;
    expect(redemptions.events).toHaveLength(1);
    expect(redemptions.events[0]?.amount).toBe('40.0000000');
    expect(redemptions.events[0]?.operationType).toBe('payment');
    expect(redemptions.events[0]?.destinationAccount).toContain('GDIENNQ3');

    // Opaque cursors resume ascending sync exactly after the given event, across metal boundaries.
    const fourth = all.events[3];
    if (!fourth) throw new Error('fixture too small');
    expect(fourth.metal).toBe('KAU');
    const afterFourth = (await (await fetch(`${base}/api/v1/events?after=${fourth.cursor}&limit=2`)).json()) as EventsPage;
    expect(afterFourth.events.map((event) => event.id)).toEqual(all.events.slice(4, 6).map((event) => event.id));
    expect(afterFourth.page.next).toContain('after=');
    if (afterFourth.page.next) {
      const following = (await (await fetch(`${base}${afterFourth.page.next}`)).json()) as EventsPage;
      expect(following.events.map((event) => event.id)).toEqual([all.events[6]?.id]);
      expect(following.page.next).toBeNull();
    }
    // `before` with order=desc is the mirror image, regardless of the metal filter.
    const beforeThird = (await (await fetch(`${base}/api/v1/events?order=desc&before=${all.events[2]?.cursor ?? ''}&metal=KAU`)).json()) as EventsPage;
    expect(beforeThird.events.map((event) => event.id)).toEqual([all.events[1]?.id]);

    const empty = (await (await fetch(`${base}/api/v1/events?after=${all.events.at(-1)?.cursor ?? ''}`)).json()) as EventsPage;
    expect(empty.events).toEqual([]);
    expect(empty.page.next).toBeNull();
    expect(empty.page.nextCursor).toBeNull();
    const emptyDesc = (await (await fetch(`${base}/api/v1/events?order=desc&before=${all.events[0]?.cursor ?? ''}`)).json()) as EventsPage;
    expect(emptyDesc.events).toEqual([]);
    expect(emptyDesc.page.next).toBeNull();
  });

  it('rejects malformed event queries and wrong methods with structured JSON errors', async () => {
    const { db } = await seededDb();
    const { base } = await startApi(db);
    const badQueries = [
      'metal=XYZ',
      'kind=burn',
      'limit=0',
      'limit=201',
      'limit=abc',
      'order=sideways',
      'order=desc&after=1',
      'order=asc&before=1',
      'order=asc&after=1&before=2',
      'after=abc',
      'after=-1',
    ];
    for (const query of badQueries) {
      const response = await fetch(`${base}/api/v1/events?${query}`);
      expect(response.status, query).toBe(400);
      expect(response.headers.get('access-control-allow-origin'), query).toBe('*');
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      expect(body.error?.code, query).toBe('invalid_request');
      expect(body.error?.message, query).toBeTruthy();
    }
    const wrongMethod = await fetch(`${base}/api/v1/events`, { method: 'POST' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toContain('GET');
    const unknown = await fetch(`${base}/api/v1/does-not-exist`);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe('not_found');
  });

  it('serves UTC daily flows with zero-filled days, carry-forward supply and bounded ranges', async () => {
    const { db, totals } = await seededDb();
    const { base } = await startApi(db);

    const response = await fetch(`${base}/api/v1/supply/daily?metal=KAU&from=2024-12-30&to=2025-01-02`);
    expect(response.status).toBe(200);
    const daily = (await response.json()) as DailyResponse;
    expect(daily.metal).toBe('KAU');
    expect(daily.from).toBe('2024-12-30');
    expect(daily.to).toBe('2025-01-02');
    expect(daily.days.map((day) => day.date)).toEqual(['2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02']);
    const [before, eve, eventDay, after] = daily.days;
    expect(before).toMatchObject({ mints: '0.0000000', redemptions: '0.0000000', net: '0.0000000', minted: '0.0000000', lastLedger: null, mintEvents: 0 });
    expect(eve?.lastLedger).toBeNull();
    expect(eventDay).toMatchObject({
      mints: stroopsToDecimal(totals.KAU.minted),
      redemptions: stroopsToDecimal(totals.KAU.redeemed),
      minted: stroopsToDecimal(totals.KAU.minted),
      redeemed: stroopsToDecimal(totals.KAU.redeemed),
      mintEvents: 3,
      redemptionEvents: 1,
      lastLedger: totals.KAU.lastQualifying,
    });
    expect(eventDay?.net).toBe(stroopsToDecimal(totals.KAU.minted - totals.KAU.redeemed));
    expect(after).toMatchObject({
      mints: '0.0000000',
      redemptions: '0.0000000',
      net: '0.0000000',
      minted: stroopsToDecimal(totals.KAU.minted),
      circulation: stroopsToDecimal(totals.KAU.minted - totals.KAU.redeemed),
      mintEvents: 0,
      redemptionEvents: 0,
      lastLedger: totals.KAU.lastQualifying,
    });

    const defaults = (await (await fetch(`${base}/api/v1/supply/daily?metal=KAG`)).json()) as DailyResponse;
    expect(defaults.days).toHaveLength(1);
    expect(defaults.from).toBe(defaults.days[0]?.date);
    expect(defaults.to).toBe(defaults.days[0]?.date);
    expect(defaults.days[0]?.mints).toBe(stroopsToDecimal(totals.KAG.minted));

    for (const query of [
      '',
      'metal=XYZ',
      'metal=KAU&from=2025-1-1',
      'metal=KAU&to=2025-02-30',
      'metal=KAU&from=2025-01-02&to=2025-01-01',
      'metal=KAU&from=2000-01-01&to=2025-01-01',
    ]) {
      const bad = await fetch(`${base}/api/v1/supply/daily${query ? `?${query}` : ''}`);
      expect(bad.status, query).toBe(400);
      expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('invalid_request');
    }
  });

  it('carries cumulative supply into quiet days when a daily range starts after earlier events', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    buildScenario(fake, 'KAG', { blocks: 1 }); // 2025-01-01: mint 100.0000000, redemption 40.0000000
    fake.addMint('KAG', 3000, '5.0000000'); // 2025-01-03 02:00 UTC
    fake.setAnchor('KAG', 3000);
    expect((await syncAll({ db, fetchImpl: fake.fetchImpl })).find((state) => state.metal === 'KAG')?.status).toBe('live');
    const { base } = await startApi(db);

    // 2 Jan sits in a gap after 1 Jan and before 3 Jan. Its cumulative figures
    // must carry the 1 Jan state, even though `from` excludes 1 Jan.
    const gap = (await (await fetch(`${base}/api/v1/supply/daily?metal=KAG&from=2025-01-02&to=2025-01-03`)).json()) as DailyResponse;
    expect(gap.days.map((day) => day.date)).toEqual(['2025-01-02', '2025-01-03']);
    expect(gap.days[0]).toMatchObject({
      mints: '0.0000000',
      redemptions: '0.0000000',
      net: '0.0000000',
      minted: '100.0000000',
      redeemed: '40.0000000',
      circulation: '60.0000000',
      mintEvents: 0,
      redemptionEvents: 0,
      lastLedger: 1002,
    });
    expect(gap.days[1]).toMatchObject({
      mints: '5.0000000',
      redemptions: '0.0000000',
      net: '5.0000000',
      minted: '105.0000000',
      redeemed: '40.0000000',
      circulation: '65.0000000',
      mintEvents: 1,
      redemptionEvents: 0,
      lastLedger: 3000,
    });

    // A range wholly after the last event still reports the carried state.
    const later = (await (await fetch(`${base}/api/v1/supply/daily?metal=KAG&from=2025-02-01&to=2025-02-02`)).json()) as DailyResponse;
    expect(later.days).toHaveLength(2);
    expect(later.days.every((day) => day.circulation === '65.0000000' && day.minted === '105.0000000')).toBe(true);
    expect(later.days.every((day) => day.lastLedger === 3000 && day.mints === '0.0000000')).toBe(true);

    // And a range before any event remains genuinely zero.
    const early = (await (await fetch(`${base}/api/v1/supply/daily?metal=KAG&from=2024-12-30&to=2024-12-31`)).json()) as DailyResponse;
    expect(early.days.every((day) => day.circulation === '0.0000000' && day.lastLedger === null)).toBe(true);
  });

  it('protects webhook admin with a bearer token and never exposes secrets after creation', async () => {
    const { db } = await seededDb();
    const disabled = await startApi(db, {});

    const noToken = await fetch(`${disabled.base}/api/v1/webhooks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:9/hook' }),
    });
    expect(noToken.status).toBe(503);
    expect(((await noToken.json()) as { error: { code: string } }).error.code).toBe('admin_disabled');

    const { base } = await startApi(db, { token: TOKEN });
    const unauthenticated = await fetch(`${base}/api/v1/webhooks`);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('www-authenticate')).toContain('Bearer');
    expect(unauthenticated.headers.get('access-control-allow-origin')).toBeNull();
    const wrongToken = await fetch(`${base}/api/v1/webhooks`, { headers: bearer('not-the-token') });
    expect(wrongToken.status).toBe(401);

    const createBody = {
      url: 'http://127.0.0.1:9/hook',
      description: 'integration test',
      metals: ['KAU'],
      kinds: ['mint', 'redemption'],
      minAmount: '10.0000000',
    };
    const createdResponse = await fetch(`${base}/api/v1/webhooks`, {
      method: 'POST',
      headers: bearer(),
      body: JSON.stringify(createBody),
    });
    expect(createdResponse.status).toBe(201);
    expect(createdResponse.headers.get('access-control-allow-origin')).toBeNull();
    const created = (await createdResponse.json()) as { webhook: WebhookView; secret: string };
    expect(created.webhook.id).toMatch(/^wh_/);
    expect(created.webhook.url).toBe('http://127.0.0.1:9/hook');
    expect(created.webhook.description).toBe('integration test');
    expect(created.webhook.metals).toEqual(['KAU']);
    expect(created.webhook.kinds).toEqual(['mint', 'redemption']);
    expect(created.webhook.minAmount).toBe('10.0000000');
    expect(created.webhook.lastEnqueuedSeq).toBeGreaterThan(0);
    expect(created.secret).toMatch(/^whsec_/);
    expect(JSON.stringify(created.webhook)).not.toContain(created.secret);
    expect(createdResponse.headers.get('location')).toBe(`/api/v1/webhooks/${created.webhook.id}`);

    const listed = await fetch(`${base}/api/v1/webhooks`, { headers: bearer() });
    expect(listed.status).toBe(200);
    const listText = await listed.text();
    expect(listText).not.toContain(created.secret);
    expect((JSON.parse(listText) as { webhooks: WebhookView[] }).webhooks).toHaveLength(1);

    const testResponse = await fetch(`${base}/api/v1/webhooks/${created.webhook.id}/test`, {
      method: 'POST',
      headers: bearer(),
    });
    expect(testResponse.status).toBe(202);
    const testBody = (await testResponse.json()) as { delivery: { id: string; type: string; eventSeq: number | null; status: string } };
    expect(testBody.delivery.type).toBe('webhook.test');
    expect(testBody.delivery.eventSeq).toBeNull();
    expect(testBody.delivery.status).toBe('pending');

    const deliveries = await fetch(`${base}/api/v1/webhooks/${created.webhook.id}/deliveries`, { headers: bearer() });
    expect(deliveries.status).toBe(200);
    const deliveryList = (await deliveries.json()) as { deliveries: Array<{ id: string; status: string; type: string; payload: { type: string } }> };
    expect(deliveryList.deliveries).toHaveLength(1);
    expect(deliveryList.deliveries[0]?.id).toBe(testBody.delivery.id);
    expect(deliveryList.deliveries[0]?.type).toBe('webhook.test');
    expect(deliveryList.deliveries[0]?.payload.type).toBe('webhook.test');

    const badField = await fetch(`${base}/api/v1/webhooks`, {
      method: 'POST',
      headers: bearer(),
      body: JSON.stringify({ url: 'http://127.0.0.1:9/hook', min_amount: '1' }),
    });
    expect(badField.status).toBe(400);
    const badJson = await fetch(`${base}/api/v1/webhooks`, { method: 'POST', headers: bearer(), body: '{not json' });
    expect(badJson.status).toBe(400);
    const badScheme = await fetch(`${base}/api/v1/webhooks`, {
      method: 'POST',
      headers: bearer(),
      body: JSON.stringify({ url: 'ftp://127.0.0.1/hook' }),
    });
    expect(badScheme.status).toBe(400);

    const missingDelete = await fetch(`${base}/api/v1/webhooks/wh_missing`, { method: 'DELETE', headers: bearer() });
    expect(missingDelete.status).toBe(404);
    const deleted = await fetch(`${base}/api/v1/webhooks/${created.webhook.id}`, { method: 'DELETE', headers: bearer() });
    expect(deleted.status).toBe(204);
    const afterDelete = await fetch(`${base}/api/v1/webhooks/${created.webhook.id}/deliveries`, { headers: bearer() });
    expect(afterDelete.status).toBe(404);
    const emptyList = (await (await fetch(`${base}/api/v1/webhooks`, { headers: bearer() })).json()) as { webhooks: WebhookView[] };
    expect(emptyList.webhooks).toEqual([]);
  });

  it('reports degraded health and index state when verification failed', async () => {
    const { db } = await seededDb();
    const { base } = await startApi(db);
    const state = readIndexState(db, 'KAU');
    if (!state) throw new Error('missing KAU state');
    writeIndexState(db, { ...state, status: 'degraded', lastError: 'Official snapshot mismatch at ledger 1001', verified: false });

    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { status: string; metals: Array<{ metal: string; state: string; lastError: string | null }> };
    expect(healthBody.status).toBe('degraded');
    expect(healthBody.metals.find((entry) => entry.metal === 'KAU')).toMatchObject({
      state: 'degraded',
      lastError: 'Official snapshot mismatch at ledger 1001',
    });
    const supply = (await (await fetch(`${base}/api/v1/supply`)).json()) as SupplyResponse;
    const kau = supply.metals.find((entry) => entry.metal === 'KAU');
    expect(kau?.state).toBe('degraded');
    expect(kau?.verification.status).toBe('mismatch');
    expect(kau?.lastError).toContain('mismatch');
  });
});
