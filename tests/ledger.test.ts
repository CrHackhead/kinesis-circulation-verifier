import { describe, expect, it } from 'vitest';
import { METAL_CONFIG } from '../src/domain/accounts';
import type { HorizonOperation } from '../src/domain/classify';
import {
  CirculationAccumulator,
  ledgerFromPagingToken,
} from '../src/domain/ledger';

const A = METAL_CONFIG.KAU.accounts;
const EXTERNAL = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBUS';
const AT = '2026-10-22T02:51:26Z';

function token(ledger: number, tx = 1, op = 1): string {
  return ((BigInt(ledger) << 32n) | (BigInt(tx) << 12n) | BigInt(op)).toString();
}

function mintOperation(
  ledger: number,
  amount: string,
  operationType: 'create_account' | 'payment' = 'create_account',
  tx = 1,
): HorizonOperation {
  const paging = token(ledger, tx, 1);
  if (operationType === 'create_account') {
    return {
      id: paging,
      paging_token: paging,
      transaction_successful: true,
      source_account: A.emission,
      type: 'create_account',
      type_i: 0,
      created_at: AT,
      starting_balance: amount,
      account: EXTERNAL,
      transaction_hash: `mint-${ledger}-${tx}`,
    };
  }
  return {
    id: paging,
    paging_token: paging,
    transaction_successful: true,
    source_account: A.emission,
    type: 'payment',
    type_i: 1,
    created_at: AT,
    asset_type: 'native',
    amount,
    to: EXTERNAL,
    transaction_hash: `mint-${ledger}-${tx}`,
  };
}

function redeemOperation(ledger: number, amount: string, to: string = A.emission): HorizonOperation {
  const paging = token(ledger, 1, 1);
  return {
    id: paging,
    paging_token: paging,
    transaction_successful: true,
    source_account: A.hotWallet,
    type: 'payment',
    type_i: 1,
    created_at: AT,
    asset_type: 'native',
    amount,
    to,
    transaction_hash: `redeem-${ledger}`,
  };
}

describe('ledger derivation from Horizon paging tokens', () => {
  it('decodes the TOID ledger sequence', () => {
    expect(ledgerFromPagingToken(token(46115280, 123, 4))).toBe(46115280);
    expect(ledgerFromPagingToken(token(46881340, 1, 1))).toBe(46881340);
    expect(ledgerFromPagingToken('1954210123777')).toBe(455);
  });

  it('refuses tokens that do not contain a uint32 ledger', () => {
    expect(() => ledgerFromPagingToken('')).toThrow(/Invalid operation paging token/);
    expect(() => ledgerFromPagingToken('abc')).toThrow(/Invalid operation paging token/);
    expect(() => ledgerFromPagingToken('1')).toThrow(/valid ledger sequence/);
  });
});

describe('CirculationAccumulator', () => {
  it('accumulates exact mints and redemptions and answers arbitrary ledger lookups', () => {
    const acc = new CirculationAccumulator(A, { collectEvents: true });
    expect(acc.apply(mintOperation(100, '10.0000000', 'create_account', 1))).toMatchObject({
      index: 1,
      ledger: 100,
      kind: 'mint',
      operationType: 'create_account',
    });
    expect(acc.apply(mintOperation(100, '2.5000000', 'payment', 2))).toMatchObject({
      index: 2,
      ledger: 100,
      kind: 'mint',
      operationType: 'payment',
    });
    expect(acc.apply(redeemOperation(105, '3.0000000', A.emission))).toMatchObject({
      index: 3,
      kind: 'redemption',
    });
    expect(acc.apply(redeemOperation(110, '1.2500000', A.root))).toMatchObject({
      index: 4,
      kind: 'redemption',
    });

    expect(acc.snapshot).toEqual({
      mintedStroops: 125000000n,
      redeemedStroops: 42500000n,
      circulationStroops: 82500000n,
      mintEvents: 2,
      redemptionEvents: 2,
      mintCreateAccountEvents: 1,
      mintPaymentEvents: 1,
      lastEventLedger: 110,
      lastEventTimestamp: AT,
      lastEventPagingToken: token(110),
    });
    expect(acc.events.map((event) => event.index)).toEqual([1, 2, 3, 4]);
    expect(acc.events[2]).toMatchObject({
      mintedAfterStroops: 125000000n,
      redeemedAfterStroops: 30000000n,
      circulationAfterStroops: 95000000n,
    });

    expect(acc.atLedger(99)).toBeNull();
    expect(acc.atLedger(100)).toMatchObject({ index: 2, circulationAfterStroops: 125000000n });
    expect(acc.atLedger(104)).toMatchObject({ index: 2 });
    expect(acc.atLedger(105)).toMatchObject({ index: 3, circulationAfterStroops: 95000000n });
    expect(acc.atLedger(109)).toMatchObject({ index: 3 });
    expect(acc.atLedger(110)).toMatchObject({ index: 4, circulationAfterStroops: 82500000n });
    expect(acc.atLedger(999)).toMatchObject({ index: 4 });
  });

  it('returns the last qualifying event at or before a ledger, not just an exact match', () => {
    const acc = new CirculationAccumulator(A, { collectEvents: true });
    acc.apply(mintOperation(46115279, '10.0000000'));
    const event = acc.apply(mintOperation(46115280, '1.0000000'));
    acc.apply(mintOperation(46115290, '5.0000000'));
    expect(acc.atLedger(46115280)).toBe(event);
    expect(acc.atLedger(46115289)).toBe(event);
    expect(acc.atLedger(46115290)?.ledger).toBe(46115290);
  });

  it('ignores unrelated operations and never adds them to the event list', () => {
    const acc = new CirculationAccumulator(A, { collectEvents: true });
    acc.apply(mintOperation(100, '1.0000000'));
    const before = acc.snapshot;
    acc.apply({
      id: 'ignored',
      paging_token: token(101),
      transaction_successful: true,
      source_account: A.root,
      type: 'payment',
      asset_type: 'native',
      amount: '999.0000000',
      to: EXTERNAL,
      created_at: AT,
    });
    acc.apply({
      id: 'failed',
      paging_token: token(102),
      transaction_successful: false,
      source_account: A.emission,
      type: 'create_account',
      starting_balance: '500.0000000',
      account: EXTERNAL,
      created_at: AT,
    });
    expect(acc.snapshot).toEqual(before);
    expect(acc.events).toHaveLength(1);
  });

  it('collects merge diagnostics separately and leaves the accounting total untouched', () => {
    const acc = new CirculationAccumulator(A, { collectEvents: true });
    acc.apply(mintOperation(100, '10.0000000'));
    acc.apply({
      id: 'merge',
      paging_token: token(105),
      transaction_successful: true,
      source_account: A.emission,
      type: 'account_merge',
      account: A.emission,
      into: EXTERNAL,
      created_at: AT,
    });
    expect(acc.snapshot.mintedStroops).toBe(100000000n);
    expect(acc.events).toHaveLength(1);
    expect(acc.diagnostics).toHaveLength(1);
    expect(acc.diagnostics[0]).toMatchObject({ code: 'merge-mint-candidate', pagingToken: token(105) });
  });

  it('refuses to continue if reconstructed circulation becomes negative', () => {
    const acc = new CirculationAccumulator(A);
    acc.apply(mintOperation(100, '1.0000000'));
    expect(() => acc.apply(redeemOperation(105, '2.0000000'))).toThrow(/became negative/);
  });

  it('can run without retaining events for a low-memory sweep', () => {
    const acc = new CirculationAccumulator(A);
    acc.apply(mintOperation(100, '1.0000000'));
    acc.apply(redeemOperation(105, '0.2500000'));
    expect(acc.events).toHaveLength(0);
    expect(acc.atLedger(105)).toBeNull();
    expect(acc.snapshot.circulationStroops).toBe(7500000n);
  });
});
