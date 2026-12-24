import { describe, expect, it } from 'vitest';
import { METAL_CONFIG, METALS, type Metal } from '../src/domain/accounts';
import { parseAmountToStroops, stroopsToDecimal } from '../src/domain/money';
import { listIndexStates, openSignalDb, readIndexState, type SignalDb } from '../server/signal/db';
import { syncAll, syncMetal } from '../server/signal/indexer';
import { FakeHorizon, buildScenario } from './fake-horizon';

function eventRows(db: SignalDb, metal: Metal): Array<Record<string, unknown>> {
  return db
    .prepare('SELECT seq, metal, paging_token, ledger, timestamp, kind, amount_stroops, amount, minted_after, redeemed_after, circulation_after FROM events WHERE metal = ? ORDER BY seq ASC')
    .all(metal) as Array<Record<string, unknown>>;
}

function tokens(fake: FakeHorizon, metal: Metal): string[] {
  return fake.operations[metal]
    .map((operation) => String(operation.paging_token))
    .sort((left, right) => (BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0));
}

describe('Supply Signals incremental indexer', () => {
  it('backfills from genesis across pages, verifies both metals, and resumes from the checkpoint on new events', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const expected: Record<Metal, { minted: bigint; redeemed: bigint; qualifying: number; lastQualifying: number }> = {
      KAU: buildScenario(fake, 'KAU', { blocks: 260 }),
      KAG: buildScenario(fake, 'KAG', { blocks: 12 }),
    };

    const first = await syncAll({ db, fetchImpl: fake.fetchImpl, now: () => new Date('2026-01-01T00:00:00Z') });

    for (const metal of METALS) {
      const state = readIndexState(db, metal);
      expect(state).not.toBeNull();
      expect(state?.status).toBe('live');
      expect(state?.verified).toBe(true);
      expect(state?.verifiedLedger).toBe(expected[metal].lastQualifying);
      expect(state?.minted).toBe(stroopsToDecimal(expected[metal].minted));
      expect(state?.redeemed).toBe(stroopsToDecimal(expected[metal].redeemed));
      expect((state?.mintEvents ?? 0) + (state?.redemptionEvents ?? 0)).toBe(expected[metal].qualifying);
      const rows = eventRows(db, metal);
      expect(rows).toHaveLength(expected[metal].qualifying);
      // Running totals are persisted per event and are strictly ascending by seq.
      expect(rows[0]?.minted_after).toBe('100.0000000');
      expect(rows.at(-1)?.minted_after).toBe(stroopsToDecimal(expected[metal].minted));
      expect(rows.at(-1)?.circulation_after).toBe(stroopsToDecimal(expected[metal].minted - expected[metal].redeemed));
      // seq is global across metals and strictly increasing.
      for (let i = 1; i < rows.length; i++) expect(Number(rows[i]?.seq)).toBeGreaterThan(Number(rows[i - 1]?.seq));
    }
    expect(first.every((state) => state.status === 'live')).toBe(true);

    // KAU needed several raw-operation pages: first request has no cursor, later ones do.
    const kauOrigin = new URL(METAL_CONFIG.KAU.horizonUrl).origin;
    const kauUrls = fake.operationUrls.filter((entry) => entry.startsWith(kauOrigin));
    expect(kauUrls.length).toBeGreaterThanOrEqual(3);
    expect(kauUrls[0]).not.toContain('cursor=');
    expect(kauUrls[1]).toContain('cursor=');
    // Ignored operations never become events.
    for (const row of eventRows(db, 'KAU')) {
      expect(['mint', 'redemption']).toContain(String(row.kind));
      expect(String(row.amount)).toMatch(/^\d+\.\d{7}$/);
    }

    // Advance both anchors with brand-new operations and check the resume point.
    const beforeState = listIndexStates(db);
    const urlCountBefore = fake.operationUrls.length;
    const extra = (metal: Metal, base: number): { minted: bigint; redeemed: bigint; newQualifying: number; lastQualifying: number } => {
      const ledger = base;
      fake.addMint(metal, ledger, '7.5000000');
      fake.addIgnoredPayment(metal, ledger, 1);
      fake.addRedemption(metal, ledger + 1, '2.2500000');
      fake.addIgnoredPayment(metal, ledger + 1, 1, { failed: true });
      fake.addMint(metal, ledger + 2, '0.0000001');
      fake.setAnchor(metal, ledger + 2);
      return { minted: parseAmountToStroops('7.5000001'), redeemed: parseAmountToStroops('2.2500000'), newQualifying: 3, lastQualifying: ledger + 2 };
    };
    const added: Record<Metal, ReturnType<typeof extra>> = {
      KAU: extra('KAU', 1000 + 260 * 3),
      KAG: extra('KAG', 1000 + 12 * 3),
    };

    const second = await syncAll({ db, fetchImpl: fake.fetchImpl, now: () => new Date('2026-01-01T00:05:00Z') });
    expect(second.every((state) => state.status === 'live' && state.verified)).toBe(true);

    for (const metal of METALS) {
      const state = readIndexState(db, metal);
      const prior = beforeState.find((entry) => entry.metal === metal);
      expect(state?.minted).toBe(stroopsToDecimal(expected[metal].minted + added[metal].minted));
      expect(state?.redeemed).toBe(stroopsToDecimal(expected[metal].redeemed + added[metal].redeemed));
      expect((state?.mintEvents ?? 0) + (state?.redemptionEvents ?? 0)).toBe(expected[metal].qualifying + added[metal].newQualifying);
      const rows = eventRows(db, metal);
      expect(rows).toHaveLength(expected[metal].qualifying + added[metal].newQualifying);
      // The last three events of each metal are the new ones and continue the running totals exactly.
      const tail = rows.slice(-3);
      expect(tail[0]?.amount).toBe('7.5000000');
      expect(tail[0]?.minted_after).toBe(stroopsToDecimal(expected[metal].minted + parseAmountToStroops('7.5000000')));
      expect(tail[1]?.kind).toBe('redemption');
      expect(tail[2]?.amount).toBe('0.0000001');
      expect(tail[2]?.circulation_after).toBe(stroopsToDecimal(expected[metal].minted + added[metal].minted - expected[metal].redeemed - added[metal].redeemed));
      expect(prior?.cursor).not.toBeNull();
      expect(state?.indexedLedger).toBe(added[metal].lastQualifying);

      // First new /operations request resumes from the stored operation cursor.
      const origin = new URL(METAL_CONFIG[metal].horizonUrl).origin;
      const freshUrl = fake.operationUrls.slice(urlCountBefore).find((entry) => entry.startsWith(origin));
      expect(freshUrl).toBeDefined();
      const cursor = new URL(freshUrl ?? '').searchParams.get('cursor');
      expect(cursor).toBe(prior?.cursor);
    }
  });

  it('resumes a failed backfill from the last committed page without double counting', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const expected = buildScenario(fake, 'KAU', { blocks: 260 });
    const ordered = tokens(fake, 'KAU');
    expect(ordered.length).toBeGreaterThan(400);
    const secondPageCursor = ordered[199];
    if (!secondPageCursor) throw new Error('scenario too small');
    fake.failingCursors.add(secondPageCursor);

    const first = await syncMetal({ db, fetchImpl: fake.fetchImpl, request: { maxRetries: 0, timeoutMs: 2_000 } }, 'KAU');
    expect(first.status).toBe('backfilling');
    expect(first.verified).toBe(false);
    expect(first.lastError).toBeTruthy();
    expect(first.cursor).toBe(secondPageCursor);
    const partialCount = eventRows(db, 'KAU').length;
    expect(partialCount).toBeGreaterThan(0);
    expect(partialCount).toBeLessThan(expected.qualifying);
    expect(first.indexedLedger).not.toBeNull();

    fake.failingCursors.clear();
    const urlsBefore = fake.operationUrls.length;
    const second = await syncMetal({ db, fetchImpl: fake.fetchImpl, request: { maxRetries: 0, timeoutMs: 2_000 } }, 'KAU');
    expect(second.status).toBe('live');
    expect(second.verified).toBe(true);
    expect(second.minted).toBe(stroopsToDecimal(expected.minted));
    expect(second.redeemed).toBe(stroopsToDecimal(expected.redeemed));

    const rows = eventRows(db, 'KAU');
    expect(rows).toHaveLength(expected.qualifying);
    const uniqueTokens = new Set(rows.map((row) => String(row.paging_token)));
    expect(uniqueTokens.size).toBe(expected.qualifying);
    // First request after restart resumes from the committed cursor.
    const resumed = new URL(fake.operationUrls[urlsBefore] ?? '');
    expect(resumed.searchParams.get('cursor')).toBe(secondPageCursor);
    // No gaps in sequence numbers even though the run was interrupted.
    for (let i = 1; i < rows.length; i++) expect(Number(rows[i]?.seq)).toBe(Number(rows[i - 1]?.seq) + 1);
    // Running totals of the first event are consistent with the partial run, not reset.
    expect(rows[0]?.minted_after).toBe('100.0000000');
  });

  it('refuses to mark a mismatching replay verified, then recovers without re-reading history', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    const expected = buildScenario(fake, 'KAU', { blocks: 30 });
    fake.tamper.KAU = { mintedDeltaStroops: 1n, circulationDeltaStroops: 1n };

    const mismatched = await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(mismatched.status).toBe('degraded');
    expect(mismatched.verified).toBe(false);
    expect(mismatched.lastError).toContain('mismatch');
    // The events are still indexed, but the totals are openly unverified.
    expect(eventRows(db, 'KAU')).toHaveLength(expected.qualifying);

    const urlsBefore = fake.operationUrls.length;
    fake.tamper.KAU = {};
    const recovered = await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(recovered.status).toBe('live');
    expect(recovered.verified).toBe(true);
    expect(recovered.lastError).toBeNull();
    expect(fake.operationUrls.length).toBe(urlsBefore); // at the anchor: verification needs no history scan

    const state = readIndexState(db, 'KAU');
    expect(state?.verifiedLedger).toBe(expected.lastQualifying);
    expect(state?.minted).toBe(stroopsToDecimal(expected.minted));
  });

  it('records a failed sync without throwing and keeps the prior verification visible as stale', async () => {
    const db = openSignalDb(':memory:');
    const fake = new FakeHorizon();
    buildScenario(fake, 'KAU', { blocks: 10 });
    const first = await syncMetal({ db, fetchImpl: fake.fetchImpl }, 'KAU');
    expect(first.status).toBe('live');

    // Simulate an outage: the next sync cannot read the official latest snapshot.
    const offline: typeof fetch = async () => new Response('{"detail":"offline"}', { status: 503 });
    const second = await syncMetal({ db, fetchImpl: offline, request: { maxRetries: 0, timeoutMs: 500 } }, 'KAU');
    expect(second.status).toBe('degraded');
    expect(second.lastError).toBeTruthy();
    expect(second.verified).toBe(true); // last completed verification is still factual
    expect(second.verifiedLedger).toBe(first.verifiedLedger);
  });
});
