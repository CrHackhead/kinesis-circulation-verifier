/**
 * Payment Trace: explain public KAU/KAG activity for a transaction hash or a
 * G-address using the official Kinesis Horizon nodes. Read-only, no account
 * credentials, no wallet connection. Results are cached briefly and protected
 * by a per-IP rate limit at the API layer.
 *
 * "Qualifying" means the operation is counted as a KAU/KAG mint or redemption
 * under the published supply rule (the same classifyOperation used by the
 * verifier and Supply Signals). A native transfer that is not a qualifying
 * supply event is still shown, but is never labelled as a mint/redemption.
 */
import { METAL_CONFIG, METALS, type Metal } from '../src/domain/accounts';
import { classifyOperation, type HorizonOperation, type OperationClassification } from '../src/domain/classify';
import { parseAmountToStroops, stroopsToDecimal } from '../src/domain/money';
import { classifyAddressInput, normalizePublicKey } from '../src/domain/strkey';
import type {
  PaymentTraceAddressResponse,
  PaymentTraceRequestOptions,
  PaymentTraceResponse,
  PaymentTraceTransactionResponse,
  TraceAddressNetwork,
  TraceDirection,
  TraceOperation,
  TraceQualifyingEvent,
  TraceQualification,
  TraceTransaction,
  TraceTransactionNetwork,
} from '../src/payment-trace/types';

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const MAX_TX_OPERATION_PAGES = 3;
const MAX_CACHE_ENTRIES = 500;
const MAX_MEMO_LENGTH = 300;
const USER_AGENT = 'kinesis-payment-trace/0.4 (+https://github.com/CrHackhead/kinesis-circulation-verifier)';

export class PaymentTraceError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: 'invalid_request' | 'rate_limited' | 'upstream_error' | 'not_found',
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'PaymentTraceError';
  }
}

export interface PaymentTraceOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  cacheTtlTxMs?: number;
  cacheTtlAddressMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function integer(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeNativeAmount(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim().replace(/,/g, '');
  if (text.length === 0) return null;
  try {
    return stroopsToDecimal(parseAmountToStroops(text));
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function titleCaseType(type: string): string {
  const labels: Record<string, string> = {
    payment: 'Native payment',
    create_account: 'Create account (native)',
    path_payment_strict_receive: 'Path payment — native leg',
    path_payment_strict_send: 'Path payment — native leg',
    account_merge: 'Account merge (native balance)',
  };
  return labels[type] ?? type.replace(/_/g, ' ');
}

interface NativeMovement {
  sourceAccount: string | null;
  destinationAccount: string | null;
  amount: string | null;
}

/**
 * Return the native KAU/KAG leg of an operation, or null when the operation
 * moves no native metal. On each Kinesis network the native asset is the metal
 * itself (KAU on the KAU network, KAG on the KAG network).
 */
function nativeMovement(operation: HorizonOperation): NativeMovement | null {
  const op = operation as unknown as JsonRecord;
  const type = str(op.type);
  if (!type) return null;
  const isNative = (assetType: unknown): boolean => assetType === 'native';
  if (type === 'payment') {
    if (!isNative(op.asset_type)) return null;
    return { sourceAccount: str(op.source_account), destinationAccount: str(op.to), amount: normalizeNativeAmount(op.amount) };
  }
  if (type === 'create_account') {
    return { sourceAccount: str(op.source_account), destinationAccount: str(op.account), amount: normalizeNativeAmount(op.starting_balance) };
  }
  if (type === 'account_merge') {
    return { sourceAccount: str(op.account) ?? str(op.source_account), destinationAccount: str(op.into), amount: null };
  }
  if (type === 'path_payment_strict_receive') {
    if (isNative(op.asset_type)) {
      return { sourceAccount: str(op.source_account), destinationAccount: str(op.to), amount: normalizeNativeAmount(op.amount) };
    }
    if (isNative(op.source_asset_type)) {
      return { sourceAccount: str(op.source_account), destinationAccount: str(op.to), amount: normalizeNativeAmount(op.source_amount) };
    }
    return null;
  }
  if (type === 'path_payment_strict_send') {
    if (isNative(op.source_asset_type)) {
      return { sourceAccount: str(op.source_account), destinationAccount: str(op.to), amount: normalizeNativeAmount(op.amount) };
    }
    if (isNative(op.asset_type)) {
      return { sourceAccount: str(op.source_account), destinationAccount: str(op.to), amount: normalizeNativeAmount(op.destination_amount) };
    }
    return null;
  }
  return null;
}

function qualificationFor(classification: OperationClassification): TraceQualification {
  if (classification.kind === 'mint') {
    return { qualifying: true, kind: 'mint', label: 'Qualifying mint', reason: null, diagnostic: null };
  }
  if (classification.kind === 'redemption') {
    return { qualifying: true, kind: 'redemption', label: 'Qualifying redemption', reason: null, diagnostic: null };
  }
  if (classification.kind === 'diagnostic') {
    return { qualifying: false, kind: null, label: 'Needs review — not counted', reason: null, diagnostic: classification.message };
  }
  const ignoredReason = classification.kind === 'ignored' ? classification.reason : null;
  const labels: Record<string, string> = {
    failed: 'Failed — not counted',
    'fee-pool-involved': 'Fee Pool involved — excluded',
    'non-native-payment': 'Non-native asset — not counted',
    'other-operation-type': 'Not a supply mint or redemption',
    'not-a-mint-or-redemption': 'Not a qualifying mint or redemption',
  };
  return {
    qualifying: false,
    kind: null,
    label: (ignoredReason !== null ? labels[ignoredReason] : undefined) ?? 'Not a qualifying mint or redemption',
    reason: ignoredReason,
    diagnostic: null,
  };
}

function directionFor(address: string | undefined, movement: NativeMovement): TraceDirection {
  if (!address) return null;
  const source = movement.sourceAccount === address;
  const destination = movement.destinationAccount === address;
  if (source && destination) return 'self';
  if (destination) return 'in';
  if (source) return 'out';
  return null;
}

function toTraceOperation(
  raw: HorizonOperation,
  metal: Metal,
  index: number,
  queriedAddress?: string,
): { operation: TraceOperation; movement: NativeMovement; classification: OperationClassification } | null {
  const movement = nativeMovement(raw);
  if (movement === null) return null;
  const classification = classifyOperation(raw, METAL_CONFIG[metal].accounts);
  const record = raw as unknown as JsonRecord;
  const type = str(record.type) ?? 'unknown';
  const operation: TraceOperation = {
    index,
    id: str(record.id),
    type,
    typeLabel: titleCaseType(type),
    successful: record.transaction_successful !== false,
    timestamp: str(record.created_at),
    ledger: null,
    sourceAccount: movement.sourceAccount,
    destinationAccount: movement.destinationAccount,
    amount: movement.amount,
    direction: directionFor(queriedAddress, movement),
    transactionHash: str(record.transaction_hash),
    qualification: qualificationFor(classification),
  };
  return { operation, movement, classification };
}

function sanitizeMemo(memoTypeRaw: unknown, memoRaw: unknown): Pick<TraceTransaction, 'memoType' | 'memo' | 'memoTruncated'> {
  const memoType = memoTypeRaw === undefined || memoTypeRaw === null ? 'none' : String(memoTypeRaw);
  if (memoType === 'none' || memoRaw === undefined || memoRaw === null) {
    return { memoType, memo: null, memoTruncated: false };
  }
  let text = typeof memoRaw === 'string' ? memoRaw : String(memoRaw);
  // Public ledger data is untrusted: strip control characters, collapse whitespace,
  // and let React render it as text. Never interpret a memo as HTML/instructions.
  text = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length === 0) return { memoType, memo: null, memoTruncated: false };
  const memoTruncated = text.length > MAX_MEMO_LENGTH;
  return { memoType, memo: memoTruncated ? text.slice(0, MAX_MEMO_LENGTH) : text, memoTruncated };
}

function recordsFromHal(body: unknown, what: string): { records: JsonRecord[]; nextHref: string | null } {
  if (!isRecord(body) || !isRecord(body._embedded) || !Array.isArray(body._embedded.records)) {
    throw new Error(`Horizon returned ${what} without an _embedded.records array.`);
  }
  const records = body._embedded.records.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`Horizon returned a non-object record at index ${index} of ${what}.`);
    return entry;
  });
  const links = body._links;
  const next = isRecord(links) && isRecord(links.next) ? str(links.next.href) : null;
  return { records, nextHref: next };
}

async function getHorizonJson(fetchImpl: typeof fetch, url: string): Promise<{ notFound: boolean; body: unknown }> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/hal+json, application/json', 'User-Agent': USER_AGENT },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const reason = error instanceof Error ? (error.name === 'TimeoutError' ? 'timed out' : error.message) : 'network error';
    throw new Error(`Horizon could not be reached (${reason}).`);
  }
  if (response.status === 404) return { notFound: true, body: null };
  if (!response.ok) throw new Error(`Horizon returned HTTP ${response.status}.`);
  try {
    return { notFound: false, body: await response.json() };
  } catch {
    throw new Error('Horizon returned a response that was not valid JSON.');
  }
}

function horizonBase(metal: Metal): string {
  return METAL_CONFIG[metal].horizonUrl.replace(/\/+$/, '');
}

async function traceTransactionOnNetwork(metal: Metal, hash: string, fetchImpl: typeof fetch): Promise<TraceTransactionNetwork> {
  const base = horizonBase(metal);
  const txUrl = `${base}/transactions/${hash}`;
  const failed = (error: string): TraceTransactionNetwork => ({
    metal, status: 'error', error, horizonUrl: txUrl, transaction: null, operations: [], qualifying: [], otherOperations: 0, truncated: false,
  });
  try {
    const transactionResponse = await getHorizonJson(fetchImpl, txUrl);
    if (transactionResponse.notFound) {
      return { metal, status: 'not-found', error: null, horizonUrl: txUrl, transaction: null, operations: [], qualifying: [], otherOperations: 0, truncated: false };
    }
    if (!isRecord(transactionResponse.body)) throw new Error('Horizon returned a transaction that was not an object.');
    const txRecord = transactionResponse.body;
    const transactionHash = str(txRecord.hash) ?? hash;
    const sanitized = sanitizeMemo(txRecord.memo_type, txRecord.memo);
    const transaction: TraceTransaction = {
      hash: transactionHash,
      ledger: integer(txRecord.ledger),
      createdAt: str(txRecord.created_at),
      successful: txRecord.successful !== false && txRecord.transaction_successful !== false,
      sourceAccount: str(txRecord.source_account),
      feeCharged: integer(txRecord.fee_charged) !== null ? String(integer(txRecord.fee_charged)) : str(txRecord.fee_charged),
      operationCount: integer(txRecord.operation_count),
      ...sanitized,
    };

    let nextUrl: string | null = `${base}/transactions/${hash}/operations?limit=200&order=asc&include_failed=true`;
    const origin = new URL(base).origin;
    const rawOperations: JsonRecord[] = [];
    let pages = 0;
    let lastPageCount = 0;
    let truncated = false;
    while (nextUrl && pages < MAX_TX_OPERATION_PAGES) {
      const pageResponse = await getHorizonJson(fetchImpl, nextUrl);
      if (pageResponse.notFound) break;
      const { records, nextHref } = recordsFromHal(pageResponse.body, 'transaction operations');
      rawOperations.push(...records);
      lastPageCount = records.length;
      pages += 1;
      if (nextHref) {
        const resolved = new URL(nextHref, base);
        if (resolved.origin !== origin) throw new Error('Horizon operation pagination attempted to leave the official origin.');
        nextUrl = resolved.toString();
      } else {
        nextUrl = null;
      }
      if (pages >= MAX_TX_OPERATION_PAGES && nextUrl) {
        // Horizon HAL can keep a next link on an empty/exhausted page. Only call the
        // list truncated when the last inspected page was actually full.
        truncated = lastPageCount >= 200;
        break;
      }
    }

    const operations: TraceOperation[] = [];
    const qualifying: TraceQualifyingEvent[] = [];
    let otherOperations = 0;
    rawOperations.forEach((raw, index) => {
      const mapped = toTraceOperation(raw as unknown as HorizonOperation, metal, index);
      if (!mapped) {
        otherOperations += 1;
        return;
      }
      mapped.operation.ledger = transaction.ledger;
      operations.push(mapped.operation);
      if (mapped.classification.kind === 'mint' || mapped.classification.kind === 'redemption') {
        if (mapped.movement.amount && mapped.movement.sourceAccount && mapped.movement.destinationAccount) {
          qualifying.push({
            metal,
            kind: mapped.classification.kind,
            operationType: mapped.classification.operationType,
            amount: mapped.movement.amount,
            sourceAccount: mapped.movement.sourceAccount,
            destinationAccount: mapped.movement.destinationAccount,
            ledger: transaction.ledger,
            timestamp: mapped.operation.timestamp ?? transaction.createdAt ?? '',
            operationIndex: index,
            signalsUrl: `/signals.html?metal=${metal}&kind=${mapped.classification.kind}`,
          });
        }
      }
    });

    return { metal, status: 'found', error: null, horizonUrl: txUrl, transaction, operations, qualifying, otherOperations, truncated };
  } catch (error) {
    return failed(errorText(error));
  }
}

async function traceAddressOnNetwork(
  metal: Metal,
  address: string,
  limit: number,
  cursor: string | null,
  fetchImpl: typeof fetch,
): Promise<TraceAddressNetwork> {
  const base = horizonBase(metal);
  const url = new URL(`${base}/accounts/${encodeURIComponent(address)}/operations`);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('order', 'desc');
  url.searchParams.set('include_failed', 'true');
  if (cursor) url.searchParams.set('cursor', cursor);
  const horizonUrl = `${base}/accounts/${encodeURIComponent(address)}/operations`;
  const failed = (error: string): TraceAddressNetwork => ({
    metal, status: 'error', error, horizonUrl, operations: [], returned: 0, shown: 0, otherOperations: 0, hasMore: false, nextCursor: null,
  });
  try {
    const response = await getHorizonJson(fetchImpl, url.toString());
    if (response.notFound) {
      return { metal, status: 'not-found', error: null, horizonUrl, operations: [], returned: 0, shown: 0, otherOperations: 0, hasMore: false, nextCursor: null };
    }
    const { records } = recordsFromHal(response.body, 'account operations');
    const operations: TraceOperation[] = [];
    records.forEach((raw, index) => {
      const mapped = toTraceOperation(raw as unknown as HorizonOperation, metal, index, address);
      if (mapped) operations.push(mapped.operation);
    });
    const last = records[records.length - 1];
    const nextCursor = records.length >= limit && last ? str(last.paging_token) : null;
    return {
      metal,
      status: 'ok',
      error: null,
      horizonUrl,
      operations,
      returned: records.length,
      shown: operations.length,
      otherOperations: records.length - operations.length,
      hasMore: nextCursor !== null,
      nextCursor,
    };
  } catch (error) {
    return failed(errorText(error));
  }
}

export class PaymentTraceService {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly cacheTtlTxMs: number;
  private readonly cacheTtlAddressMs: number;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly cache = new Map<string, { expiresAt: number; value: PaymentTraceResponse }>();
  private readonly rateWindows = new Map<string, { start: number; count: number }>();

  constructor(options: PaymentTraceOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
    this.cacheTtlTxMs = options.cacheTtlTxMs ?? 60_000;
    this.cacheTtlAddressMs = options.cacheTtlAddressMs ?? 30_000;
    this.rateLimitMax = options.rateLimitMax ?? 30;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 60_000;
  }

  private nowMs(): number {
    return this.now().getTime();
  }

  /** Count one lookup for this caller; throws a 429 PaymentTraceError when the window is exhausted. */
  checkRateLimit(caller: string): void {
    const now = this.nowMs();
    let entry = this.rateWindows.get(caller);
    if (!entry || now - entry.start >= this.rateLimitWindowMs) {
      entry = { start: now, count: 0 };
      this.rateWindows.set(caller, entry);
      if (this.rateWindows.size > 2_000) {
        for (const [key, window] of this.rateWindows) {
          if (now - window.start >= this.rateLimitWindowMs) this.rateWindows.delete(key);
        }
      }
    }
    if (entry.count >= this.rateLimitMax) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.start + this.rateLimitWindowMs - now) / 1000));
      throw new PaymentTraceError('Too many Payment Trace lookups from this client. Please wait a moment before trying again.', 429, 'rate_limited', retryAfterSeconds);
    }
    entry.count += 1;
  }

  private cached(key: string): PaymentTraceResponse | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.nowMs()) {
      this.cache.delete(key);
      return null;
    }
    return { ...entry.value, cached: true };
  }

  private store(key: string, value: PaymentTraceResponse, ttlMs: number): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES && !this.cache.has(key)) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { expiresAt: this.nowMs() + ttlMs, value });
  }

  normalizeTransactionHash(input: string): string {
    const hash = input.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      throw new PaymentTraceError('A transaction hash must be exactly 64 hexadecimal characters — the Stellar/Kinesis transaction hash, not a ledger number or account address.', 400, 'invalid_request');
    }
    return hash;
  }

  normalizeAddress(input: string): string {
    const kind = classifyAddressInput(input);
    if (kind === 'secret-key') {
      // Never echo or transmit a secret-shaped value.
      throw new PaymentTraceError('That looks like a secret key, not a public address. Never share a secret key or paste it into a website; nothing was sent to Horizon. If you have exposed it, revoke it in KMS.', 400, 'invalid_request');
    }
    const normalized = normalizePublicKey(input);
    if (kind !== 'public-key' || !normalized) {
      throw new PaymentTraceError('Not a valid Kinesis/Stellar public address. A public address is 56 characters, starts with G and includes a built-in checksum.', 400, 'invalid_request');
    }
    return normalized;
  }

  async lookupTransaction(hashInput: string): Promise<PaymentTraceTransactionResponse> {
    const hash = this.normalizeTransactionHash(hashInput);
    const key = `tx:${hash}`;
    const hit = this.cached(key);
    if (hit) return hit as PaymentTraceTransactionResponse;
    const now = this.now();
    const networks = await Promise.all(METALS.map((metal) => traceTransactionOnNetwork(metal, hash, this.fetchImpl)));
    const warnings = networks.flatMap((network) => (network.status === 'error' ? [`${network.metal}: ${network.error ?? 'Horizon request failed.'}`] : []));
    const truncatedNetworks = networks.filter((network) => network.truncated).map((network) => network.metal);
    if (truncatedNetworks.length > 0) warnings.push(`Operation list truncated after ${MAX_TX_OPERATION_PAGES} pages of 200 for ${truncatedNetworks.join(', ')}.`);
    if (networks.every((network) => network.status === 'error')) {
      throw new PaymentTraceError(`Neither Kinesis Horizon network could be reached for this transaction: ${warnings.join(' ')}`, 502, 'upstream_error');
    }
    const found = networks.some((network) => network.status === 'found');
    const response: PaymentTraceTransactionResponse = {
      kind: 'transaction',
      hash,
      generatedAt: now.toISOString(),
      cached: false,
      networks,
      warnings,
      notice: found
        ? 'Public on-chain data from the official Kinesis Horizon nodes. “Qualifying” means counted in the published supply rule; it does not confirm that Kinesis credited a customer account. Memos are public — never put a secret or personal data in a memo.'
        : 'No transaction with this hash was found on either the KAU or the KAG Kinesis network. Check that you pasted a transaction hash (64 hex characters), not a ledger, operation or address. A failed or non-existent transaction cannot be explained further.',
    };
    this.store(key, response, this.cacheTtlTxMs);
    return response;
  }

  async lookupAddress(addressInput: string, options: PaymentTraceRequestOptions = {}): Promise<PaymentTraceAddressResponse> {
    const address = this.normalizeAddress(addressInput);
    const limit = options.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new PaymentTraceError(`limit must be an integer between 1 and ${MAX_LIMIT}.`, 400, 'invalid_request');
    }
    const cursor = options.cursor ?? null;
    if (cursor !== null && (typeof cursor !== 'string' || !/^\d{1,30}$/.test(cursor))) {
      throw new PaymentTraceError('cursor must be a paging token returned by a previous Payment Trace response.', 400, 'invalid_request');
    }
    const key = `addr:${address}:${limit}:${cursor ?? ''}`;
    const hit = this.cached(key);
    if (hit) return hit as PaymentTraceAddressResponse;
    const now = this.now();
    const networks = await Promise.all(METALS.map((metal) => traceAddressOnNetwork(metal, address, limit, cursor, this.fetchImpl)));
    const warnings = networks.flatMap((network) => (network.status === 'error' ? [`${network.metal}: ${network.error ?? 'Horizon request failed.'}`] : []));
    if (networks.every((network) => network.status === 'error')) {
      throw new PaymentTraceError(`Neither Kinesis Horizon network could be reached for this address: ${warnings.join(' ')}`, 502, 'upstream_error');
    }
    const response: PaymentTraceAddressResponse = {
      kind: 'address',
      address,
      generatedAt: now.toISOString(),
      cached: false,
      limit,
      networks,
      warnings,
      notice: 'Shows only native KAU/KAG movements in the returned public operations (payments, account creation, account merges and native path-payment legs). Other operation types are counted but not shown. This is not a balance statement, covers only the returned page(s), and does not confirm that Kinesis credited a deposit.',
    };
    this.store(key, response, this.cacheTtlAddressMs);
    return response;
  }
}
