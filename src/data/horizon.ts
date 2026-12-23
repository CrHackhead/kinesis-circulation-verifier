import { METAL_CONFIG, type Metal } from '../domain/accounts';
import type { HorizonOperation } from '../domain/classify';
import { parseAmountToStroops, parseLedger, MAX_UINT32 } from '../domain/money';

export type HorizonMode = 'direct' | 'proxy';

export interface HorizonSnapshot {
  available: true;
  metal: Metal;
  /** The ledger the caller asked about. */
  requestedLedger: number;
  /** The last qualifying mint/redemption event at or before requestedLedger. */
  lastLedger: number;
  lastLedgerTimestamp: string;
  mintedStroops: bigint;
  redeemedStroops: bigint;
  circulationStroops: bigint;
}

export interface NoHorizonSnapshot {
  available: false;
  metal: Metal;
  requestedLedger: number;
  message: string;
}

export type SnapshotLookup = HorizonSnapshot | NoHorizonSnapshot;

export interface DailyCirculationPoint {
  date: string;
  ledger: number;
  mintedStroops: bigint;
  redeemedStroops: bigint;
  circulationStroops: bigint;
}

export interface CirculationHistory {
  records: DailyCirculationPoint[];
  indexedThroughLedger: number | null;
  indexedThroughClosedAt: string | null;
}

export interface LatestCirculation {
  snapshot: HorizonSnapshot | null;
  indexedThroughLedger: number | null;
  indexedThroughClosedAt: string | null;
}

export interface OperationsPage {
  records: HorizonOperation[];
  next: string | null;
}

export type HorizonErrorKind = 'network' | 'timeout' | 'http' | 'malformed';

export class HorizonRequestError extends Error {
  constructor(
    readonly kind: HorizonErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'HorizonRequestError';
  }
}

interface RequestOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRIES = 2;

function timeoutSignal(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

function combinedSignal(userSignal: AbortSignal | undefined, timeout: AbortSignal): AbortSignal {
  return userSignal ? AbortSignal.any([userSignal, timeout]) : timeout;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelay(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), 10_000);
  }
  return 350 * 2 ** attempt;
}

async function getJson(url: string, options: RequestOptions = {}): Promise<unknown> {
  const { signal, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, maxRetries = DEFAULT_RETRIES } = options;
  let lastError: HorizonRequestError | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const timeout = timeoutSignal(timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/hal+json, application/json' },
        signal: combinedSignal(signal, timeout),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      const isTimeout = error instanceof Error && error.name === 'TimeoutError';
      lastError = new HorizonRequestError(
        isTimeout ? 'timeout' : 'network',
        isTimeout
          ? `Horizon did not answer within ${Math.round(timeoutMs / 1000)} seconds.`
          : 'Could not reach Horizon. Check your network connection and try again.',
      );
      if (attempt < maxRetries) {
        await sleep(retryDelay(attempt, null));
        continue;
      }
      throw lastError;
    }

    if (!response.ok) {
      const status = response.status;
      const retryable = status === 429 || status >= 500;
      const text = await response.text().catch(() => '');
      let detail = text.trim().slice(0, 240);
      try {
        const parsed = JSON.parse(text) as { detail?: unknown; title?: unknown };
        if (typeof parsed.detail === 'string' && parsed.detail.length > 0) detail = parsed.detail;
        else if (typeof parsed.title === 'string') detail = parsed.title;
      } catch {
        // Keep the short plain-text body, if any.
      }
      lastError = new HorizonRequestError(
        'http',
        `Horizon returned HTTP ${status}${detail ? `: ${detail}` : '.'}`,
        status,
      );
      if (retryable && attempt < maxRetries) {
        await sleep(retryDelay(attempt, response.headers.get('retry-after')));
        continue;
      }
      throw lastError;
    }

    try {
      return await response.json();
    } catch {
      throw new HorizonRequestError('malformed', 'Horizon returned a response that was not valid JSON.');
    }
  }
  throw lastError ?? new HorizonRequestError('network', 'Could not reach Horizon.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function malformed(message: string): HorizonRequestError {
  return new HorizonRequestError('malformed', `Unexpected Horizon response: ${message}`);
}

function parsePositiveLedgerNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_UINT32) {
    throw malformed(`${field} is not a valid ledger number.`);
  }
  return value;
}

function optionalIndexedThrough(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UINT32) return value;
  return null;
}

function optionalTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

function parseAmountField(value: unknown, field: string): bigint {
  if (typeof value !== 'string' || value.length === 0) throw malformed(`${field} is not an amount string.`);
  try {
    return parseAmountToStroops(value);
  } catch {
    throw malformed(`${field} contains an invalid fixed-point amount.`);
  }
}

export function parseSnapshotPayload(
  metal: Metal,
  requestedLedger: number,
  payload: unknown,
): SnapshotLookup {
  if (!isRecord(payload)) throw malformed('snapshot is not an object.');
  const rawLedger = payload.last_ledger;
  if (rawLedger === 0) {
    const empty =
      payload.mint === '' &&
      payload.redemption === '' &&
      payload.circulation === '' &&
      payload.last_ledger_timestamp === '';
    if (!empty) throw malformed('last_ledger is zero but the snapshot fields are not empty.');
    return {
      available: false,
      metal,
      requestedLedger,
      message: `No qualifying Kinesis mint or redemption event exists at or before ledger ${requestedLedger}.`,
    };
  }
  const lastLedger = parsePositiveLedgerNumber(rawLedger, 'last_ledger');
  if (lastLedger > requestedLedger) throw malformed('last_ledger is later than the ledger requested.');
  const lastLedgerTimestamp = payload.last_ledger_timestamp;
  if (typeof lastLedgerTimestamp !== 'string' || lastLedgerTimestamp.length === 0) {
    throw malformed('last_ledger_timestamp is missing.');
  }
  const mintedStroops = parseAmountField(payload.mint, 'mint');
  const redeemedStroops = parseAmountField(payload.redemption, 'redemption');
  const circulationStroops = parseAmountField(payload.circulation, 'circulation');
  return {
    available: true,
    metal,
    requestedLedger,
    lastLedger,
    lastLedgerTimestamp,
    mintedStroops,
    redeemedStroops,
    circulationStroops,
  };
}

interface ParsedCirculationList {
  records: DailyCirculationPoint[];
  indexedThroughLedger: number | null;
  indexedThroughClosedAt: string | null;
}

function parseCirculationList(payload: unknown): ParsedCirculationList {
  if (!isRecord(payload) || !Array.isArray(payload.records)) throw malformed('records is not an array.');
  const records = payload.records.map((raw, index): DailyCirculationPoint => {
    if (!isRecord(raw)) throw malformed(`records[${index}] is not an object.`);
    if (typeof raw.date !== 'string' || Number.isNaN(Date.parse(raw.date))) {
      throw malformed(`records[${index}].date is missing or invalid.`);
    }
    return {
      date: raw.date,
      ledger: parsePositiveLedgerNumber(raw.ledger, `records[${index}].ledger`),
      mintedStroops: parseAmountField(raw.mint, `records[${index}].mint`),
      redeemedStroops: parseAmountField(raw.redemption, `records[${index}].redemption`),
      circulationStroops: parseAmountField(raw.circulation, `records[${index}].circulation`),
    };
  });
  records.sort((a, b) => a.ledger - b.ledger);
  return {
    records,
    indexedThroughLedger: optionalIndexedThrough(payload.history_latest_ledger),
    indexedThroughClosedAt: optionalTimestamp(payload.history_latest_ledger_closed_at),
  };
}

export class HorizonClient {
  readonly mode: HorizonMode;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: { mode?: HorizonMode; fetchImpl?: typeof fetch; timeoutMs?: number; maxRetries?: number } = {}) {
    this.mode = options.mode ?? 'direct';
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_RETRIES;
  }

  baseUrl(metal: Metal): string {
    const symbol = metal.toLowerCase();
    return this.mode === 'proxy' ? `/api/horizon/${symbol}` : METAL_CONFIG[metal].horizonUrl;
  }

  private get(url: string, signal?: AbortSignal): Promise<unknown> {
    return getJson(url, {
      signal,
      fetchImpl: this.fetchImpl,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
    });
  }

  async snapshotAtLedger(metal: Metal, ledger: number, signal?: AbortSignal): Promise<SnapshotLookup> {
    const requestedLedger = parseLedger(ledger);
    const payload = await this.get(`${this.baseUrl(metal)}/coin_in_circulation/ledger/${requestedLedger}`, signal);
    return parseSnapshotPayload(metal, requestedLedger, payload);
  }

  async latest(metal: Metal, signal?: AbortSignal): Promise<LatestCirculation> {
    const payload = await this.get(`${this.baseUrl(metal)}/coin_in_circulation`, signal);
    const parsed = parseCirculationList(payload);
    const latestRecord = parsed.records.at(-1);
    if (!latestRecord) {
      return {
        snapshot: null,
        indexedThroughLedger: parsed.indexedThroughLedger,
        indexedThroughClosedAt: parsed.indexedThroughClosedAt,
      };
    }
    const lookup = await this.snapshotAtLedger(metal, latestRecord.ledger, signal);
    if (!lookup.available) {
      throw malformed('latest daily record points to a ledger with no qualifying events.');
    }
    return {
      snapshot: lookup,
      indexedThroughLedger: parsed.indexedThroughLedger,
      indexedThroughClosedAt: parsed.indexedThroughClosedAt,
    };
  }

  async historyFrom(metal: Metal, fromIso = '2019-01-01T00:00:00Z', signal?: AbortSignal): Promise<CirculationHistory> {
    if (Number.isNaN(Date.parse(fromIso))) throw new RangeError(`Invalid ISO date: ${fromIso}`);
    const payload = await this.get(
      `${this.baseUrl(metal)}/coin_in_circulation?from=${encodeURIComponent(fromIso)}`,
      signal,
    );
    return parseCirculationList(payload);
  }
}

/** CLI: fetch one raw operation page from official Horizon. */
export async function fetchOperationsPage(
  horizonUrl: string,
  url: string | null,
  options: RequestOptions = {},
): Promise<OperationsPage> {
  const initial = `${horizonUrl.replace(/\/$/, '')}/operations?limit=200&order=asc&include_failed=false`;
  const payload = await getJson(url ?? initial, options);
  if (!isRecord(payload) || !isRecord(payload._embedded) || !Array.isArray(payload._embedded.records)) {
    throw malformed('operations page has no _embedded.records array.');
  }
  const nextRaw = isRecord(payload._links) && isRecord(payload._links.next) ? payload._links.next.href : null;
  let next: string | null = null;
  if (typeof nextRaw === 'string' && nextRaw.length > 0) {
    const resolved = new URL(nextRaw, horizonUrl);
    if (resolved.origin !== new URL(horizonUrl).origin) {
      throw malformed('operations pagination attempted to leave the official Horizon origin.');
    }
    next = resolved.toString();
  }
  return {
    records: payload._embedded.records as HorizonOperation[],
    next,
  };
}
