/**
 * Orchestration for POST /api/v1/statements/report.
 *
 * Live reports use only read-only Kinesis GET endpoints. Credentials arrive in
 * the request body, are used to sign the two statement calls + one holdings
 * call, and are never written to disk, logged, or returned. "demo": true
 * bypasses the account API and uses the synthetic account in demo.ts.
 */
import type { Metal } from '../../src/domain/accounts';
import { METAL_CONFIG } from '../../src/domain/accounts';
import type { StatementReport } from '../../src/statements/types';
import { SignalInputError } from '../signal/errors';
import { fetchHoldings, fetchPriceHistory, fetchStatement, KinesisApiError, type PriceHistory } from './client';
import { addDays, buildReport, isValidDay } from './compute';
import { buildDemoStatements } from './demo';

export const STATEMENT_MAX_RANGE_DAYS = 400;

export interface StatementServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

function parseDay(value: unknown, name: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new SignalInputError(`${name} must be a UTC date in YYYY-MM-DD format.`);
  const clean = value.trim();
  if (!isValidDay(clean)) throw new SignalInputError(`${name} must be a UTC date in YYYY-MM-DD format.`);
  return clean;
}

function defaultFromDay(today: string): string {
  // First day of the month 12 months before today's month: enough for 12 accrual months plus payout month.
  const date = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() - 12);
  return date.toISOString().slice(0, 10);
}

function rangeDays(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000) + 1;
}

async function pricesForRange(
  fromDay: string,
  fetchImpl: typeof fetch | undefined,
): Promise<Record<Metal, PriceHistory | null>> {
  const lookback = addDays(fromDay, -2);
  const [kau, kag] = await Promise.all([
    fetchPriceHistory('KAU', lookback, { fetchImpl }),
    fetchPriceHistory('KAG', lookback, { fetchImpl }),
  ]);
  return { KAU: kau, KAG: kag };
}

export async function buildStatementReport(request: unknown, options: StatementServiceOptions = {}): Promise<StatementReport> {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    throw new SignalInputError('Request body must be a JSON object.');
  }
  const body = request as Record<string, unknown>;
  const fetchImpl = options.fetchImpl;
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();

  if (body.demo === true) {
    const demo = buildDemoStatements();
    const prices = await pricesForRange(demo.fromDay, fetchImpl);
    return buildReport({
      source: 'demo',
      generatedAt,
      fromDay: demo.fromDay,
      toDay: demo.toDay,
      rawStatements: demo.statements,
      holdingsRaw: demo.holdings,
      prices,
    });
  }

  const today = generatedAt.slice(0, 10);
  const toDay = parseDay(body.toDate, 'toDate') ?? today;
  const fromDay = parseDay(body.fromDate, 'fromDate') ?? defaultFromDay(toDay < today ? toDay : today);
  if (fromDay > toDay) throw new SignalInputError('fromDate must not be later than toDate.');
  if (toDay > today) throw new SignalInputError('toDate must not be in the future.');
  const days = rangeDays(fromDay, toDay);
  if (days > STATEMENT_MAX_RANGE_DAYS) {
    throw new SignalInputError(`Date range is too long (${days} days). The prototype supports up to ${STATEMENT_MAX_RANGE_DAYS} days.`);
  }

  const publicKey = typeof body.publicKey === 'string' ? body.publicKey.trim() : '';
  const privateKey = typeof body.privateKey === 'string' ? body.privateKey.trim() : '';
  if (!publicKey || !privateKey) {
    throw new SignalInputError('publicKey and privateKey are required for a live report — or send { "demo": true } to use synthetic demo data. Create read-only API keys in KMS → Settings → API Keys.');
  }
  if (publicKey.length > 512 || privateKey.length > 512) {
    throw new SignalInputError('The API key fields are unexpectedly long; check that you pasted the publicKey and privateKey only.');
  }

  const credentials = { publicKey, privateKey };
  const callOptions = { fetchImpl, now };
  const fromIso = `${fromDay}T00:00:00.000Z`;
  const toIso = `${toDay}T23:59:59.999Z`;

  let holdingsRaw: unknown;
  let kauRaw: unknown;
  let kagRaw: unknown;
  try {
    // Signed account calls are deliberately sequential. Kinesis rejects replayed
    // or out-of-order nonces; issuing the three GETs in parallel with Date.now()
    // could give them the same millisecond nonce. nextNonce() keeps every nonce
    // unique, and awaiting each call keeps them arriving in increasing order.
    holdingsRaw = await fetchHoldings(credentials, callOptions);
    kauRaw = await fetchStatement(credentials, { fromIso, toIso, currencyCode: 'KAU' }, callOptions);
    kagRaw = await fetchStatement(credentials, { fromIso, toIso, currencyCode: 'KAG' }, callOptions);
  } catch (error) {
    if (error instanceof KinesisApiError) throw new SignalInputError(error.message, 502);
    throw error;
  }

  const prices = await pricesForRange(fromDay, fetchImpl);
  return buildReport({
    source: 'kinesis-api',
    generatedAt,
    fromDay,
    toDay,
    rawStatements: { KAU: kauRaw, KAG: kagRaw },
    holdingsRaw,
    prices,
  });
}

/** Exposed for docs/UI: the chain ids used by the Kinesis API for this environment. */
export const KINESIS_API_URLS = {
  api: 'https://client-api.kinesis.money',
  market: 'https://fastapi.kinesis.money',
  keys: 'https://kms.kinesis.money/settings/api-keys',
  KAU: METAL_CONFIG.KAU.name,
  KAG: METAL_CONFIG.KAG.name,
};
