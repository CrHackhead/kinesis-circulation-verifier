import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StatementReport } from '../src/statements/types';
import { SignalInputError } from '../server/signal/errors';
import { openSignalDb } from '../server/signal/db';
import {
  buildSignedHeaders,
  kinesisGet,
  nextNonce,
  parseOhlcPayload,
  signKinesisRequest,
  statementPath,
} from '../server/statements/client';
import {
  buildDailyBalances,
  buildMonthlyReceipts,
  buildTaxPack,
  decimalToStroops,
  formatStroops,
  normalizeHoldings,
  normalizeStatementRows,
  percentOf,
} from '../server/statements/compute';
import { buildDemoStatements } from '../server/statements/demo';
import { isLoopbackBindHost, statementsEnabledForHost } from '../server/statements/policy';
import { buildStatementReport } from '../server/statements/service';
import { startSignalApi } from './api-test-server';

/** Fake OHLC: KAU 100.0000000, KAG 50.0000000 on every day from the requested lookback to 2026-12-24. */
const fakeOhlc = (async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
  const symbol = url.searchParams.get('symbolId') ?? '';
  const from = new Date(url.searchParams.get('fromDate') ?? '2025-12-30T00:00:00.000Z');
  const end = new Date('2026-12-24T00:00:00.000Z');
  const close = symbol.startsWith('KAU') ? 100 : 50;
  const ohlcData = [];
  for (const day = new Date(from); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    ohlcData.push({ symbolId: symbol, createdAt: day.toISOString(), close });
  }
  return new Response(JSON.stringify({ ohlcData, olderDataPresent: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

describe('Kinesis API client', () => {
  it('signs nonce + method + path + body as uppercase HMAC-SHA256', () => {
    const signature = signKinesisRequest('private-key', { nonce: '1700000000000', method: 'GET', path: '/v1/exchange/holdings' });
    const expected = createHmac('sha256', 'private-key').update('1700000000000GET/v1/exchange/holdings').digest('hex').toUpperCase();
    expect(signature).toBe(expected);
    expect(signature).toMatch(/^[0-9A-F]{64}$/);
    const headers = buildSignedHeaders({ publicKey: 'pk', privateKey: 'private-key', method: 'GET', path: '/v1/exchange/holdings', nonce: '1700000000000' });
    expect(headers['x-api-key']).toBe('pk');
    expect(headers['x-nonce']).toBe('1700000000000');
    expect(headers['x-signature']).toBe(expected);
    expect(headers['Content-Type']).toBe('application/json');

    // Same-millisecond starts must never reuse an X-Nonce.
    const base = 4_000_000_000_000;
    const first = Number(nextNonce(base));
    const second = Number(nextNonce(base));
    const third = Number(nextNonce(base + 10));
    expect(first).toBeGreaterThanOrEqual(base);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(String(third)).toMatch(/^\d{13}$/);
  });

  it('sends the statement query string but signs only the path without it', async () => {
    const path = statementPath('2026-01-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z', 'KAU');
    expect(path).toMatch(/^\/v1\/exchange\/reporting\/account-balance-statement\?/);
    const params = new URL(`https://x${path}`).searchParams;
    expect(params.get('fromDate')).toBe('2026-01-01T00:00:00.000Z');
    expect(params.get('toDate')).toBe('2026-03-31T23:59:59.999Z');
    expect(params.get('currencyCode')).toBe('KAU');

    let capturedUrl: URL | null = null;
    let capturedHeaders: Headers | null = null;
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      capturedUrl = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({ data: [] });
    }) as typeof fetch;
    await kinesisGet({ publicKey: 'pk_test_public', privateKey: 'sk_test_private', path }, { fetchImpl: fakeFetch, now: () => new Date('2026-04-05T12:00:00.000Z') });
    expect(capturedUrl).not.toBeNull();
    expect(capturedUrl!.searchParams.get('currencyCode')).toBe('KAU');
    const nonce = capturedHeaders!.get('x-nonce')!;
    const pathnameOnly = signKinesisRequest('sk_test_private', { nonce, method: 'GET', path: '/v1/exchange/reporting/account-balance-statement' });
    const withQuery = signKinesisRequest('sk_test_private', { nonce, method: 'GET', path });
    expect(capturedHeaders!.get('x-signature')).toBe(pathnameOnly);
    expect(capturedHeaders!.get('x-signature')).not.toBe(withQuery);
  });

  it('parses public OHLC candles into date → close strings and skips unusable rows', () => {
    const prices = parseOhlcPayload(
      { ohlcData: [
        { symbolId: 'KAU_C1USD', createdAt: '2026-01-02T00:00:00.000Z', close: 117.34 },
        { symbolId: 'KAU_C1USD', createdAt: '2026-01-03T00:00:00.000Z', close: '117.5' },
        { symbolId: 'KAU_C1USD', createdAt: 'not-a-date', close: 1 },
        { symbolId: 'KAU_C1USD', createdAt: '2026-01-04T00:00:00.000Z', close: null },
        { symbolId: 'KAG_C1USD', createdAt: '2026-01-02T00:00:00.000Z', close: 50 },
      ] },
      'KAU_C1USD',
    );
    expect([...prices.keys()]).toEqual(['2026-01-02', '2026-01-03']);
    expect(prices.get('2026-01-02')).toBe('117.3400000');
    expect(prices.get('2026-01-03')).toBe('117.5000000');
    expect(parseOhlcPayload(null, 'KAU_C1USD').size).toBe(0);
  });
});

describe('Yield receipt calculations', () => {
  const rows = [
    { DateTime: '2026-02-04T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '120.0000000', Closing_Balance: '120.3000000', Amount: '0.3000000', Transaction_Type: 'Yield' },
    { DateTime: '2026-02-10T14:00:00Z', Currency_Code: 'KAU', Starting_Balance: '120.3000000', Closing_Balance: '150.3000000', Amount: '30.0000000', Transaction_Type: 'Trade' },
    { DateTime: '2026-02-10T15:00:00Z', Currency_Code: 'KAG', Starting_Balance: '45.0000000', Closing_Balance: '46.0000000', Amount: '1.0000000', Transaction_Type: 'Trade' },
  ];

  it('normalizes real capitalized Kinesis statement fields inside common wrappers', () => {
    const normalized = normalizeStatementRows({ data: rows }, 'KAU');
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({ day: '2026-02-04', type: 'Yield', currency: 'KAU' });
    expect(formatStroops(normalized[0]!.deltaStroops)).toBe('0.3000000');
    expect(formatStroops(normalized[1]!.deltaStroops)).toBe('30.0000000');
    // Symbol-keyed map with the currency omitted on each row.
    const symbolMap = {
      KAU: [{ DateTime: '2026-02-04T09:00:00Z', Starting_Balance: '120', Closing_Balance: '120.3', Transaction_Type: 'Yield' }],
      KAG: [{ DateTime: '2026-02-04T09:00:00Z', Starting_Balance: '45', Closing_Balance: '45.1', Transaction_Type: 'Yield' }],
    };
    expect(normalizeStatementRows(symbolMap, 'KAU')[0]).toMatchObject({ currency: 'KAU', closingStroops: 1_203_000_000n });
    expect(normalizeStatementRows(symbolMap, 'KAG')[0]).toMatchObject({ currency: 'KAG', closingStroops: 451_000_000n });
    expect(normalizeStatementRows([], 'KAU')).toEqual([]);
  });

  it('carries balances through quiet days and refuses to invent an opening balance', () => {
    const normalized = normalizeStatementRows(rows, 'KAU');
    const daily = buildDailyBalances(normalized, '2026-02-01', '2026-02-12');
    expect(daily).not.toBeNull();
    expect(formatStroops(daily!.get('2026-02-01')!)).toBe('120.0000000'); // before the first row: first Starting_Balance
    expect(formatStroops(daily!.get('2026-02-03')!)).toBe('120.0000000');
    expect(formatStroops(daily!.get('2026-02-04')!)).toBe('120.3000000');
    expect(formatStroops(daily!.get('2026-02-09')!)).toBe('120.3000000');
    expect(formatStroops(daily!.get('2026-02-10')!)).toBe('150.3000000');
    expect(formatStroops(daily!.get('2026-02-12')!)).toBe('150.3000000');
    expect(buildDailyBalances([], '2026-02-01', '2026-02-12')).toBeNull();
    const noStarting = normalizeStatementRows(
      [{ DateTime: '2026-02-04T09:00:00Z', Currency_Code: 'KAU', Closing_Balance: '120.3', Transaction_Type: 'Yield' }],
      'KAU',
    );
    expect(() => buildDailyBalances(noStarting, '2026-02-01', '2026-02-12')).toThrow(/Starting_Balance/);
  });

  it('turns monthly average balances and next-month payouts into receipts without floating point', () => {
    // January: flat 100 KAU; payout 0.25 KAU on 4 Feb. February: flat 100.25? no activity except rows; payout window March is fully covered.
    const normalized = normalizeStatementRows(
      [
        { DateTime: '2026-02-04T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '100.0000000', Closing_Balance: '100.2500000', Transaction_Type: 'Yield' },
        { DateTime: '2026-03-04T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '100.2500000', Closing_Balance: '100.5000000', Transaction_Type: 'Yield' },
      ],
      'KAU',
    );
    const daily = buildDailyBalances(normalized, '2026-01-01', '2026-03-31')!;
    const receipts = buildMonthlyReceipts(daily, normalized.filter((row) => /yield/i.test(row.type)), '2026-01-01', '2026-03-31');
    expect(receipts.map((receipt) => receipt.month)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(receipts[0]).toMatchObject({
      days: 31,
      averageBalance: '100.0000000',
      paid: '0.2500000',
      paidDates: ['2026-02-04'],
      status: 'paid',
      impliedMonthlyPct: '0.2500',
      annualizedPct: '3.0000',
    });
    expect(receipts[1]).toMatchObject({ status: 'paid', paid: '0.2500000', paidDates: ['2026-03-04'] });
    expect(receipts[2]).toMatchObject({ status: 'awaiting-payout', paid: '0.0000000', impliedMonthlyPct: null, annualizedPct: null });
    expect(percentOf(1n, 3n, 4)).toBe('33.3333');
    expect(percentOf(1n, 0n, 4)).toBeNull();
    expect(formatStroops(decimalToStroops('12.34567895'))).toBe('12.3456790'); // >7 decimals rounded half-up
    expect(normalizeHoldings({ KAU: { available: 120.5, allocatedOnExchange: 0 }, BAD: {} })).toEqual({
      KAU: { available: '120.5000000', allocatedOnExchange: '0.0000000' },
    });
  });

  it('builds the synthetic demo report with eleven complete accrual months', async () => {
    const report = await buildStatementReport({ demo: true }, { fetchImpl: fakeOhlc, now: () => new Date('2026-12-24T12:00:00.000Z') });
    expect(report.source).toBe('demo');
    expect(report.range).toMatchObject({ fromDay: '2026-01-01', toDay: '2026-12-24' });
    expect(report.daily).toHaveLength(358);
    expect(report.daily[0]).toMatchObject({
      date: '2026-01-01',
      balances: { KAU: '120.0000000', KAG: '45.0000000' },
      prices: { KAU: '100.0000000', KAG: '50.0000000' },
      totalValue: '14250.0000000',
      partial: false,
    });
    expect(report.daily.at(-1)?.date).toBe('2026-12-24');
    expect(report.metals.KAU.months).toHaveLength(11);
    expect(report.metals.KAG.months).toHaveLength(11);
    expect(report.metals.KAU.months.map((month) => month.month)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
    ]);
    expect(report.metals.KAU.months[0]).toMatchObject({
      averageBalance: '120.0000000',
      paid: '0.3000000',
      paidDates: ['2026-02-04'],
      status: 'paid',
      impliedMonthlyPct: '0.2500',
      annualizedPct: '3.0000',
    });
    expect(report.metals.KAG.months[0]).toMatchObject({
      averageBalance: '45.0000000',
      paid: '0.1350000',
      status: 'paid',
      impliedMonthlyPct: '0.3000',
      annualizedPct: '3.6000',
    });
    expect(report.metals.KAU.months.every((month) => month.status === 'paid')).toBe(true);
    expect(report.metals.KAU.closingBalance).toBe(report.holdings.KAU?.available);
    expect(report.metals.KAG.closingBalance).toBe(report.holdings.KAG?.available);
    expect(report.metals.KAU.yieldRows).toBe(11);
    expect(report.value).toMatchObject({ startDate: '2026-01-01', latestDate: '2026-12-24', startValue: '14250.0000000' });
    expect(report.value.change).not.toBeNull();
    expect(report.value.changePct).not.toBeNull();
    expect(report.value.high).not.toBeNull();
    expect(report.eligibility.automatic).toBe(false);
    expect(report.eligibility.items.map((item) => item.id)).toEqual(['kyc', 'blacklist', 'wallets', 'snapshot']);
    expect(report.eligibility.observations.join(' ')).toMatch(/KAU: detected 11 yield payout rows/);
    expect(report.eligibility.observations.join(' ')).not.toMatch(/no payout row appeared/);
    expect(report.notices.join(' ')).toMatch(/attributed to the previous calendar month/);
    expect(report.notices.join(' ')).not.toMatch(/price history was unavailable/);
  });
});

describe('Statements service and HTTP route', () => {
  it('uses signed read-only GET requests for a live report and never echoes the keys', async () => {
    const accountRequests: Array<{ url: URL; headers: Headers; method: string }> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const liveFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      if (url.origin === 'https://fastapi.kinesis.money') return fakeOhlc(input, init);
      if (url.origin !== 'https://client-api.kinesis.money') return new Response('unexpected host', { status: 404 });
      accountRequests.push({ url, headers: new Headers(init?.headers), method: String(init?.method ?? 'GET') });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 8));
      inFlight -= 1;
      if (url.pathname === '/v1/exchange/holdings') {
        return Response.json({ KAU: { available: 100.5, allocatedOnExchange: 25 }, KAG: { available: 20.12, allocatedOnExchange: 0 }, USD: { available: 42.0, allocatedOnExchange: 0 } });
      }
      if (url.pathname === '/v1/exchange/reporting/account-balance-statement') {
        const metal = url.searchParams.get('currencyCode');
        const balance = metal === 'KAU' ? ['100.0000000', '100.2500000', '100.2500000', '100.5000000'] : ['20.0000000', '20.0600000', '20.0600000', '20.1200000'];
        const rows = [
          { DateTime: '2026-02-04T09:00:00Z', Transaction_Type: 'Holder Yield', Currency_Code: metal, Starting_Balance: balance[0], Closing_Balance: balance[1], Amount: metal === 'KAU' ? '0.2500000' : '0.0600000' },
          { DateTime: '2026-03-04T09:00:00Z', Transaction_Type: 'Yield', Currency_Code: metal, Starting_Balance: balance[2], Closing_Balance: balance[3], Amount: metal === 'KAU' ? '0.2500000' : '0.0600000' },
        ];
        return Response.json({ data: rows });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const report = await buildStatementReport(
      { publicKey: 'pk_test_public', privateKey: 'sk_test_private', fromDate: '2026-01-01', toDate: '2026-03-31' },
      { fetchImpl: liveFetch, now: () => new Date('2026-04-05T12:00:00.000Z') },
    );
    expect(report.source).toBe('kinesis-api');
    expect(report.range).toMatchObject({ fromDay: '2026-01-01', toDay: '2026-03-31' });
    expect(report.holdings.KAU).toEqual({ available: '100.5000000', allocatedOnExchange: '25.0000000' });
    expect(report.holdings.KAG).toEqual({ available: '20.1200000', allocatedOnExchange: '0.0000000' });
    expect(report.holdings.USD).toEqual({ available: '42.0000000', allocatedOnExchange: '0.0000000' });
    expect(report.metals.KAU.rows).toBe(2);
    expect(report.metals.KAU.yieldRows).toBe(2);
    expect(report.metals.KAU.months.map((month) => month.status)).toEqual(['paid', 'paid', 'awaiting-payout']);
    expect(report.metals.KAU.months[0]).toMatchObject({
      month: '2026-01', averageBalance: '100.0000000', paid: '0.2500000', paidDates: ['2026-02-04'], impliedMonthlyPct: '0.2500', annualizedPct: '3.0000',
    });
    expect(report.metals.KAU.months[1]?.month).toBe('2026-02');
    expect(report.metals.KAU.months[1]?.paid).toBe('0.2500000');
    expect(report.metals.KAU.months[2]).toMatchObject({ status: 'awaiting-payout', paid: '0.0000000' });
    expect(report.metals.KAG.months[0]).toMatchObject({ averageBalance: '20.0000000', paid: '0.0600000', impliedMonthlyPct: '0.3000', annualizedPct: '3.6000' });
    expect(report.value.startValue).toBe('11000.0000000'); // 100 KAU × 100 + 20 KAG × 50
    expect(report.value.latestValue).toBe('11056.0000000'); // 100.5 × 100 + 20.12 × 50
    expect(report.eligibility.observations.join(' ')).toMatch(/detected 2 yield payout rows/i);

    expect(accountRequests).toHaveLength(3);
    expect(accountRequests.map((request) => request.url.pathname)).toEqual([
      '/v1/exchange/holdings',
      '/v1/exchange/reporting/account-balance-statement',
      '/v1/exchange/reporting/account-balance-statement',
    ]);
    expect(maxInFlight).toBe(1);
    const requestNonces = accountRequests.map((request) => Number(request.headers.get('x-nonce')));
    expect(new Set(requestNonces).size).toBe(3);
    expect(requestNonces[1]).toBeGreaterThan(requestNonces[0]!);
    expect(requestNonces[2]).toBeGreaterThan(requestNonces[1]!);
    for (const request of accountRequests) {
      expect(request.method).toBe('GET');
      expect(request.headers.get('x-api-key')).toBe('pk_test_public');
      expect(request.headers.get('content-type')).toBe('application/json');
      const nonce = request.headers.get('x-nonce');
      expect(nonce).toMatch(/^\d+$/);
      // Kinesis GET signatures cover the pathname only; the query string is sent but not signed.
      const path = request.url.pathname;
      const expected = signKinesisRequest('sk_test_private', { nonce: nonce!, method: 'GET', path });
      expect(request.headers.get('x-signature')).toBe(expected);
      if (request.url.search) {
        expect(request.headers.get('x-signature')).not.toBe(
          signKinesisRequest('sk_test_private', { nonce: nonce!, method: 'GET', path: `${request.url.pathname}${request.url.search}` }),
        );
      }
      expect(path).not.toContain('sk_test_private');
      expect(path).not.toContain('pk_test_public');
    }
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('sk_test_private');
    expect(serialized).not.toContain('pk_test_public');
  });

  it('turns a Kinesis 401 into a helpful error without echoing the key', async () => {
    const unauthorizedFetch = (async (): Promise<Response> => Response.json({ message: 'Invalid API key' }, { status: 401 })) as typeof fetch;
    try {
      await buildStatementReport(
        { publicKey: 'pk_test_public', privateKey: 'sk_test_private', fromDate: '2026-01-01', toDate: '2026-03-31' },
        { fetchImpl: unauthorizedFetch, now: () => new Date('2026-04-05T12:00:00.000Z') },
      );
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(SignalInputError);
      expect((error as SignalInputError).status).toBe(502);
      expect((error as Error).message).toMatch(/HTTP 401/);
      expect((error as Error).message).toMatch(/read permission/);
      expect((error as Error).message).not.toContain('sk_test_private');
      expect((error as Error).message).not.toContain('pk_test_public');
    }
  });

  it('validates dates, range and credentials before any request is made', async () => {
    const neverFetch = (async () => {
      throw new Error('must not be called');
    }) as typeof fetch;
    const now = () => new Date('2026-04-05T12:00:00.000Z');
    await expect(buildStatementReport({ fromDate: '2026-01-01', toDate: '2026-03-31' }, { fetchImpl: neverFetch, now })).rejects.toThrow(/publicKey and privateKey are required/);
    await expect(buildStatementReport({ publicKey: 'a', privateKey: 'b', fromDate: '2026-02-30', toDate: '2026-03-31' }, { fetchImpl: neverFetch, now })).rejects.toThrow(/fromDate/);
    await expect(buildStatementReport({ publicKey: 'a', privateKey: 'b', fromDate: '2026-04-01', toDate: '2026-03-31' }, { fetchImpl: neverFetch, now })).rejects.toThrow(/must not be later/);
    await expect(buildStatementReport({ publicKey: 'a', privateKey: 'b', fromDate: '2025-01-01', toDate: '2026-03-31' }, { fetchImpl: neverFetch, now })).rejects.toThrow(/too long/);
    await expect(buildStatementReport({ publicKey: 'a', privateKey: 'b', toDate: '2026-05-01' }, { fetchImpl: neverFetch, now })).rejects.toThrow(/future/);
    await expect(buildStatementReport(null, { fetchImpl: neverFetch, now })).rejects.toThrow(/JSON object/);
  });

  it('serves the demo report over the same-origin POST route (and not via CORS)', async () => {
    const db = openSignalDb(':memory:');
    const api = await startSignalApi({ db, statementFetch: fakeOhlc, now: () => new Date('2026-12-24T12:00:00.000Z') });
    try {
      const response = await fetch(`${api.base}/api/v1/statements/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demo: true }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      const report = (await response.json()) as StatementReport;
      expect(report.source).toBe('demo');
      expect(report.metals.KAU.months).toHaveLength(11);
      expect(report.daily).toHaveLength(358);

      const invalid = await fetch(`${api.base}/api/v1/statements/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publicKey: 'only-a-public-key' }),
      });
      expect(invalid.status).toBe(400);
      const errorBody = (await invalid.json()) as { error: { code: string; message: string } };
      expect(errorBody.error.code).toBe('invalid_request');
      expect(errorBody.error.message).toMatch(/privateKey are required/);

      const wrongMethod = await fetch(`${api.base}/api/v1/statements/report`);
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      await api.close();
    }
  });

  it('the demo generator is deterministic and labelled', () => {
    const first = buildDemoStatements();
    const second = buildDemoStatements();
    expect(first).toEqual(second);
    expect(first.fromDay).toBe('2026-01-01');
    expect(first.toDay).toBe('2026-12-24');
    expect(first.ratesPct).toEqual({ KAU: '0.25', KAG: '0.30' });
    expect(first.statements.KAU.length).toBeGreaterThan(10);
    expect(first.holdings.KAU?.available).toMatch(/^\d+\.\d{7}$/);
  });

  it('builds a tax-year pack grouped by payout date with honest complete-year flags', () => {
    const rows = normalizeStatementRows(
      [
        { DateTime: '2025-12-04T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '90.0000000', Closing_Balance: '90.2000000', Amount: '0.2000000', Transaction_Type: 'Yield', Transaction_ID: 'tx-nov' },
        { DateTime: '2026-01-05T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '90.2000000', Closing_Balance: '90.4500000', Amount: '0.2500000', Transaction_Type: 'Holder Yield', Transaction_ID: 'tx-dec' },
        { DateTime: '2026-01-06T14:00:00Z', Currency_Code: 'KAU', Starting_Balance: '90.4500000', Closing_Balance: '100.4500000', Amount: '10.0000000', Transaction_Type: 'Trade', Transaction_ID: 'tx-trade' },
        { DateTime: '2026-02-04T09:00:00Z', Currency_Code: 'KAU', Starting_Balance: '100.4500000', Closing_Balance: '100.7000000', Amount: '0.2500000', Transaction_Type: 'Yield', Transaction_ID: 'tx-jan' },
        { DateTime: '2026-03-04T09:00:00Z', Currency_Code: 'KAG', Starting_Balance: '20.0000000', Closing_Balance: '20.0600000', Amount: '0.0600000', Transaction_Type: 'Yield', Transaction_ID: 'kag-feb' },
      ],
      'KAU',
    );
    const kagRows = normalizeStatementRows(
      [{ DateTime: '2026-03-04T09:00:00Z', Currency_Code: 'KAG', Starting_Balance: '20.0000000', Closing_Balance: '20.0600000', Amount: '0.0600000', Transaction_Type: 'Yield', Transaction_ID: 'kag-feb' }],
      'KAG',
    );
    const partial = buildTaxPack({ KAU: rows, KAG: kagRows }, '2025-12-01', '2026-12-31');
    expect(partial.years.map((year) => year.year)).toEqual(['2026', '2025']);
    const y2026 = partial.years[0]!;
    expect(y2026).toMatchObject({ complete: true, KAU: { paid: '0.5000000', payouts: 2 }, KAG: { paid: '0.0600000', payouts: 1 } });
    const y2025 = partial.years[1]!;
    expect(y2025).toMatchObject({ complete: false, KAU: { paid: '0.2000000', payouts: 1 }, KAG: { paid: '0.0000000', payouts: 0 } });
    expect(partial.payouts.map((payout) => `${payout.date}:${payout.metal}`)).toEqual(['2026-03-04:KAG', '2026-02-04:KAU', '2026-01-05:KAU', '2025-12-04:KAU']);
    expect(partial.payouts.find((payout) => payout.date === '2026-01-05')).toMatchObject({ accrualMonth: '2025-12', transactionId: 'tx-dec', amount: '0.2500000' });
    expect(partial.payouts.find((payout) => payout.date === '2026-03-04')).toMatchObject({ accrualMonth: '2026-02', transactionId: 'kag-feb' });
    expect(partial.payouts.some((payout) => payout.transactionId === 'tx-trade')).toBe(false);
    expect(partial.note).toMatch(/not tax advice/);

    const full = buildTaxPack({ KAU: rows, KAG: kagRows }, '2025-01-01', '2026-12-31');
    expect(full.years.find((year) => year.year === '2025')?.complete).toBe(true);
    const clamped = buildTaxPack({ KAU: rows, KAG: kagRows }, '2026-01-01', '2026-12-31');
    expect(clamped.years.map((year) => year.year)).toEqual(['2026']);
    expect(clamped.years[0]?.complete).toBe(true);
  });

  it('adds the demo tax-year pack with payout rows, transaction IDs and the total equal to its monthly receipts', async () => {
    const report = await buildStatementReport({ demo: true }, { fetchImpl: fakeOhlc, now: () => new Date('2026-12-24T12:00:00.000Z') });
    expect(report.taxPack.years).toHaveLength(1);
    const year = report.taxPack.years[0]!;
    expect(year).toMatchObject({ year: '2026', complete: false, KAU: { payouts: 11 }, KAG: { payouts: 11 } });
    const kauPaid = report.metals.KAU.months.reduce((sum, month) => sum + decimalToStroops(month.paid), 0n);
    const kagPaid = report.metals.KAG.months.reduce((sum, month) => sum + decimalToStroops(month.paid), 0n);
    expect(year.KAU.paid).toBe(formatStroops(kauPaid));
    expect(year.KAG.paid).toBe(formatStroops(kagPaid));
    expect(report.taxPack.payouts).toHaveLength(22);
    expect(report.taxPack.payouts.find((payout) => payout.date === '2026-02-04' && payout.metal === 'KAU')).toMatchObject({
      amount: '0.3000000', accrualMonth: '2026-01', transactionId: 'demo-KAU-001',
    });
    expect(report.taxPack.payouts.every((payout) => /^demo-(KAU|KAG)-\d{3}$/.test(payout.transactionId ?? ''))).toBe(true);
    expect(report.taxPack.note).toMatch(/Grouped by payout date/);
  });

  it('retries transient Kinesis failures with fresh signed attempts and never retries 401', async () => {
    let calls = 0;
    const transient = (async () => {
      calls += 1;
      return calls <= 2 ? new Response('{"message":"busy"}', { status: 503 }) : Response.json({ KAU: { available: '1.0000000', allocatedOnExchange: '0.0000000' } });
    }) as typeof fetch;
    const result = await kinesisGet({ publicKey: 'pk', privateKey: 'sk', path: '/v1/exchange/holdings' }, { fetchImpl: transient, retryDelayMs: 0 });
    expect(result).toEqual({ KAU: { available: '1.0000000', allocatedOnExchange: '0.0000000' } });
    expect(calls).toBe(3);

    let authCalls = 0;
    const authFailure = (async () => {
      authCalls += 1;
      return new Response('{"message":"Invalid API key"}', { status: 401, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    await expect(kinesisGet({ publicKey: 'pk', privateKey: 'sk', path: '/v1/exchange/holdings' }, { fetchImpl: authFailure, retryDelayMs: 0 })).rejects.toMatchObject({ status: 401 });
    expect(authCalls).toBe(1);

    let exhaustedCalls = 0;
    const alwaysBusy = (async () => {
      exhaustedCalls += 1;
      return new Response('busy', { status: 503 });
    }) as typeof fetch;
    await expect(kinesisGet({ publicKey: 'pk', privateKey: 'sk', path: '/v1/exchange/holdings' }, { fetchImpl: alwaysBusy, retryDelayMs: 0, maxAttempts: 3 })).rejects.toMatchObject({ status: 503 });
    expect(exhaustedCalls).toBe(3);
  });

  it('enables Yield Receipts by default only on loopback binds; non-loopback requires explicit opt-in and disable always wins', () => {
    expect(statementsEnabledForHost({}, '127.0.0.1')).toBe(true);
    expect(statementsEnabledForHost({}, 'localhost')).toBe(true);
    expect(statementsEnabledForHost({}, '::1')).toBe(true);
    expect(statementsEnabledForHost({}, '[::1]')).toBe(true);
    expect(isLoopbackBindHost(' 127.0.0.1 ')).toBe(true);

    expect(statementsEnabledForHost({}, '0.0.0.0')).toBe(false);
    expect(statementsEnabledForHost({}, '10.0.0.5')).toBe(false);
    expect(statementsEnabledForHost({ SIGNAL_ENABLE_STATEMENTS: '1' }, '0.0.0.0')).toBe(true);
    expect(statementsEnabledForHost({ SIGNAL_ENABLE_STATEMENTS: 'true' }, '0.0.0.0')).toBe(false);
    expect(statementsEnabledForHost({ SIGNAL_ENABLE_STATEMENTS: '1' }, '::')).toBe(true);

    expect(statementsEnabledForHost({ SIGNAL_DISABLE_STATEMENTS: '1' }, '127.0.0.1')).toBe(false);
    expect(statementsEnabledForHost({ SIGNAL_DISABLE_STATEMENTS: '1', SIGNAL_ENABLE_STATEMENTS: '1' }, '0.0.0.0')).toBe(false);
  });
});
