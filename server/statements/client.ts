/**
 * Minimal read-only client for Kinesis's documented account/market APIs.
 *
 * Signing follows Kinesis's public API example and the community TypeScript
 * SDK: HMAC-SHA256(privateKey, nonce + METHOD + pathWithQuery + body) as
 * uppercase hex, sent as x-api-key / x-nonce / x-signature. Only GET requests
 * are implemented here; this prototype never calls trading or withdrawal
 * routes. Keys are accepted per request and are never persisted or logged.
 */
import { createHmac } from 'node:crypto';
import type { Metal } from '../../src/domain/accounts';

export const KINESIS_API_BASE = 'https://client-api.kinesis.money';
export const KINESIS_MARKET_BASE = 'https://fastapi.kinesis.money';
export const KINESIS_API_KEYS_URL = 'https://kms.kinesis.money/settings/api-keys';

export class KinesisApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'KinesisApiError';
  }
}

export interface SignedInput {
  publicKey: string;
  privateKey: string;
  method: 'GET';
  /** Path to sign. Kinesis GET signatures cover the pathname only — exclude any query string. */
  path: string;
  nonce: string;
  body?: string;
}

export function signKinesisRequest(privateKey: string, input: Omit<SignedInput, 'publicKey' | 'privateKey'>): string {
  const message = `${input.nonce}${input.method.toUpperCase()}${input.path}${input.body ?? ''}`;
  return createHmac('sha256', privateKey).update(message).digest('hex').toUpperCase();
}

let lastNonce = 0;

/**
 * X-Nonce is a millisecond timestamp that Kinesis expects to be fresh and not
 * reused. A plain Date.now() can return the same millisecond for several
 * requests (our holdings + two statement GETs used to fire in parallel), which
 * makes Kinesis reject them. Keep the nonce strictly increasing within this
 * process, even if the clock is pinned (tests) or several requests start in the
 * same tick.
 */
export function nextNonce(nowMs: number = Date.now()): string {
  const candidate = Math.max(Math.round(nowMs), lastNonce + 1);
  lastNonce = candidate;
  return String(candidate);
}

export function buildSignedHeaders(input: SignedInput): Record<string, string> {
  const signature = signKinesisRequest(input.privateKey, input);
  return {
    'x-api-key': input.publicKey,
    'x-nonce': input.nonce,
    'x-signature': signature,
    Accept: 'application/json',
    // Kinesis's official Python/PHP examples send this on every non-DELETE request, including GET.
    'Content-Type': 'application/json',
  };
}

function errorMessageFromBody(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    for (const field of ['message', 'detail', 'error', 'title']) {
      const value = parsed[field];
      if (typeof value === 'string' && value.length > 0) return value.slice(0, 240);
      if (value && typeof value === 'object') {
        const nested = (value as Record<string, unknown>).message;
        if (typeof nested === 'string') return nested.slice(0, 240);
      }
    }
  } catch {
    // Fall through to the plain-text snippet.
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 200);
}

export interface KinesisRequestOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => Date;
  timeoutMs?: number;
  /** Total attempts for transient failures (network error, 429, 5xx). Default 3. 401/403 are never retried. */
  maxAttempts?: number;
  /** Base delay between retries in milliseconds; doubled per attempt and capped at 2 s. Default 300. */
  retryDelayMs?: number;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sign and send one read-only GET request to Kinesis's account API, with bounded retries for transient failures.
 * `input.path` may include a query string for the URL; only the pathname is signed (Kinesis's GET rule).
 */
export async function kinesisGet(
  input: { publicKey: string; privateKey: string; path: string },
  options: KinesisRequestOptions = {},
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = (options.baseUrl ?? KINESIS_API_BASE).replace(/\/$/, '');
  const maxAttempts = Math.max(1, Math.min(5, options.maxAttempts ?? 3));
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 300);
  let lastError: KinesisApiError | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // A fresh nonce/signature per attempt: retries are new signed requests, never replays.
    const nonce = nextNonce((options.now ?? (() => new Date()))().getTime());
    // Kinesis's live GET signature covers the pathname only. Query parameters
    // (the statement date range and currency) are sent on the URL but are NOT
    // part of the signed message; including them gives HTTP 403.
    const queryIndex = input.path.indexOf('?');
    const signedPath = queryIndex >= 0 ? input.path.slice(0, queryIndex) : input.path;
    const headers = buildSignedHeaders({
      publicKey: input.publicKey,
      privateKey: input.privateKey,
      method: 'GET',
      path: signedPath,
      nonce,
    });
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${input.path}`, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? (error.name === 'TimeoutError' ? 'timed out' : error.message) : 'network error';
      lastError = new KinesisApiError(`Could not reach the Kinesis API (${reason}).`, null);
      if (attempt < maxAttempts) {
        await delay(Math.min(2_000, retryDelayMs * attempt));
        continue;
      }
      throw lastError;
    }
    const text = await response.text();
    if (!response.ok) {
      const detail = errorMessageFromBody(text);
      const suffix = response.status === 401 || response.status === 403 ? ' Check that both keys are correct, active and have read permission; revoke a key immediately if you pasted a key with trading or withdrawal rights.' : '';
      const failure = new KinesisApiError(`Kinesis API returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.${suffix}`, response.status);
      if (RETRYABLE_STATUS.has(response.status) && attempt < maxAttempts) {
        lastError = failure;
        const retryAfterHeader = Number(response.headers.get('retry-after') ?? '');
        const waitMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
          ? Math.min(2_000, retryAfterHeader * 1_000)
          : Math.min(2_000, retryDelayMs * attempt);
        await delay(waitMs);
        continue;
      }
      throw failure;
    }
    try {
      return text.length > 0 ? (JSON.parse(text) as unknown) : null;
    } catch {
      throw new KinesisApiError('Kinesis API returned a response that was not JSON.', response.status);
    }
  }
  throw lastError ?? new KinesisApiError('Could not reach the Kinesis API.', null);
}

export function statementPath(fromIso: string, toIso: string, currencyCode: Metal): string {
  const params = new URLSearchParams();
  params.set('fromDate', fromIso);
  params.set('toDate', toIso);
  params.set('currencyCode', currencyCode);
  return `/v1/exchange/reporting/account-balance-statement?${params.toString()}`;
}

export async function fetchHoldings(
  credentials: { publicKey: string; privateKey: string },
  options: KinesisRequestOptions = {},
): Promise<unknown> {
  return kinesisGet({ ...credentials, path: '/v1/exchange/holdings' }, options);
}

export async function fetchStatement(
  credentials: { publicKey: string; privateKey: string },
  range: { fromIso: string; toIso: string; currencyCode: Metal },
  options: KinesisRequestOptions = {},
): Promise<unknown> {
  return kinesisGet({ ...credentials, path: statementPath(range.fromIso, range.toIso, range.currencyCode) }, options);
}

/** Daily candle parser for the public market-data endpoint. */
export function parseOhlcPayload(payload: unknown, symbolId: string): Map<string, string> {
  const prices = new Map<string, string>();
  if (!payload || typeof payload !== 'object') return prices;
  const data = (payload as Record<string, unknown>).ohlcData;
  if (!Array.isArray(data)) return prices;
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (record.symbolId !== undefined && record.symbolId !== symbolId) continue;
    const created = record.createdAt ?? record.time;
    const close = record.close;
    if (created === undefined || close === undefined || close === null) continue;
    const date = new Date(typeof created === 'number' ? created : String(created));
    const numeric = typeof close === 'number' ? close : Number(String(close).replace(/,/g, ''));
    if (Number.isNaN(date.getTime()) || !Number.isFinite(numeric) || numeric <= 0) continue;
    prices.set(date.toISOString().slice(0, 10), numeric.toFixed(7));
  }
  return prices;
}

export interface PriceHistory {
  symbol: string;
  prices: Map<string, string>;
}

/**
 * Fetch daily USD-denominated closes from Kinesis's unauthenticated public
 * market-data host. KAU_C1USD / KAG_C1USD are the continuously quoted pairs;
 * the older *_USD pair is tried as a fallback if the first returns no candles.
 * The API starts at ~fromDate+1 and ignores toDate, so callers pass a small
 * look-back and filter/forward-fill themselves.
 */
export async function fetchPriceHistory(
  metal: Metal,
  lookbackDay: string,
  options: { fetchImpl?: typeof fetch; baseUrl?: string } = {},
): Promise<PriceHistory | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = (options.baseUrl ?? KINESIS_MARKET_BASE).replace(/\/$/, '');
  for (const symbol of [`${metal}_C1USD`, `${metal}_USD`]) {
    const url = new URL('/api/market-data/ohlc', baseUrl);
    url.searchParams.set('symbolId', symbol);
    url.searchParams.set('fromDate', `${lookbackDay}T00:00:00.000Z`);
    url.searchParams.set('toDate', `${lookbackDay}T00:00:00.000Z`);
    url.searchParams.set('timeFrame', '1440');
    url.searchParams.set('includeOlderDataPresentFlag', 'true');
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const prices = parseOhlcPayload(await response.json(), symbol);
      if (prices.size > 0) return { symbol, prices };
    } catch {
      // Try the fallback symbol, then let the caller surface "prices unavailable".
    }
  }
  return null;
}
