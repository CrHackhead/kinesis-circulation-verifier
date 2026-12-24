import { describe, expect, it } from 'vitest';
import { METAL_CONFIG } from '../src/domain/accounts';
import { deriveMasterPublicKey } from '../src/domain/derive';
import type { PaymentTraceAddressResponse, PaymentTraceTransactionResponse } from '../src/payment-trace/types';
import { PaymentTraceError, PaymentTraceService } from '../server/payment-trace';
import { openSignalDb } from '../server/signal/db';
import { startSignalApi } from './api-test-server';

const HASH = 'a'.repeat(64);
const KAU = METAL_CONFIG.KAU.accounts;
const KAU_ORIGIN = new URL(METAL_CONFIG.KAU.horizonUrl).origin;
const KAG_ORIGIN = new URL(METAL_CONFIG.KAG.horizonUrl).origin;
const NOW = new Date('2026-12-24T12:00:00.000Z');
const USER_ADDRESS = deriveMasterPublicKey('payment-trace-test-user');

interface RecordedRequest {
  url: URL;
  method: string;
  headers: Headers;
}

function transactionRecords(): { tx: Record<string, unknown>; operations: Array<Record<string, unknown>> } {
  const common = { transaction_successful: true, transaction_hash: HASH, created_at: '2026-12-20T10:00:00Z' };
  return {
    tx: {
      hash: HASH,
      ledger: 123456,
      created_at: '2026-12-20T10:00:00Z',
      successful: true,
      source_account: KAU.emission,
      fee_charged: '100',
      operation_count: 4,
      memo_type: 'text',
      memo: 'thanks\u0000   <script>alert(1)</script>',
    },
    operations: [
      { ...common, id: 'op-1', paging_token: '101', type: 'payment', asset_type: 'native', source_account: KAU.emission, to: 'GUSERONE', amount: '12.5000000' },
      { ...common, id: 'op-2', paging_token: '102', type: 'payment', asset_type: 'native', source_account: KAU.hotWallet, to: KAU.emission, amount: '3.0000000' },
      { ...common, id: 'op-3', paging_token: '103', type: 'payment', asset_type: 'native', source_account: 'GUSERONE', to: 'GUSERTWO', amount: '1.2500000' },
      { ...common, id: 'op-4', paging_token: '104', type: 'payment', asset_type: 'credit_alphanum4', asset_code: 'USDC', source_account: 'GUSERONE', to: 'GUSERTWO', amount: '5.0000000' },
    ],
  };
}

function transactionFetch(records: ReturnType<typeof transactionRecords>, requests: RecordedRequest[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    requests.push({ url, method: String(init?.method ?? 'GET'), headers: new Headers(init?.headers) });
    if (url.origin === KAU_ORIGIN) {
      if (url.pathname === `/transactions/${HASH}`) return Response.json(records.tx);
      if (url.pathname === `/transactions/${HASH}/operations`) {
        return Response.json({ _embedded: { records: records.operations }, _links: {} });
      }
    }
    if (url.origin === KAG_ORIGIN) return new Response('not found', { status: 404 });
    return new Response('unexpected URL', { status: 500 });
  }) as typeof fetch;
}

describe('Payment Trace — transaction explainer', () => {
  it('explains native KAU movements, sanitises the memo and classifies only the real mint/redemption as supply events', async () => {
    const requests: RecordedRequest[] = [];
    const service = new PaymentTraceService({ fetchImpl: transactionFetch(transactionRecords(), requests), now: () => NOW });
    const result = (await service.lookupTransaction(HASH.toUpperCase())) as PaymentTraceTransactionResponse;

    expect(result.kind).toBe('transaction');
    expect(result.hash).toBe(HASH);
    expect(result.cached).toBe(false);
    expect(result.generatedAt).toBe(NOW.toISOString());
    expect(result.warnings).toEqual([]);
    expect(result.notice).toMatch(/does not confirm that Kinesis credited/);
    const kau = result.networks.find((network) => network.metal === 'KAU')!;
    const kag = result.networks.find((network) => network.metal === 'KAG')!;
    expect(kag.status).toBe('not-found');
    expect(kag.transaction).toBeNull();
    expect(kau.status).toBe('found');
    expect(kau.horizonUrl).toBe(`${KAU_ORIGIN}/transactions/${HASH}`);
    expect(kau.transaction).toMatchObject({
      hash: HASH,
      ledger: 123456,
      successful: true,
      sourceAccount: KAU.emission,
      operationCount: 4,
      memoType: 'text',
      memo: 'thanks <script>alert(1)</script>',
      memoTruncated: false,
    });
    expect(kau.operations).toHaveLength(3);
    expect(kau.otherOperations).toBe(1);
    expect(kau.operations.map((operation) => operation.type)).toEqual(['payment', 'payment', 'payment']);
    expect(kau.operations[0]).toMatchObject({
      index: 0,
      sourceAccount: KAU.emission,
      destinationAccount: 'GUSERONE',
      amount: '12.5000000',
      successful: true,
      ledger: 123456,
      direction: null,
      qualification: { qualifying: true, kind: 'mint', label: 'Qualifying mint', reason: null, diagnostic: null },
    });
    expect(kau.operations[1]?.qualification).toMatchObject({ qualifying: true, kind: 'redemption' });
    expect(kau.operations[2]?.qualification).toMatchObject({ qualifying: false, kind: null, reason: 'not-a-mint-or-redemption', label: 'Not a qualifying mint or redemption' });

    // Only the mint and the redemption are supply events; the ordinary payment is still shown as a real movement.
    expect(kau.qualifying).toHaveLength(2);
    expect(kau.qualifying[0]).toMatchObject({
      metal: 'KAU', kind: 'mint', operationType: 'payment', amount: '12.5000000', sourceAccount: KAU.emission, destinationAccount: 'GUSERONE', ledger: 123456, operationIndex: 0,
    });
    expect(kau.qualifying[0]?.signalsUrl).toBe('/signals.html?metal=KAU&kind=mint');
    expect(kau.qualifying[1]).toMatchObject({ metal: 'KAU', kind: 'redemption', amount: '3.0000000', signalsUrl: '/signals.html?metal=KAU&kind=redemption' });
    expect(kau.truncated).toBe(false);
    // Memo is rendered as plain text in the UI; no escaped HTML markup is injected here.
    expect(kau.transaction?.memo).not.toContain('\u0000');

    // No credentials are sent to Horizon; this is a public GET-only lookup.
    expect(requests.length).toBeGreaterThanOrEqual(3);
    for (const request of requests) expect(request.method).toBe('GET');
    for (const request of requests.filter((entry) => entry.url.pathname === `/transactions/${HASH}`)) expect(request.url.search).toBe('');
    const operationsRequest = requests.find((entry) => entry.url.pathname === `/transactions/${HASH}/operations`);
    expect(operationsRequest?.url.searchParams.get('limit')).toBe('200');
    expect(operationsRequest?.url.searchParams.get('order')).toBe('asc');
    expect(operationsRequest?.url.searchParams.get('include_failed')).toBe('true');

    const requestsAfterFirst = requests.length;
    const cached = (await service.lookupTransaction(HASH)) as PaymentTraceTransactionResponse;
    expect(cached.cached).toBe(true);
    expect(requests.length).toBe(requestsAfterFirst);
    expect(cached.networks.find((network) => network.metal === 'KAU')?.qualifying).toHaveLength(2);
  });

  it('truncates long public memos and reports clean, non-memo transactions without inventing one', async () => {
    const requests: RecordedRequest[] = [];
    const records = transactionRecords();
    records.tx.memo = `id: ${'9'.repeat(400)}`;
    const longMemo = new PaymentTraceService({ fetchImpl: transactionFetch(records, requests), now: () => NOW });
    const first = (await longMemo.lookupTransaction(HASH)) as PaymentTraceTransactionResponse;
    const kau = first.networks.find((network) => network.metal === 'KAU')!;
    expect(kau.transaction?.memo).toHaveLength(300);
    expect(kau.transaction?.memoTruncated).toBe(true);

    const noMemoRecords = transactionRecords();
    noMemoRecords.tx.memo_type = 'none';
    delete noMemoRecords.tx.memo;
    const noMemo = new PaymentTraceService({ fetchImpl: transactionFetch(noMemoRecords, []), now: () => NOW });
    const second = (await noMemo.lookupTransaction(HASH)) as PaymentTraceTransactionResponse;
    expect(second.networks.find((network) => network.metal === 'KAU')?.transaction).toMatchObject({ memoType: 'none', memo: null, memoTruncated: false });
  });
});

describe('Payment Trace — address activity', () => {
  const addressFetch = (requests: RecordedRequest[]): typeof fetch =>
    (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input));
      requests.push({ url, method: String(init?.method ?? 'GET'), headers: new Headers(init?.headers) });
      if (url.origin === KAU_ORIGIN && url.pathname === `/accounts/${USER_ADDRESS}/operations`) {
        if (url.searchParams.get('cursor') === '899') {
          return Response.json({ _embedded: { records: [{ id: 'older', paging_token: '898', type: 'create_account', source_account: KAU.emission, account: USER_ADDRESS, starting_balance: '4.0000000', transaction_successful: true, transaction_hash: HASH, created_at: '2026-12-19T09:00:00Z' }] }, _links: {} });
        }
        return Response.json({
          _embedded: {
            records: [
              { id: 'in-1', paging_token: '900', type: 'payment', asset_type: 'native', source_account: KAU.emission, to: USER_ADDRESS, amount: '5.0000000', transaction_successful: true, transaction_hash: HASH, created_at: '2026-12-20T10:00:00Z' },
              { id: 'out-1', paging_token: '899', type: 'payment', asset_type: 'native', source_account: USER_ADDRESS, to: KAU.hotWallet, amount: '2.0000000', transaction_successful: true, transaction_hash: HASH, created_at: '2026-12-19T10:00:00Z' },
            ],
          },
          _links: {},
        });
      }
      if (url.origin === KAG_ORIGIN && url.pathname === `/accounts/${USER_ADDRESS}/operations`) {
        return Response.json({ _embedded: { records: [] }, _links: {} });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

  it('shows native movement direction relative to the address, keeps the supply rule separate and supports cursor paging', async () => {
    const requests: RecordedRequest[] = [];
    const service = new PaymentTraceService({ fetchImpl: addressFetch(requests), now: () => NOW });
    const result = (await service.lookupAddress(USER_ADDRESS.toLowerCase(), { limit: 2 })) as PaymentTraceAddressResponse;
    expect(result.kind).toBe('address');
    expect(result.address).toBe(USER_ADDRESS);
    expect(result.limit).toBe(2);
    expect(result.cached).toBe(false);
    expect(result.notice).toMatch(/not a balance statement/);
    expect(result.warnings).toEqual([]);

    const kau = result.networks.find((network) => network.metal === 'KAU')!;
    expect(kau).toMatchObject({ status: 'ok', returned: 2, shown: 2, otherOperations: 0, hasMore: true, nextCursor: '899' });
    expect(kau.horizonUrl).toBe(`${KAU_ORIGIN}/accounts/${USER_ADDRESS}/operations`);
    expect(kau.operations[0]).toMatchObject({ direction: 'in', amount: '5.0000000', sourceAccount: KAU.emission, destinationAccount: USER_ADDRESS });
    expect(kau.operations[0]?.qualification).toMatchObject({ qualifying: true, kind: 'mint' });
    expect(kau.operations[1]).toMatchObject({ direction: 'out', amount: '2.0000000', sourceAccount: USER_ADDRESS, destinationAccount: KAU.hotWallet });
    expect(kau.operations[1]?.qualification).toMatchObject({ qualifying: false, kind: null });

    const kag = result.networks.find((network) => network.metal === 'KAG')!;
    expect(kag).toMatchObject({ status: 'ok', returned: 0, shown: 0, hasMore: false, nextCursor: null, operations: [] });
    for (const request of requests) {
      expect(request.method).toBe('GET');
      expect(request.url.searchParams.get('limit')).toBe('2');
      expect(request.url.searchParams.get('order')).toBe('desc');
      expect(request.url.searchParams.get('include_failed')).toBe('true');
    }

    const nextPage = await service.lookupAddress(USER_ADDRESS, { limit: 2, cursor: '899' });
    const nextKau = nextPage.networks.find((network) => network.metal === 'KAU')!;
    expect(nextKau.operations[0]).toMatchObject({ direction: 'in', amount: '4.0000000', type: 'create_account', qualification: { qualifying: true, kind: 'mint' } });
    expect(nextKau.hasMore).toBe(false);
    expect(requests.some((request) => request.url.searchParams.get('cursor') === '899')).toBe(true);
  });

  it('validates hash, address, limit and cursor inputs without echoing or transmitting secret-shaped input', async () => {
    let fetchCalls = 0;
    const countingFetch = (async () => {
      fetchCalls += 1;
      return new Response('unused', { status: 404 });
    }) as typeof fetch;
    const service = new PaymentTraceService({ fetchImpl: countingFetch, now: () => NOW });
    for (const badHash of ['abc', 'g'.repeat(64), `${'a'.repeat(63)} `]) {
      await expect(service.lookupTransaction(badHash)).rejects.toMatchObject({ status: 400, code: 'invalid_request' });
    }
    await expect(service.lookupAddress('not-an-address')).rejects.toMatchObject({ status: 400, code: 'invalid_request' });
    const secret = `S${'A'.repeat(55)}`;
    try {
      await service.lookupAddress(secret);
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(PaymentTraceError);
      expect((error as PaymentTraceError).status).toBe(400);
      expect((error as Error).message).toMatch(/secret key/i);
      expect((error as Error).message).not.toContain(secret);
    }
    await expect(service.lookupAddress(USER_ADDRESS, { limit: 0 })).rejects.toThrow(/limit must be/);
    await expect(service.lookupAddress(USER_ADDRESS, { limit: 51 })).rejects.toThrow(/limit must be/);
    await expect(service.lookupAddress(USER_ADDRESS, { cursor: '00-11' })).rejects.toThrow(/cursor must be/);
    expect(fetchCalls).toBe(0);
  });

  it('returns a clear upstream error only when both networks fail, and still reports one network failure beside a valid result', async () => {
    const down = (async () => new Response('maintenance', { status: 503 })) as typeof fetch;
    const service = new PaymentTraceService({ fetchImpl: down, now: () => NOW });
    await expect(service.lookupTransaction(HASH)).rejects.toMatchObject({ status: 502, code: 'upstream_error' });
    await expect(service.lookupAddress(USER_ADDRESS)).rejects.toMatchObject({ status: 502, code: 'upstream_error' });

    const records = transactionRecords();
    const kauOnly = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      if (url.origin === KAU_ORIGIN && url.pathname === `/transactions/${HASH}`) return Response.json(records.tx);
      if (url.origin === KAU_ORIGIN && url.pathname === `/transactions/${HASH}/operations`) return Response.json({ _embedded: { records: records.operations }, _links: {} });
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const partial = new PaymentTraceService({ fetchImpl: kauOnly, now: () => NOW });
    const result = await partial.lookupTransaction(HASH);
    expect(result.networks.find((network) => network.metal === 'KAU')?.status).toBe('found');
    expect(result.networks.find((network) => network.metal === 'KAG')?.status).toBe('error');
    expect(result.warnings.join(' ')).toMatch(/KAG: Horizon returned HTTP 503/);
  });
});

describe('Payment Trace — HTTP API, caching and rate limit', () => {
  it('serves public CORS GET/HEAD, caches, rate-limits with Retry-After, and refuses secret-shaped input without echoing it', async () => {
    const records = transactionRecords();
    const requests: RecordedRequest[] = [];
    const service = new PaymentTraceService({
      fetchImpl: transactionFetch(records, requests),
      now: () => NOW,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    const api = await startSignalApi({ db: openSignalDb(':memory:'), now: () => NOW, paymentTrace: service });
    try {
      const first = await fetch(`${api.base}/api/v1/payment-trace/tx/${HASH}`);
      expect(first.status).toBe(200);
      expect(first.headers.get('access-control-allow-origin')).toBe('*');
      expect(first.headers.get('cache-control')).toBe('no-store');
      const firstBody = (await first.json()) as PaymentTraceTransactionResponse;
      expect(firstBody.kind).toBe('transaction');
      expect(firstBody.cached).toBe(false);
      expect(firstBody.networks.find((network) => network.metal === 'KAU')?.qualifying).toHaveLength(2);

      const second = await fetch(`${api.base}/api/v1/payment-trace/tx/${HASH}`, { method: 'HEAD' });
      expect(second.status).toBe(200);
      expect(second.headers.get('access-control-allow-origin')).toBe('*');
      expect((await second.text()).length).toBe(0);

      const third = await fetch(`${api.base}/api/v1/payment-trace/tx/${HASH}`);
      expect(third.status).toBe(429);
      expect(third.headers.get('access-control-allow-origin')).toBe('*');
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
      const errorBody = (await third.json()) as { error: { code: string; message: string } };
      expect(errorBody.error.code).toBe('rate_limited');
      expect(errorBody.error.message).toMatch(/Too many Payment Trace lookups/);

      const preflight = await fetch(`${api.base}/api/v1/payment-trace/tx/${HASH}`, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

      const wrongMethod = await fetch(`${api.base}/api/v1/payment-trace/tx/${HASH}`, { method: 'POST' });
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      await api.close();
    }

    // Separate service/server: secret-shaped input is rejected before any Horizon request.
    let secretFetchCalls = 0;
    const secretService = new PaymentTraceService({
      fetchImpl: (async () => {
        secretFetchCalls += 1;
        return new Response('unused', { status: 404 });
      }) as typeof fetch,
      now: () => NOW,
      rateLimitMax: 20,
    });
    const secretApi = await startSignalApi({ db: openSignalDb(':memory:'), now: () => NOW, paymentTrace: secretService });
    try {
      const secret = `S${'B'.repeat(55)}`;
      const response = await fetch(`${secretApi.base}/api/v1/payment-trace/address/${secret}`);
      expect(response.status).toBe(400);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      const text = await response.text();
      expect(text).toMatch(/secret key/i);
      expect(text).not.toContain(secret);
      expect(secretFetchCalls).toBe(0);

      const invalidHash = await fetch(`${secretApi.base}/api/v1/payment-trace/tx/abc`);
      expect(invalidHash.status).toBe(400);
      expect(((await invalidHash.json()) as { error: { code: string } }).error.code).toBe('invalid_request');
      const badLimit = await fetch(`${secretApi.base}/api/v1/payment-trace/address/${USER_ADDRESS}?limit=0`);
      expect(badLimit.status).toBe(400);
      expect(secretFetchCalls).toBe(0);
    } finally {
      await secretApi.close();
    }
  });

  it('lists the Payment Trace routes in API discovery', async () => {
    const api = await startSignalApi({ db: openSignalDb(':memory:') });
    try {
      const body = (await (await fetch(`${api.base}/api/v1`)).json()) as { endpoints: Array<{ path: string }> };
      const paths = body.endpoints.map((endpoint) => endpoint.path);
      expect(paths).toContain('/api/v1/payment-trace/tx/{hash}');
      expect(paths).toContain('/api/v1/payment-trace/address/{address}');
      expect(paths).toContain('/api/v1/backing/watch');
    } finally {
      await api.close();
    }
  });
});
