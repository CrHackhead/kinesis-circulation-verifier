import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { openSignalDb, readIndexState, type SignalDb } from '../server/signal/db';
import { syncMetal } from '../server/signal/indexer';
import {
  assertWebhookUrl,
  createWebhookFromJson,
  dispatchDueDeliveries,
  enqueueDeliveries,
  enqueueTestDelivery,
  listDeliveries,
  listWebhooks,
  signWebhookPayload,
} from '../server/signal/webhooks';
import { FakeHorizon, buildScenario } from './fake-horizon';

interface Received {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  body: Record<string, unknown>;
}

interface Receiver {
  url: string;
  received: Received[];
  setResponder(fn: (count: number) => number): void;
  close(): Promise<void>;
}

const openReceivers: Receiver[] = [];
afterEach(async () => {
  await Promise.all(openReceivers.splice(0).map((receiver) => receiver.close()));
});

async function startReceiver(responder: (count: number) => number = () => 200): Promise<Receiver> {
  const received: Received[] = [];
  let current = responder;
  let count = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      received.push({ headers: req.headers, rawBody: raw, body: JSON.parse(raw) as Record<string, unknown> });
      const status = current(++count);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status >= 200 && status < 300 }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const receiver: Receiver = {
    url: `http://127.0.0.1:${address.port}/hook`,
    received,
    setResponder: (fn) => {
      current = fn;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
  openReceivers.push(receiver);
  return receiver;
}

async function indexedDb(metal: 'KAU' | 'KAG', blocks: number): Promise<{ db: SignalDb; fake: FakeHorizon }> {
  const db = openSignalDb(':memory:');
  const fake = new FakeHorizon();
  buildScenario(fake, metal, { blocks });
  const state = await syncMetal({ db, fetchImpl: fake.fetchImpl }, metal);
  expect(state.status).toBe('live');
  return { db, fake };
}

describe('Supply Signals webhooks', () => {
  it('delivers only future events matching the filters, with a verifiable HMAC signature', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const receiver = await startReceiver();
    const t0 = new Date('2026-01-01T00:00:00.000Z');

    // Events that existed before subscribing are never delivered retroactively.
    buildScenario(fake, 'KAU', { blocks: 3 });
    await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    const created = await createWebhookFromJson(
      db,
      { url: receiver.url, metals: ['kau'], kinds: ['mint'], minAmount: '100.0010001', description: 'treasury mints' },
      { allowPrivateWebhooks: true, now: () => t0 },
    );
    expect(created.webhook.metals).toEqual(['KAU']);
    expect(created.webhook.kinds).toEqual(['mint']);
    expect(created.webhook.minAmount).toBe('100.0010001');
    expect(created.secret).toMatch(/^whsec_/);
    expect(listWebhooks(db)).toHaveLength(1);
    expect(JSON.stringify(listWebhooks(db))).not.toContain(created.secret);
    expect(enqueueDeliveries(db, t0)).toBe(0);

    // New events: one mint above the threshold matches; a small mint and a redemption do not.
    fake.addMint('KAU', 5000, '1.0000000');
    fake.addRedemption('KAU', 5001, '40.0000000');
    fake.addIgnoredPayment('KAU', 5001, 1);
    fake.addMint('KAU', 5002, '250.0000000');
    fake.setAnchor('KAU', 5002);
    const state = await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(state.status).toBe('live');
    expect(enqueueDeliveries(db, t0)).toBe(1);
    expect(enqueueDeliveries(db, t0)).toBe(0); // cursor moved with the delivery: idempotent

    const due = listDeliveries(db, created.webhook.id);
    expect(due).toHaveLength(1);
    expect(due[0]?.status).toBe('pending');
    expect(due[0]?.type).toBe('supply.event');

    const result = await dispatchDueDeliveries(db, { now: () => t0 });
    expect(result).toEqual({ attempted: 1, delivered: 1, retried: 0, failed: 0 });
    expect(receiver.received).toHaveLength(1);
    const delivery = receiver.received[0];
    if (!delivery) throw new Error('receiver captured no request');
    expect(delivery.body.type).toBe('supply.event');
    expect(delivery.body.subscriptionId).toBe(created.webhook.id);
    const event = delivery.body.event as Record<string, unknown>;
    expect(event.amount).toBe('250.0000000');
    expect(event.kind).toBe('mint');
    expect(event.metal).toBe('KAU');
    expect((event.supplyAfter as Record<string, unknown>).minted).toBe(state.minted);

    const timestamp = Number(delivery.headers['x-kinesis-signal-timestamp']);
    const signature = String(delivery.headers['x-kinesis-signal-signature']);
    expect(signature).toBe(signWebhookPayload(created.secret, timestamp, delivery.rawBody));
    expect(delivery.headers['x-kinesis-signal-delivery']).toBe(delivery.body.id);
    expect(delivery.headers['x-kinesis-signal-event']).toBe('supply.event');
    expect(delivery.headers['user-agent']).toContain('kinesis-supply-signals');

    const done = listDeliveries(db, created.webhook.id)[0];
    expect(done?.status).toBe('delivered');
    expect(done?.attempts).toBe(1);
    expect(done?.deliveredAt).toBe(t0.toISOString());
  });

  it('retries a failing receiver with backoff, reuses the delivery id, and eventually succeeds', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const receiver = await startReceiver(() => 500);
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const created = await createWebhookFromJson(db, { url: receiver.url }, { allowPrivateWebhooks: true, now: () => t0 });
    buildScenario(fake, 'KAU', { blocks: 1 }); // one mint + one redemption = two events
    await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(enqueueDeliveries(db, t0)).toBe(2);

    const first = await dispatchDueDeliveries(db, { now: () => t0, maxAttempts: 3, retryDelaysMs: [1_000, 5_000] });
    expect(first).toEqual({ attempted: 2, delivered: 0, retried: 2, failed: 0 });
    expect(receiver.received).toHaveLength(2); // one attempt per event, not retried in a tight loop

    // Not due yet: no network attempts.
    const early = await dispatchDueDeliveries(db, { now: () => t0, maxAttempts: 3, retryDelaysMs: [1_000, 5_000] });
    expect(early.attempted).toBe(0);
    expect(receiver.received).toHaveLength(2);

    const t1 = new Date(t0.getTime() + 1_000);
    const second = await dispatchDueDeliveries(db, { now: () => t1, maxAttempts: 3, retryDelaysMs: [1_000, 5_000] });
    expect(second).toEqual({ attempted: 2, delivered: 0, retried: 2, failed: 0 });
    expect(receiver.received).toHaveLength(4);

    const t2 = new Date(t1.getTime() + 5_000);
    receiver.setResponder(() => 204);
    const third = await dispatchDueDeliveries(db, { now: () => t2, maxAttempts: 3, retryDelaysMs: [1_000, 5_000] });
    expect(third).toEqual({ attempted: 2, delivered: 2, retried: 0, failed: 0 });
    expect(receiver.received).toHaveLength(6);

    // Each event's three attempts share one delivery id and one payload.
    const ids = receiver.received.map((entry) => String(entry.headers['x-kinesis-signal-delivery']));
    const unique = [...new Set(ids)];
    expect(unique).toHaveLength(2);
    for (const id of unique) expect(ids.filter((entry) => entry === id)).toHaveLength(3);
    for (const id of unique) {
      const rawBodies = receiver.received.filter((entry) => entry.headers['x-kinesis-signal-delivery'] === id).map((entry) => entry.rawBody);
      expect(new Set(rawBodies).size).toBe(1);
    }
    const deliveries = listDeliveries(db, created.webhook.id);
    expect(deliveries.every((entry) => entry.status === 'delivered' && entry.attempts === 3)).toBe(true);
    expect(deliveries.every((entry) => entry.deliveredAt === t2.toISOString())).toBe(true);
  });

  it('dead-letters a delivery after the attempt budget and records the last failure', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const receiver = await startReceiver(() => 503);
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const created = await createWebhookFromJson(db, { url: receiver.url, kinds: ['mint'] }, { allowPrivateWebhooks: true, now: () => t0 });
    buildScenario(fake, 'KAU', { blocks: 1 });
    await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(enqueueDeliveries(db, t0)).toBe(1);

    const first = await dispatchDueDeliveries(db, { now: () => t0, maxAttempts: 2, retryDelaysMs: [1_000] });
    expect(first).toEqual({ attempted: 1, delivered: 0, retried: 1, failed: 0 });
    const t1 = new Date(t0.getTime() + 1_000);
    const second = await dispatchDueDeliveries(db, { now: () => t1, maxAttempts: 2, retryDelaysMs: [1_000] });
    expect(second).toEqual({ attempted: 1, delivered: 0, retried: 0, failed: 1 });
    const delivery = listDeliveries(db, created.webhook.id)[0];
    expect(delivery?.status).toBe('failed');
    expect(delivery?.attempts).toBe(2);
    expect(delivery?.lastStatusCode).toBe(503);
    expect(delivery?.lastError).toContain('503');
    expect(delivery?.deliveredAt).toBeNull();

    const later = await dispatchDueDeliveries(db, { now: () => new Date(t1.getTime() + 86_400_000), maxAttempts: 2 });
    expect(later.attempted).toBe(0);
    expect(receiver.received).toHaveLength(2);
  });

  it('queues a signed webhook.test delivery that is not tied to an event', async () => {
    const db = openSignalDb(':memory:');
    const receiver = await startReceiver();
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const created = await createWebhookFromJson(db, { url: receiver.url }, { allowPrivateWebhooks: true, now: () => t0 });
    expect(enqueueTestDelivery(db, 'wh_missing', t0)).toBeNull();
    const queued = enqueueTestDelivery(db, created.webhook.id, t0);
    expect(queued?.type).toBe('webhook.test');
    expect(queued?.eventSeq).toBeNull();
    expect(queued?.status).toBe('pending');
    const result = await dispatchDueDeliveries(db, { now: () => t0 });
    expect(result.delivered).toBe(1);
    const request = receiver.received[0];
    if (!request) throw new Error('receiver captured no request');
    expect(request.body.type).toBe('webhook.test');
    expect(request.headers['x-kinesis-signal-event']).toBe('webhook.test');
    const timestamp = Number(request.headers['x-kinesis-signal-timestamp']);
    expect(request.headers['x-kinesis-signal-signature']).toBe(signWebhookPayload(created.secret, timestamp, request.rawBody));
    expect(listDeliveries(db, created.webhook.id)[0]?.status).toBe('delivered');
  });

  it('validates destinations and input; private and loopback receivers require an explicit opt-in', async () => {
    for (const url of [
      'http://127.0.0.1:4000/hook',
      'http://localhost:4000/hook',
      'http://[::1]:4000/hook',
      'https://10.0.0.8/hook',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.2/hook',
      'ftp://example.com/hook',
      'http://user:password@example.com/hook',
      'not a url',
    ]) {
      await expect(assertWebhookUrl(url, false)).rejects.toThrow();
    }
    await expect(assertWebhookUrl('http://127.0.0.1:4000/hook', true)).resolves.toBeInstanceOf(URL);

    const db = openSignalDb(':memory:');
    const base = { allowPrivateWebhooks: false, now: () => new Date('2026-01-01T00:00:00Z') };
    await expect(createWebhookFromJson(db, { url: 'http://127.0.0.1:9/hook' }, base)).rejects.toThrow(/public destination|private/i);
    await expect(createWebhookFromJson(db, { url: 'https://example.com/hook', secret: 'short' }, base)).rejects.toThrow(/secret/);
    await expect(createWebhookFromJson(db, { url: 'https://example.com/hook', metals: ['XAU'] }, base)).rejects.toThrow(/metals/);
    await expect(createWebhookFromJson(db, { url: 'https://example.com/hook', kinds: ['transfer'] }, base)).rejects.toThrow(/kinds/);
    await expect(createWebhookFromJson(db, { url: 'https://example.com/hook', minAmount: '1.12345678' }, base)).rejects.toThrow(/minAmount/);
    await expect(createWebhookFromJson(db, { url: 'https://example.com/hook', min_amount: '1' }, base)).rejects.toThrow(/Unknown field/);
    expect(listWebhooks(db)).toHaveLength(0);
  });

  it('keeps the checkpoint consistent when a subscription is created between indexed events', async () => {
    const { db, fake } = await indexedDb('KAU', 2);
    const receiver = await startReceiver();
    const t0 = new Date('2026-01-02T00:00:00.000Z');
    // The subscription starts at the current max seq and must not receive the existing events.
    const created = await createWebhookFromJson(db, { url: receiver.url }, { allowPrivateWebhooks: true, now: () => t0 });
    expect(created.webhook.lastEnqueuedSeq).toBeGreaterThan(0);
    expect(enqueueDeliveries(db, t0)).toBe(0);

    fake.addMint('KAU', 9001, '1.0000000');
    fake.setAnchor('KAU', 9001);
    expect((await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU')).status).toBe('live');
    expect(enqueueDeliveries(db, t0)).toBe(1);
    expect(enqueueDeliveries(db, t0)).toBe(0);
    const deliveries = listDeliveries(db, created.webhook.id);
    expect(deliveries).toHaveLength(1);
    expect((deliveries[0]?.payload as { event?: { amount?: string } }).event?.amount).toBe('1.0000000');
    expect(readIndexState(db, 'KAU')?.minted).toBe('201.0010000');
  });
});
