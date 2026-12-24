import { describe, expect, it } from 'vitest';
import { METAL_CONFIG } from '../src/domain/accounts';
import type { SupplyMetal } from '../src/signals/types';
import {
  counterpartyLabel,
  formatClock,
  formatEventFull,
  formatEventTimestamp,
  indexPercent,
  shortAccount,
  signedAmount,
  stateLabel,
} from '../src/signals/display';
import { chainKeyOf, compareChainKeys } from '../src/signals/ordering';

function supply(overrides: Partial<SupplyMetal> = {}): SupplyMetal {
  return {
    metal: 'KAU',
    minted: '100.0000000',
    redeemed: '40.0000000',
    circulation: '60.0000000',
    mintEvents: 1,
    redemptionEvents: 1,
    asOfLedger: 1002,
    asOfTimestamp: '2026-12-09T15:07:41Z',
    state: 'live',
    indexedThroughLedger: 50_000_000,
    targetLedger: 50_000_000,
    progress: { pagesProcessed: 10, operationsProcessed: 200 },
    verification: { status: 'matched', checkedAt: '2026-12-10T00:00:00Z', checkedLedger: 1002 },
    lastAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

describe('Supply Signals display helpers', () => {
  it('formats event instants in UTC without depending on the host locale', () => {
    expect(formatEventTimestamp('2026-12-09T15:07:41Z')).toEqual({ date: '09 Dec 2026', time: '15:07 UTC' });
    expect(formatEventTimestamp('2026-01-01T00:00:00Z')).toEqual({ date: '01 Jan 2026', time: '00:00 UTC' });
    expect(formatEventTimestamp('not-a-date')).toBeNull();
    expect(formatEventFull('2026-12-09T15:07:41Z')).toBe('09 Dec 2026 · 15:07 UTC');
    expect(formatEventFull('invalid')).toBe('invalid');
    expect(formatClock(new Date('2026-12-24T10:05:09.000Z'))).toBe('10:05:09 UTC');
    expect(formatClock(new Date('invalid'))).toBe('—');
  });

  it('abbreviates accounts and names redemption destinations by protocol role', () => {
    const accounts = METAL_CONFIG.KAU.accounts;
    expect(shortAccount(accounts.emission)).toBe('GDIE…JCCS');
    expect(shortAccount('GABC')).toBe('GABC');
    expect(counterpartyLabel({ metal: 'KAU', kind: 'mint', destinationAccount: accounts.emission })).toBe('GDIE…JCCS');
    expect(counterpartyLabel({ metal: 'KAU', kind: 'redemption', destinationAccount: accounts.emission })).toBe('Emission');
    expect(counterpartyLabel({ metal: 'KAU', kind: 'redemption', destinationAccount: accounts.root })).toBe('Root');
    expect(counterpartyLabel({ metal: 'KAG', kind: 'redemption', destinationAccount: METAL_CONFIG.KAG.accounts.root })).toBe('Root');
  });

  it('signs and formats event amounts while keeping the API values exact', () => {
    expect(signedAmount({ kind: 'mint', amount: '5000.0000000' })).toBe('+5,000.0000');
    expect(signedAmount({ kind: 'redemption', amount: '5000.0000000' })).toBe('−5,000.0000');
    expect(signedAmount({ kind: 'mint', amount: '0.0000001' })).toBe('+0.0000');
  });

  it('reports ledger progress clamped to 0–100 and labels each index state', () => {
    expect(indexPercent(supply())).toBe(100);
    expect(indexPercent(supply({ indexedThroughLedger: 25_000_000, targetLedger: 50_000_000 }))).toBe(50);
    expect(indexPercent(supply({ indexedThroughLedger: null, targetLedger: 50_000_000 }))).toBe(0);
    expect(indexPercent(supply({ indexedThroughLedger: 60_000_000, targetLedger: 50_000_000 }))).toBe(100);
    expect(indexPercent(supply({ indexedThroughLedger: 50_000_000, targetLedger: null }))).toBe(0);
    expect(stateLabel(supply())).toBe('Live index');
    expect(stateLabel(supply({ state: 'catching_up', indexedThroughLedger: 25_000_000, targetLedger: 50_000_000 }))).toBe('Catching up · 50%');
    expect(stateLabel(supply({ state: 'backfilling', indexedThroughLedger: 1_000_000, targetLedger: 50_000_000 }))).toBe('Backfilling · 2%');
    expect(stateLabel(supply({ state: 'degraded' }))).toBe('Degraded');
  });

  it('builds a chronological cross-metal ordering key independent of insertion order', () => {
    const earlier = chainKeyOf({ timestamp: '2026-12-09T15:07:41Z', pagingToken: '201353822092660737', metal: 'KAU' });
    const later = chainKeyOf({ timestamp: '2026-12-09T15:07:42Z', pagingToken: '1', metal: 'KAG' });
    expect(compareChainKeys(earlier, later)).toBeLessThan(0);
    // Same second: lower (zero-padded) operation token first, then metal as the final tie-break.
    const lowToken = chainKeyOf({ timestamp: '2026-12-09T15:07:41Z', pagingToken: '9', metal: 'KAU' });
    const highToken = chainKeyOf({ timestamp: '2026-12-09T15:07:41Z', pagingToken: '10', metal: 'KAG' });
    expect(compareChainKeys(lowToken, highToken)).toBeLessThan(0);
    const kag = chainKeyOf({ timestamp: '2026-12-09T15:07:41Z', pagingToken: '42', metal: 'KAG' });
    const kau = chainKeyOf({ timestamp: '2026-12-09T15:07:41Z', pagingToken: '42', metal: 'KAU' });
    expect(compareChainKeys(kag, kau)).toBeLessThan(0);
    expect(compareChainKeys(kau, kau)).toBe(0);
    expect(earlier).toBe('2026-12-09T15:07:41.000Z|000000201353822092660737|KAU');
  });
});
