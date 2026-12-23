import { describe, expect, it } from 'vitest';
import { METAL_CONFIG } from '../src/domain/accounts';
import { classifyOperation, type HorizonOperation } from '../src/domain/classify';

const A = METAL_CONFIG.KAU.accounts;
const EXTERNAL = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const OTHER = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBUS';
const AT = '2026-10-22T02:51:26Z';

function payment(overrides: Partial<HorizonOperation> = {}): HorizonOperation {
  return {
    id: '1',
    paging_token: '1',
    transaction_successful: true,
    source_account: A.root,
    type: 'payment',
    type_i: 1,
    created_at: AT,
    asset_type: 'native',
    amount: '1.0000000',
    to: EXTERNAL,
    ...overrides,
  };
}

function createAccount(overrides: Partial<HorizonOperation> = {}): HorizonOperation {
  return {
    id: '2',
    paging_token: '2',
    transaction_successful: true,
    source_account: A.root,
    type: 'create_account',
    type_i: 0,
    created_at: AT,
    starting_balance: '1.0000000',
    account: EXTERNAL,
    ...overrides,
  };
}

describe('mint classification', () => {
  it('counts a native create_account from Emission to a non-Root account', () => {
    const result = classifyOperation(createAccount({ source_account: A.emission, starting_balance: '12.5000000' }), A);
    expect(result).toMatchObject({ kind: 'mint', operationType: 'create_account', amountStroops: 125000000n });
  });

  it('counts a native payment from Emission to a non-Root account', () => {
    const result = classifyOperation(payment({ source_account: A.emission, amount: '1.2500000' }), A);
    expect(result).toMatchObject({ kind: 'mint', operationType: 'payment', amountStroops: 12500000n });
  });

  it('does not count Emission -> Root or anything involving Fee Pool', () => {
    expect(classifyOperation(createAccount({ source_account: A.emission, account: A.root }), A)).toEqual({
      kind: 'ignored',
      reason: 'not-a-mint-or-redemption',
    });
    expect(classifyOperation(payment({ source_account: A.emission, to: A.root }), A)).toEqual({
      kind: 'ignored',
      reason: 'not-a-mint-or-redemption',
    });
    expect(classifyOperation(payment({ source_account: A.emission, to: A.feePool }), A)).toEqual({
      kind: 'ignored',
      reason: 'fee-pool-involved',
    });
    expect(classifyOperation(createAccount({ source_account: A.feePool }), A)).toEqual({
      kind: 'ignored',
      reason: 'fee-pool-involved',
    });
  });

  it('counts non-native payments as neither mint nor redemption', () => {
    for (const asset_type of ['credit_alphanum4', 'credit_alphanum12', 'undefined']) {
      const result = classifyOperation(payment({ source_account: A.emission, asset_type }), A);
      expect(result).toEqual({ kind: 'ignored', reason: 'non-native-payment' });
    }
  });

  it('ignores failed operations completely', () => {
    expect(classifyOperation(payment({ source_account: A.emission, transaction_successful: false }), A)).toEqual({
      kind: 'ignored',
      reason: 'failed',
    });
  });
});

describe('redemption classification', () => {
  it('counts a native payment from Hot Wallet to Emission or Root', () => {
    for (const to of [A.emission, A.root]) {
      const result = classifyOperation(payment({ source_account: A.hotWallet, to, amount: '3.0000000' }), A);
      expect(result).toMatchObject({ kind: 'redemption', operationType: 'payment', amountStroops: 30000000n });
    }
  });

  it('does not treat Hot Wallet payments elsewhere as redemption', () => {
    expect(classifyOperation(payment({ source_account: A.hotWallet, to: OTHER }), A)).toEqual({
      kind: 'ignored',
      reason: 'not-a-mint-or-redemption',
    });
    expect(classifyOperation(payment({ source_account: A.hotWallet, to: A.feePool }), A)).toEqual({
      kind: 'ignored',
      reason: 'fee-pool-involved',
    });
  });

  it('does not treat a create_account from Hot Wallet as redemption', () => {
    expect(classifyOperation(createAccount({ source_account: A.hotWallet, account: A.root }), A)).toEqual({
      kind: 'ignored',
      reason: 'not-a-mint-or-redemption',
    });
  });

  it('does not classify unrelated payment paths', () => {
    expect(classifyOperation({ ...payment({ source_account: A.emission }), type: 'path_payment_strict_send' }, A)).toEqual({
      kind: 'ignored',
      reason: 'other-operation-type',
    });
    expect(classifyOperation(payment({ source_account: OTHER, to: A.root }), A)).toEqual({
      kind: 'ignored',
      reason: 'not-a-mint-or-redemption',
    });
  });
});

describe('account merges and malformed qualifying operations', () => {
  it('surfaces merges that the legacy SQL view would classify instead of counting them', () => {
    const mint = classifyOperation(
      { ...createAccount(), type: 'account_merge', account: A.emission, into: EXTERNAL },
      A,
    );
    expect(mint).toMatchObject({ kind: 'diagnostic', code: 'merge-mint-candidate' });

    const redemption = classifyOperation(
      { ...createAccount(), type: 'account_merge', account: A.hotWallet, into: A.root },
      A,
    );
    expect(redemption).toMatchObject({ kind: 'diagnostic', code: 'merge-redemption-candidate' });
  });

  it('ignores non-qualifying merges without raising noise', () => {
    expect(
      classifyOperation({ ...createAccount(), type: 'account_merge', account: A.emission, into: A.root }, A),
    ).toEqual({ kind: 'ignored', reason: 'other-operation-type' });
    expect(
      classifyOperation({ ...createAccount(), type: 'account_merge', account: OTHER, into: A.hotWallet }, A),
    ).toEqual({ kind: 'ignored', reason: 'other-operation-type' });
    expect(
      classifyOperation({ ...createAccount(), type: 'account_merge', account: A.emission, into: A.feePool }, A),
    ).toEqual({ kind: 'ignored', reason: 'other-operation-type' });
  });

  it('reports malformed qualifying operations rather than counting a partial amount', () => {
    const badAmount = classifyOperation(payment({ source_account: A.emission, amount: 'not-a-number' }), A);
    expect(badAmount).toMatchObject({ kind: 'diagnostic', code: 'malformed-qualifying-operation' });
    const missingAmount = classifyOperation(payment({ source_account: A.emission, amount: undefined }), A);
    expect(missingAmount).toMatchObject({ kind: 'diagnostic', code: 'malformed-qualifying-operation' });
    const missingDestination = classifyOperation(payment({ source_account: A.emission, to: undefined }), A);
    expect(missingDestination).toMatchObject({ kind: 'diagnostic', code: 'malformed-qualifying-operation' });
  });
});
