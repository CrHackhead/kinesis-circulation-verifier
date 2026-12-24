/**
 * HTTP contract for Supply Signals. Public read endpoints are CORS-enabled so
 * wallets, dashboards and notebooks can call them from any origin. Webhook
 * administration is a bearer-token API intended for server-side callers.
 */
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { METALS, type Metal } from '../../src/domain/accounts';
import type { DailyResponse, EventKind, EventsPage } from '../../src/signals/types';
import { lookupAddress, toRegistryResponse, type LoadedRegistry } from '../registry';
import { buildBackingResponse } from '../backing';
import { loadBackingWatchView } from '../backing-watch';
import { buildStatementReport } from '../statements/service';
import { PaymentTraceError, PaymentTraceService } from '../payment-trace';
import { SERVICE_NAME, SERVICE_VERSION, type SignalDb } from './db';
import { SignalInputError } from './errors';
import { decodeCursor, getDailyResponse, getSupplyResponse, listDailyDays, queryEvents } from './queries';
import {
  createWebhookFromJson,
  deleteWebhook,
  enqueueTestDelivery,
  getWebhook,
  listDeliveries,
  listWebhooks,
} from './webhooks';

export interface SignalApiConfig {
  db: SignalDb;
  adminToken?: string;
  allowPrivateWebhooks?: boolean;
  now?: () => Date;
  /** Verified community registry of Kinesis core accounts. */
  registry?: LoadedRegistry;
  /** Injectable fetch for statements tests; defaults to global fetch. */
  statementFetch?: typeof fetch;
  /** Set false (SIGNAL_DISABLE_STATEMENTS=1) on public deployments to refuse key-signing requests. */
  enableStatements?: boolean;
  /** State file + thresholds for the optional audit-archive watchdog view. */
  backingWatch?: {
    stateFile: string;
    staleAfterDays?: number;
    coverageFloorPct?: number;
    archiveIntervalMs?: number;
    tickMs?: number;
  };
  /** Injectable Payment Trace service (tests pass fixtures + generous limits). */
  paymentTrace?: PaymentTraceService;
}

const lazyPaymentTrace = new WeakMap<SignalApiConfig, PaymentTraceService>();
function paymentTraceServiceFor(config: SignalApiConfig): PaymentTraceService {
  if (config.paymentTrace) return config.paymentTrace;
  let service = lazyPaymentTrace.get(config);
  if (!service) {
    service = new PaymentTraceService({ now: config.now });
    lazyPaymentTrace.set(config, service);
  }
  return service;
}

const MAX_DAY_RANGE = 3661; // ten years including leap days
const MAX_BODY_BYTES = 16_384;
const PUBLIC_PATHS = new Set([
  '/api/v1',
  '/api/v1/supply',
  '/api/v1/supply/daily',
  '/api/v1/events',
  '/api/v1/addresses',
  '/api/v1/backing',
  '/api/v1/backing/watch',
  '/api/v1/payment-trace',
  '/healthz',
]);

function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) ||
    /^\/api\/v1\/addresses\/[^/]+$/.test(pathname) ||
    /^\/api\/v1\/payment-trace\/(tx|address)\/[^/]+$/.test(pathname)
  );
}

function securityHeaders(): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  };
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  options: { publicRead?: boolean; head?: boolean; headers?: Record<string, string> } = {},
): void {
  const payload = Buffer.from(`${JSON.stringify(body)}\n`, 'utf8');
  const headers: Record<string, string | number> = {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    ...(options.publicRead
      ? {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '600',
        }
      : {}),
    ...(options.headers ?? {}),
  };
  res.writeHead(status, headers);
  res.end(options.head ? undefined : payload);
}

function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  options: { publicRead?: boolean; headers?: Record<string, string> } = {},
): void {
  sendJson(res, status, { error: { code, message } }, options);
}

function sendNoContent(res: ServerResponse, status = 204, headers: Record<string, string> = {}): void {
  res.writeHead(status, { ...securityHeaders(), ...headers });
  res.end();
}

function emptyHeaders(res: ServerResponse, status: number, allow: string, publicRead: boolean, code: string, message: string): void {
  if (res.headersSent) return;
  if (publicRead) res.setHeader('Access-Control-Allow-Origin', '*');
  sendError(res, status, code, message, { publicRead, headers: { Allow: allow } });
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new SignalInputError('Request body is too large (maximum 16 KB).', 413);
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) throw new SignalInputError('Request body must be a JSON object.');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SignalInputError('Request body is not valid JSON.');
  }
}

function optionalMetal(url: URL, required: boolean): Metal | undefined {
  const raw = url.searchParams.get('metal');
  if (raw === null) {
    if (required) throw new SignalInputError('metal is required and must be KAU or KAG.');
    return undefined;
  }
  const metal = raw.trim().toUpperCase();
  if (!(METALS as readonly string[]).includes(metal)) throw new SignalInputError('metal must be KAU or KAG.');
  return metal as Metal;
}

function optionalKind(url: URL): EventKind | undefined {
  const raw = url.searchParams.get('kind');
  if (raw === null) return undefined;
  const kind = raw.trim().toLowerCase();
  if (kind !== 'mint' && kind !== 'redemption') {
    throw new SignalInputError('kind must be mint or redemption.');
  }
  return kind;
}

function limitParam(raw: string | null, fallback: number, max: number): number {
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) throw new SignalInputError(`limit must be an integer from 1 to ${max}.`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new SignalInputError(`limit must be an integer from 1 to ${max}.`);
  }
  return value;
}

export function buildEventsPage(db: SignalDb, url: URL): EventsPage {
  const metal = optionalMetal(url, false);
  const kind = optionalKind(url);
  const orderRaw = url.searchParams.get('order') ?? 'asc';
  if (orderRaw !== 'asc' && orderRaw !== 'desc') throw new SignalInputError('order must be asc or desc.');
  const order = orderRaw;
  const limit = limitParam(url.searchParams.get('limit'), 50, 200);
  const afterRaw = url.searchParams.get('after');
  const beforeRaw = url.searchParams.get('before');
  if (afterRaw !== null && beforeRaw !== null) throw new SignalInputError('Use only one of after or before.');
  if (order === 'asc' && beforeRaw !== null) throw new SignalInputError('before is only valid with order=desc; use after for ascending pages.');
  if (order === 'desc' && afterRaw !== null) throw new SignalInputError('after is only valid with order=asc; use before for descending pages.');
  const boundaryRaw = order === 'asc' ? afterRaw : beforeRaw;
  const cursor = boundaryRaw === null ? null : decodeCursor(boundaryRaw);

  const { events, hasMore } = queryEvents(db, { metal, kind, order, cursor, limit });
  const last = events.at(-1);
  let next: string | null = null;
  const nextCursor = hasMore && last ? last.cursor : null;
  if (nextCursor !== null && last) {
    const params = new URLSearchParams();
    if (metal) params.set('metal', metal);
    if (kind) params.set('kind', kind);
    params.set('order', order);
    params.set('limit', String(limit));
    params.set(order === 'asc' ? 'after' : 'before', last.cursor);
    next = `/api/v1/events?${params.toString()}`;
  }
  return { events, page: { limit, order, nextCursor, next } };
}

function validDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function dayParam(url: URL, name: string): string | null {
  const raw = url.searchParams.get(name);
  if (raw === null) return null;
  if (!validDay(raw)) throw new SignalInputError(`${name} must be a UTC date in YYYY-MM-DD format.`);
  return raw;
}

function daysInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000) + 1;
}

export function buildDailyResponse(db: SignalDb, url: URL): DailyResponse {
  const metal = optionalMetal(url, true);
  if (!metal) throw new SignalInputError('metal is required and must be KAU or KAG.');
  const fromParam = dayParam(url, 'from');
  const toParam = dayParam(url, 'to');
  const { first, last } = listDailyDays(db, metal);
  const today = new Date().toISOString().slice(0, 10);
  const from = fromParam ?? first ?? last ?? today;
  const to = toParam ?? last ?? first ?? today;
  if (from > to) throw new SignalInputError('from must not be later than to.');
  if (daysInclusive(from, to) > MAX_DAY_RANGE) {
    throw new SignalInputError(`Date range is too large; the maximum is ${MAX_DAY_RANGE} days.`);
  }
  return getDailyResponse(db, metal, from, to);
}

function discoveryDocument(now: Date): Record<string, unknown> {
  return {
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    description:
      'Incremental Kinesis KAU/KAG mint and redemption index. Public reads are unauthenticated and CORS-enabled; webhook administration uses a bearer token.',
    generatedAt: now.toISOString(),
    documentation: 'docs/SIGNAL_API.md',
    auth: { public_read: 'none', webhook_admin: 'Authorization: Bearer <SIGNAL_ADMIN_TOKEN>' },
    endpoints: [
      { method: 'GET', path: '/api/v1/supply', description: 'Latest replayed supply totals and index/verification state per metal.' },
      { method: 'GET', path: '/api/v1/events', description: 'Qualifying mint/redemption events, keyset-paginated (after for asc, before for desc).' },
      { method: 'GET', path: '/api/v1/supply/daily', description: 'UTC daily issuance, redemption, net flow and cumulative supply for one metal.' },
      { method: 'GET', path: '/api/v1/webhooks', description: 'List webhook subscriptions (admin).' },
      { method: 'POST', path: '/api/v1/webhooks', description: 'Create a webhook subscription; the signing secret is returned once (admin).' },
      { method: 'GET', path: '/api/v1/webhooks/{id}/deliveries', description: 'Recent deliveries with status, attempts and last error (admin).' },
      { method: 'POST', path: '/api/v1/webhooks/{id}/test', description: 'Queue a signed webhook.test delivery (admin).' },
      { method: 'DELETE', path: '/api/v1/webhooks/{id}', description: 'Delete a subscription and its deliveries (admin).' },
      { method: 'GET', path: '/healthz', description: 'Liveness and per-metal index state.' },
      { method: 'GET', path: '/api/v1/addresses', description: 'Signed community registry of the eight Kinesis core protocol accounts, with public key and metadata.' },
      { method: 'GET', path: '/api/v1/addresses/{address}', description: 'Check a Kinesis G-address against the core-account registry. Absence is reported as not in the registry, not as a safety verdict.' },
      { method: 'GET', path: '/api/v1/backing', description: 'Audited fine-metal weights versus on-chain KAU/KAG circulation at each inventory ledger, with coverage history and evidence quotes.' },
      { method: 'GET', path: '/api/v1/backing/watch', description: 'Audit-archive watchdog: dated archive snapshots, daily coverage observations, staleness/coverage alerts, informational precision notes and configured thresholds.' },
      { method: 'GET', path: '/api/v1/payment-trace/tx/{hash}', description: 'Explain a Stellar transaction hash on the KAU/KAG networks: native KAU/KAG movements, memo, and which operations qualify as supply mints/redemptions. Public data only; cached and rate-limited.' },
      { method: 'GET', path: '/api/v1/payment-trace/address/{address}', description: 'Latest public KAU/KAG native movements for a G-address on both Kinesis networks; not a balance or proof that Kinesis credited a deposit.' },
      { method: 'POST', path: '/api/v1/statements/report', description: 'Local-first read-only yield receipts: monthly yield vs average balance, eligibility self-check, daily value history (live API keys or demo data). Not CORS-enabled; keys are not stored.' },
    ],
  };
}

function adminAllowed(req: IncomingMessage, res: ServerResponse, config: SignalApiConfig): boolean {
  if (!config.adminToken) {
    sendError(res, 503, 'admin_disabled', 'Webhook administration is disabled on this server. Set SIGNAL_ADMIN_TOKEN to enable it.');
    return false;
  }
  const header = req.headers.authorization;
  const provided = typeof header === 'string' && header.startsWith('Bearer ') ? Buffer.from(header.slice(7), 'utf8') : null;
  const expected = Buffer.from(config.adminToken, 'utf8');
  if (!provided || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    sendError(res, 401, 'unauthorized', 'Missing or invalid bearer token.', { headers: { 'WWW-Authenticate': 'Bearer' } });
    return false;
  }
  return true;
}

async function routeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  rawPathname: string,
  config: SignalApiConfig,
  method: string,
): Promise<void> {
  const pathname = rawPathname.length > 1 && rawPathname.endsWith('/') ? rawPathname.slice(0, -1) : rawPathname;
  const publicRead = isPublicPath(pathname);
  const head = method === 'HEAD';
  const now = (): Date => (config.now ? config.now() : new Date());

  if (method === 'OPTIONS') {
    if (publicRead) {
      sendNoContent(res, 204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' });
    } else if (pathname.startsWith('/api/v1/')) {
      sendNoContent(res, 204, { Allow: 'GET, POST, DELETE' });
    } else {
      sendNoContent(res, 404);
    }
    return;
  }

  if (pathname === '/healthz') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    const supply = getSupplyResponse(config.db, now());
    const unhealthy = supply.metals.some((metal) => metal.state === 'degraded' || metal.lastError !== null);
    sendJson(
      res,
      200,
      {
        status: unhealthy ? 'degraded' : 'ok',
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        time: now().toISOString(),
        metals: supply.metals.map((metal) => ({
          metal: metal.metal,
          state: metal.state,
          lastAttemptAt: metal.lastAttemptAt,
          lastError: metal.lastError,
        })),
      },
      { publicRead, head },
    );
    return;
  }

  if (pathname === '/api/v1') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    sendJson(res, 200, discoveryDocument(now()), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/supply') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    sendJson(res, 200, getSupplyResponse(config.db, now()), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/events') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    sendJson(res, 200, buildEventsPage(config.db, url), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/supply/daily') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    sendJson(res, 200, buildDailyResponse(config.db, url), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/addresses') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    if (!config.registry) {
      sendError(res, 503, 'registry_unavailable', 'The signed address registry is not loaded on this server.', { publicRead });
      return;
    }
    sendJson(res, 200, toRegistryResponse(config.registry), { publicRead, head });
    return;
  }

  const addressMatch = /^\/api\/v1\/addresses\/([^/]+)$/.exec(pathname);
  if (addressMatch) {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    if (!config.registry) {
      sendError(res, 503, 'registry_unavailable', 'The signed address registry is not loaded on this server.', { publicRead });
      return;
    }
    let rawAddress: string;
    try {
      rawAddress = decodeURIComponent(addressMatch[1] ?? '');
    } catch {
      throw new SignalInputError('Malformed address in path.');
    }
    sendJson(res, 200, lookupAddress(config.registry, rawAddress), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/backing') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    sendJson(res, 200, buildBackingResponse(config.db, now()), { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/backing/watch') {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    if (!config.backingWatch) {
      sendError(res, 503, 'watch_unavailable', 'The audit-archive watchdog is not configured on this server.', { publicRead });
      return;
    }
    const view = loadBackingWatchView({
      stateFile: config.backingWatch.stateFile,
      db: config.db,
      now: now(),
      staleAfterDays: config.backingWatch.staleAfterDays,
      coverageFloorPct: config.backingWatch.coverageFloorPct,
      archiveIntervalMs: config.backingWatch.archiveIntervalMs,
      tickMs: config.backingWatch.tickMs,
    });
    sendJson(res, 200, view, { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/statements/report') {
    if (config.enableStatements === false) {
      sendError(
        res,
        503,
        'statements_disabled',
        'Yield Receipts is disabled on this server. The key-signing endpoint is intended for local, first-party use; a non-loopback bind requires SIGNAL_ENABLE_STATEMENTS=1, and SIGNAL_DISABLE_STATEMENTS=1 always disables it.',
      );
      return;
    }
    if (method !== 'POST') {
      emptyHeaders(res, 405, 'POST', false, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    const body = await readJsonBody(req);
    const report = await buildStatementReport(body, { fetchImpl: config.statementFetch, now: config.now });
    sendJson(res, 200, report);
    return;
  }

  const traceMatch = /^\/api\/v1\/payment-trace\/(tx|address)\/([^/]+)$/.exec(pathname);
  if (traceMatch) {
    if (method !== 'GET' && method !== 'HEAD') {
      emptyHeaders(res, 405, 'GET, HEAD', publicRead, 'method_not_allowed', 'Method not allowed.');
      return;
    }
    let input: string;
    try {
      input = decodeURIComponent(traceMatch[2] ?? '');
    } catch {
      throw new PaymentTraceError('Malformed value in the Payment Trace path.', 400, 'invalid_request');
    }
    const service = paymentTraceServiceFor(config);
    service.checkRateLimit(req.socket.remoteAddress ?? 'unknown');
    if (traceMatch[1] === 'tx') {
      const result = await service.lookupTransaction(input);
      sendJson(res, 200, result, { publicRead, head });
      return;
    }
    const limitParam = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitParam !== null) {
      if (!/^\d{1,3}$/.test(limitParam)) {
        throw new PaymentTraceError('limit must be an integer between 1 and 50.', 400, 'invalid_request');
      }
      limit = Number(limitParam);
    }
    const cursor = url.searchParams.get('cursor') ?? undefined;
    const result = await service.lookupAddress(input, { limit, cursor });
    sendJson(res, 200, result, { publicRead, head });
    return;
  }

  if (pathname === '/api/v1/webhooks') {
    if (method === 'GET') {
      if (!adminAllowed(req, res, config)) return;
      sendJson(res, 200, { webhooks: listWebhooks(config.db) });
      return;
    }
    if (method === 'POST') {
      if (!adminAllowed(req, res, config)) return;
      const body = await readJsonBody(req);
      const created = await createWebhookFromJson(config.db, body, {
        allowPrivateWebhooks: config.allowPrivateWebhooks === true,
        now: config.now,
      });
      sendJson(res, 201, created, { headers: { Location: `/api/v1/webhooks/${created.webhook.id}` } });
      return;
    }
    emptyHeaders(res, 405, 'GET, POST', false, 'method_not_allowed', 'Method not allowed.');
    return;
  }

  const webhookMatch = /^\/api\/v1\/webhooks\/([^/]+)(?:\/(deliveries|test))?$/.exec(pathname);
  if (webhookMatch) {
    let id: string;
    try {
      id = decodeURIComponent(webhookMatch[1] ?? '');
    } catch {
      throw new SignalInputError('Malformed webhook id.');
    }
    const action = webhookMatch[2];
    if (method === 'DELETE' && !action) {
      if (!adminAllowed(req, res, config)) return;
      if (!deleteWebhook(config.db, id)) throw new SignalInputError('Webhook not found.', 404);
      sendNoContent(res, 204);
      return;
    }
    if (method === 'GET' && action === 'deliveries') {
      if (!adminAllowed(req, res, config)) return;
      if (!getWebhook(config.db, id)) throw new SignalInputError('Webhook not found.', 404);
      sendJson(res, 200, { deliveries: listDeliveries(config.db, id) });
      return;
    }
    if (method === 'POST' && action === 'test') {
      if (!adminAllowed(req, res, config)) return;
      const delivery = enqueueTestDelivery(config.db, id, now());
      if (!delivery) throw new SignalInputError('Webhook not found.', 404);
      sendJson(res, 202, { delivery });
      return;
    }
    const allow = action === 'deliveries' ? 'GET' : action === 'test' ? 'POST' : 'DELETE';
    emptyHeaders(res, 405, allow, false, 'method_not_allowed', 'Method not allowed.');
    return;
  }

  if (pathname.startsWith('/api/v1/')) {
    throw new SignalInputError('Unknown API route. See GET /api/v1 for the endpoint list.', 404);
  }
  // /healthz/... or other non-API paths routed here are not handled.
  sendError(res, 404, 'not_found', 'Not found.', { publicRead });
}

/**
 * Handle Supply Signals routes. Returns false when the URL is not part of this
 * API, so a host server can continue with static files or its own proxy.
 */
export async function handleSignalApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  config: SignalApiConfig,
): Promise<boolean> {
  const rawPathname = url.pathname;
  const isHealth = rawPathname === '/healthz' || rawPathname.startsWith('/healthz/');
  if (!(rawPathname === '/api/v1' || rawPathname.startsWith('/api/v1/') || isHealth)) return false;
  const method = (req.method ?? 'GET').toUpperCase();
  try {
    await routeRequest(req, res, url, rawPathname, config, method);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return true;
    }
    const normalized = rawPathname.length > 1 && rawPathname.endsWith('/') ? rawPathname.slice(0, -1) : rawPathname;
    const publicRead = isPublicPath(normalized);
    if (error instanceof PaymentTraceError) {
      sendError(res, error.status, error.code, error.message, {
        publicRead,
        headers: error.retryAfterSeconds !== undefined ? { 'Retry-After': String(error.retryAfterSeconds) } : undefined,
      });
    } else if (error instanceof SignalInputError) {
      const code =
        error.status === 404
          ? 'not_found'
          : error.status === 413
            ? 'payload_too_large'
            : error.status >= 500
              ? 'upstream_error'
              : 'invalid_request';
      sendError(res, error.status, code, error.message, { publicRead });
    } else {
      console.error('[signal-api] Unhandled error:', error);
      sendError(res, 500, 'internal_error', 'Internal server error.', { publicRead });
    }
  }
  return true;
}
