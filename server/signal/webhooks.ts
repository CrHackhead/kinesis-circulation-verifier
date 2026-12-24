/**
 * Webhook subscriptions and signed, retried deliveries.
 *
 * Delivery is at-least-once: a delivery is retried with backoff until the
 * subscriber answers 2xx or the attempt budget is exhausted. Receivers should
 * deduplicate on X-Kinesis-Signal-Delivery (retries reuse the same id).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { METALS, type Metal } from '../../src/domain/accounts';
import { parseAmountToStroops, stroopsToDecimal } from '../../src/domain/money';
import type {
  CreateWebhookResponse,
  DeliveryView,
  EventKind,
  WebhookView,
} from '../../src/signals/types';
import type { SignalDb } from './db';
import { SignalInputError } from './errors';
import { EVENT_COLUMNS, rowToEvent } from './queries';

export const USER_AGENT = 'kinesis-supply-signals/0.1';
export const DEFAULT_MAX_ATTEMPTS = 7;
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [
  5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000,
];

interface WebhookRow {
  id: string;
  url: string;
  secret: string;
  description: string | null;
  metals: string;
  kinds: string;
  min_amount_stroops: string;
  created_at: string;
  last_enqueued_seq: number;
}

function parseJsonArray<T>(text: string): T[] {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function rowToWebhookView(row: WebhookRow): WebhookView {
  return {
    id: row.id,
    url: row.url,
    description: row.description,
    metals: parseJsonArray<Metal>(row.metals),
    kinds: parseJsonArray<EventKind>(row.kinds),
    minAmount: stroopsToDecimal(BigInt(row.min_amount_stroops)),
    createdAt: row.created_at,
    lastEnqueuedSeq: Number(row.last_enqueued_seq),
  };
}

function webhookRow(db: SignalDb, id: string): WebhookRow | null {
  const row = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as WebhookRow | undefined;
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Destination safety
// ---------------------------------------------------------------------------

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a = 0, b = 0, c = 0] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || /^ff/.test(lower);
  }
  return true;
}

/**
 * Reject non-http(s), credential-bearing, local and private destinations.
 * Local receivers are allowed only when the operator opts in (SIGNAL_ALLOW_PRIVATE_WEBHOOKS=1).
 */
export async function assertWebhookUrl(rawUrl: string, allowPrivate: boolean): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SignalInputError('url must be an absolute http(s) URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SignalInputError('url must use http or https.');
  }
  if (url.username || url.password) throw new SignalInputError('url must not contain credentials.');
  if (url.toString().length > 2048) throw new SignalInputError('url is too long (maximum 2048 characters).');
  if (allowPrivate) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const privateError = new SignalInputError(
    'url must be a public destination. Set SIGNAL_ALLOW_PRIVATE_WEBHOOKS=1 to allow local or private receivers.',
  );
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw privateError;
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw privateError;
    return url;
  }
  let addresses;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new SignalInputError(`url host could not be resolved: ${host}.`);
  }
  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) throw privateError;
  return url;
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

function parseStringList(
  value: unknown,
  field: string,
  allowed: readonly string[],
  cast: (text: string) => string,
): string[] {
  if (value === undefined) return [...allowed];
  if (!Array.isArray(value) || value.length === 0) {
    throw new SignalInputError(`${field} must be a non-empty array of: ${allowed.join(', ')}.`);
  }
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new SignalInputError(`${field} entries must be strings.`);
    const normalized = cast(entry.trim());
    if (!allowed.includes(normalized)) {
      throw new SignalInputError(`${field} entries must be one of: ${allowed.join(', ')}.`);
    }
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
}

export interface CreateWebhookOptions {
  allowPrivateWebhooks: boolean;
  now?: () => Date;
}

/** Validate an untrusted JSON body and create a subscription. Returns the signing secret exactly once. */
export async function createWebhookFromJson(
  db: SignalDb,
  raw: unknown,
  options: CreateWebhookOptions,
): Promise<CreateWebhookResponse> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SignalInputError('Request body must be a JSON object.');
  }
  const body = raw as Record<string, unknown>;
  const known = new Set(['url', 'secret', 'description', 'metals', 'kinds', 'minAmount']);
  for (const key of Object.keys(body)) {
    if (!known.has(key)) throw new SignalInputError(`Unknown field: ${key}.`);
  }
  if (typeof body.url !== 'string' || body.url.trim().length === 0) {
    throw new SignalInputError('url is required and must be a string.');
  }

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') throw new SignalInputError('description must be a string.');
    description = body.description.trim().slice(0, 200) || null;
  }

  const metals = parseStringList(body.metals, 'metals', METALS, (text) => text.toUpperCase()) as Metal[];
  const kinds = parseStringList(body.kinds, 'kinds', ['mint', 'redemption'], (text) => text.toLowerCase()) as EventKind[];

  let minAmountStroops = 0n;
  if (body.minAmount !== undefined) {
    if (typeof body.minAmount !== 'string') {
      throw new SignalInputError('minAmount must be a non-negative decimal string with at most 7 decimal places.');
    }
    try {
      minAmountStroops = parseAmountToStroops(body.minAmount);
    } catch {
      throw new SignalInputError('minAmount must be a non-negative decimal string with at most 7 decimal places.');
    }
  }

  let secret: string;
  if (body.secret !== undefined) {
    if (typeof body.secret !== 'string' || body.secret.length < 16 || body.secret.length > 128) {
      throw new SignalInputError('secret must be a string between 16 and 128 characters; omit it to have one generated.');
    }
    secret = body.secret;
  } else {
    secret = `whsec_${randomBytes(24).toString('base64url')}`;
  }

  // Destination resolution (DNS) runs last, after all cheap field checks.
  const url = await assertWebhookUrl(body.url.trim(), options.allowPrivateWebhooks);

  const id = `wh_${randomBytes(9).toString('base64url')}`;
  const nowIso = (options.now ? options.now() : new Date()).toISOString();
  const maxSeqRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events').get() as {
    max_seq?: number;
  } | undefined;
  const maxSeq = Number(maxSeqRow?.max_seq ?? 0);

  db.prepare(`
    INSERT INTO webhooks (id, url, secret, description, metals, kinds, min_amount_stroops, created_at, last_enqueued_seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    url.toString(),
    secret,
    description,
    JSON.stringify(metals),
    JSON.stringify(kinds),
    minAmountStroops.toString(),
    nowIso,
    maxSeq,
  );

  const row = webhookRow(db, id);
  if (!row) throw new Error('Webhook was not persisted.');
  return { webhook: rowToWebhookView(row), secret };
}

export function listWebhooks(db: SignalDb): WebhookView[] {
  const rows = db.prepare('SELECT * FROM webhooks ORDER BY created_at ASC, id ASC').all() as unknown as WebhookRow[];
  return rows.map(rowToWebhookView);
}

export function deleteWebhook(db: SignalDb, id: string): boolean {
  const result = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

// ---------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------

function rowToDeliveryView(row: Record<string, unknown>): DeliveryView {
  let payload: unknown = null;
  try {
    payload = JSON.parse(String(row.payload));
  } catch {
    payload = String(row.payload);
  }
  return {
    id: String(row.id),
    webhookId: String(row.webhook_id),
    type: String(row.type) as DeliveryView['type'],
    eventSeq: row.event_seq === null || row.event_seq === undefined ? null : Number(row.event_seq),
    status: String(row.status) as DeliveryView['status'],
    attempts: Number(row.attempts),
    createdAt: String(row.created_at),
    nextAttemptAt: new Date(Number(row.next_attempt_at)).toISOString(),
    lastAttemptAt: row.last_attempt_at === null || row.last_attempt_at === undefined ? null : String(row.last_attempt_at),
    deliveredAt: row.delivered_at === null || row.delivered_at === undefined ? null : String(row.delivered_at),
    lastStatusCode:
      row.last_status_code === null || row.last_status_code === undefined ? null : Number(row.last_status_code),
    lastError: row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
    payload,
  };
}

/**
 * Turn events newer than each subscription's cursor into pending deliveries.
 * Runs in one transaction per subscription, so a crash never skips or repeats
 * an enqueue: the cursor only moves together with its deliveries.
 */
export function enqueueDeliveries(db: SignalDb, now: Date = new Date()): number {
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const rows = db.prepare('SELECT * FROM webhooks ORDER BY created_at ASC, id ASC').all() as unknown as WebhookRow[];
  const maxSeqRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events').get() as {
    max_seq?: number;
  } | undefined;
  const maxSeq = Number(maxSeqRow?.max_seq ?? 0);
  let enqueued = 0;

  for (const webhook of rows) {
    if (Number(webhook.last_enqueued_seq) >= maxSeq) continue;
    const metals = parseJsonArray<Metal>(webhook.metals);
    const kinds = parseJsonArray<EventKind>(webhook.kinds);
    if (metals.length === 0 || kinds.length === 0) continue;
    const minStroops = BigInt(webhook.min_amount_stroops);
    const metalPlaceholders = metals.map(() => '?').join(', ');
    const kindPlaceholders = kinds.map(() => '?').join(', ');

    db.exec('BEGIN IMMEDIATE');
    try {
      const events = db
        .prepare(`
          SELECT ${EVENT_COLUMNS} FROM events
          WHERE seq > ? AND seq <= ? AND metal IN (${metalPlaceholders}) AND kind IN (${kindPlaceholders})
          ORDER BY seq ASC
        `)
        .all(Number(webhook.last_enqueued_seq), maxSeq, ...metals, ...kinds) as Array<Record<string, unknown>>;
      const insert = db.prepare(`
        INSERT OR IGNORE INTO deliveries
          (id, webhook_id, event_seq, type, payload, status, attempts, next_attempt_at, created_at)
        VALUES (?, ?, ?, 'supply.event', ?, 'pending', 0, ?, ?)
      `);
      for (const row of events) {
        if (BigInt(String(row.amount_stroops)) < minStroops) continue;
        const event = rowToEvent(row);
        const deliveryId = `dlv_${randomBytes(9).toString('base64url')}`;
        const payload = JSON.stringify({
          type: 'supply.event',
          id: deliveryId,
          createdAt: nowIso,
          subscriptionId: webhook.id,
          event,
        });
        const result = insert.run(deliveryId, webhook.id, Number(row.seq), payload, nowMs, nowIso);
        if (Number(result.changes) > 0) enqueued += 1;
      }
      db.prepare('UPDATE webhooks SET last_enqueued_seq = ? WHERE id = ?').run(maxSeq, webhook.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return enqueued;
}

/** Queue a synthetic `webhook.test` delivery so a subscriber can verify reachability and signatures. */
export function enqueueTestDelivery(db: SignalDb, webhookId: string, now: Date = new Date()): DeliveryView | null {
  const webhook = webhookRow(db, webhookId);
  if (!webhook) return null;
  const nowIso = now.toISOString();
  const id = `dlv_${randomBytes(9).toString('base64url')}`;
  const payload = JSON.stringify({
    type: 'webhook.test',
    id,
    createdAt: nowIso,
    subscriptionId: webhook.id,
    message: 'Test delivery from Kinesis Supply Signals. Verify the signature and respond with 2xx.',
  });
  db.prepare(`
    INSERT INTO deliveries (id, webhook_id, event_seq, type, payload, status, attempts, next_attempt_at, created_at)
    VALUES (?, ?, NULL, 'webhook.test', ?, 'pending', 0, ?, ?)
  `).run(id, webhook.id, payload, now.getTime(), nowIso);
  const row = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToDeliveryView(row) : null;
}

export function listDeliveries(db: SignalDb, webhookId: string, limit = 50): DeliveryView[] {
  const rows = db
    .prepare('SELECT * FROM deliveries WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
    .all(webhookId, limit) as Array<Record<string, unknown>>;
  return rows.map(rowToDeliveryView);
}

export function getWebhook(db: SignalDb, id: string): WebhookView | null {
  const row = webhookRow(db, id);
  return row ? rowToWebhookView(row) : null;
}

// ---------------------------------------------------------------------------
// Signing and delivery
// ---------------------------------------------------------------------------

/** `sha256=<hex hmac-sha256(secret, "<unix-seconds>.<raw body>")>` */
export function signWebhookPayload(secret: string, timestampSeconds: number, rawBody: string): string {
  const digest = createHmac('sha256', secret).update(`${timestampSeconds}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

export interface DispatchOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  maxAttempts?: number;
  retryDelaysMs?: readonly number[];
  timeoutMs?: number;
  concurrency?: number;
  /** Injectable sleep for tests; unused by default. */
  log?: (message: string) => void;
}

export interface DispatchResult {
  attempted: number;
  delivered: number;
  retried: number;
  failed: number;
}

interface DueDeliveryRow {
  id: string;
  payload: string;
  attempts: number;
  next_attempt_at: number;
  type: string;
  url: string;
  secret: string;
}

/**
 * Attempt every due pending delivery once. Failures are rescheduled with
 * exponential backoff; once the attempt budget is spent the row is marked
 * `failed` (dead-lettered) and is visible in the deliveries endpoint.
 */
export async function dispatchDueDeliveries(
  db: SignalDb,
  options: DispatchOptions = {},
): Promise<DispatchResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const concurrency = Math.max(1, options.concurrency ?? 4);

  const due = db
    .prepare(`
      SELECT d.id, d.payload, d.attempts, d.next_attempt_at, d.type, w.url, w.secret
      FROM deliveries d JOIN webhooks w ON w.id = d.webhook_id
      WHERE d.status = 'pending' AND d.next_attempt_at <= ?
      ORDER BY d.next_attempt_at ASC, d.rowid ASC
      LIMIT 50
    `)
    .all(now().getTime()) as unknown as DueDeliveryRow[];

  const result: DispatchResult = { attempted: 0, delivered: 0, retried: 0, failed: 0 };
  const update = db.prepare(`
    UPDATE deliveries
    SET status = ?, attempts = ?, next_attempt_at = ?, last_attempt_at = ?, delivered_at = ?,
        last_status_code = ?, last_error = ?
    WHERE id = ?
  `);

  const attemptOne = async (delivery: DueDeliveryRow): Promise<void> => {
    const startedAt = now();
    const timestamp = Math.floor(startedAt.getTime() / 1000);
    const rawBody = String(delivery.payload);
    const signature = signWebhookPayload(String(delivery.secret), timestamp, rawBody);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      'X-Kinesis-Signal-Event': String(delivery.type),
      'X-Kinesis-Signal-Delivery': delivery.id,
      'X-Kinesis-Signal-Timestamp': String(timestamp),
      'X-Kinesis-Signal-Signature': signature,
    };
    let statusCode: number | null = null;
    let error: string | null = null;
    let ok = false;
    try {
      const response = await fetchImpl(String(delivery.url), {
        method: 'POST',
        headers,
        body: rawBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      statusCode = response.status;
      try {
        await response.body?.cancel();
      } catch {
        // Body already closed or empty; nothing else to release.
      }
      ok = response.status >= 200 && response.status < 300;
      if (!ok) error = `Endpoint returned HTTP ${response.status}.`;
    } catch (caught) {
      error =
        caught instanceof Error
          ? caught.name === 'TimeoutError'
            ? `Endpoint did not respond within ${timeoutMs} ms.`
            : caught.message
          : String(caught);
    }

    const attempts = Number(delivery.attempts) + 1;
    result.attempted += 1;
    if (ok) {
      update.run('delivered', attempts, Number(delivery.next_attempt_at), startedAt.toISOString(), startedAt.toISOString(), statusCode, null, delivery.id);
      result.delivered += 1;
      return;
    }
    const lastError = (error ?? 'Delivery failed.').slice(0, 500);
    if (attempts >= maxAttempts) {
      update.run('failed', attempts, Number(delivery.next_attempt_at), startedAt.toISOString(), null, statusCode, lastError, delivery.id);
      result.failed += 1;
      options.log?.(`[webhook] delivery ${delivery.id} failed permanently after ${attempts} attempt(s): ${lastError}`);
      return;
    }
    const delay = delays[Math.min(attempts - 1, Math.max(0, delays.length - 1))] ?? 60_000;
    update.run('pending', attempts, startedAt.getTime() + delay, startedAt.toISOString(), null, statusCode, lastError, delivery.id);
    result.retried += 1;
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < due.length) {
      const delivery = due[next];
      next += 1;
      if (delivery) await attemptOne(delivery);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(due.length, 1)) }, () => worker()));
  return result;
}
