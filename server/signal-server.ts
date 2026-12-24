#!/usr/bin/env node
/**
 * Supply Signals server: the Kinesis Community Tools UI + its read-only Horizon
 * proxy + the new Supply Signals API, incremental indexer, and webhook worker.
 *
 *   npm run demo        build the UI and start this server on :4173
 *   npm run signal      start this server against the existing ./dist
 *
 * Environment:
 *   PORT / HOST                      listen address (default 127.0.0.1:4173)
 *   SIGNAL_DATA_DIR                  SQLite + state directory (default ./.signal)
 *   SIGNAL_ADMIN_TOKEN               enables webhook admin endpoints (Bearer)
 *   SIGNAL_POLL_MS                   Horizon poll interval (default 30000)
 *   SIGNAL_DISABLE_INDEXER=1         serve the API without polling Horizon
 *   SIGNAL_ALLOW_PRIVATE_WEBHOOKS=1  allow localhost/LAN webhook receivers
 *   SIGNAL_DISABLE_STATEMENTS=1      disable the local-first Yield Receipts key-signing route (always wins)
 *   SIGNAL_ENABLE_STATEMENTS=1       allow Yield Receipts on a non-loopback bind (otherwise it is disabled there by default)
 *   BACKING_WATCH_DISABLED=1         do not run the coverage/archive watchdog loop in this process
 *   BACKING_WATCH_INTERVAL_MS        archive-list check interval (default 7 days; minimum 60 s). Coverage observations are recorded independently.
 *   BACKING_WATCH_TICK_MS            loop tick that records the daily local coverage observation and checks archive due-ness (default 6 hours; minimum 60 s)
 *   BACKING_WATCH_STALE_DAYS         days after the latest inventory date before a stale alert (default 200)
 *   BACKING_WATCH_COVERAGE_FLOOR     percent floor for today's coverage alerts (default 100)
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE_VERSION, openSignalDb, type SignalDb } from './signal/db';
import { handleSignalApi, type SignalApiConfig } from './signal/api';
import { syncAll } from './signal/indexer';
import { dispatchDueDeliveries, enqueueDeliveries } from './signal/webhooks';
import { loadRegistry, type LoadedRegistry } from './registry';
import { runBackingWatchCheck, watchThresholdsFromEnv } from './backing-watch';
import { isLoopbackBindHost, statementsEnabledForHost } from './statements/policy';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const UPSTREAMS: Record<string, string> = {
  kau: 'https://kau-mainnet.kinesisgroup.io',
  kag: 'https://kag-mainnet.kinesisgroup.io',
};

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.SIGNAL_DATA_DIR || path.join(ROOT, '.signal');
const DATA_FILE = path.join(DATA_DIR, 'signals.db');
const ADMIN_TOKEN = process.env.SIGNAL_ADMIN_TOKEN || undefined;
const POLL_MS = Math.max(1_000, Number(process.env.SIGNAL_POLL_MS || 30_000) || 30_000);
const DISABLE_INDEXER = process.env.SIGNAL_DISABLE_INDEXER === '1';
const ALLOW_PRIVATE_WEBHOOKS = process.env.SIGNAL_ALLOW_PRIVATE_WEBHOOKS === '1';
const STATEMENTS_ENABLED = statementsEnabledForHost(process.env, HOST);
const WATCH = watchThresholdsFromEnv(process.env);
const WATCH_STATE_FILE = path.join(DATA_DIR, 'backing-watch.json');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function securityHeaders(): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  const payload = Buffer.from(`${JSON.stringify(body)}\n`, 'utf8');
  res.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(res.req.method === 'HEAD' ? undefined : payload);
}

async function proxyHorizon(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const match = /^\/api\/horizon\/(kau|kag)(\/.*)?$/.exec(url.pathname);
  if (!match) return false;
  const metal = match[1];
  const upstreamBase = metal ? UPSTREAMS[metal] : undefined;
  if (!upstreamBase) return false;
  const horizonPath = match[2] || '/';
  const allowed = horizonPath === '/coin_in_circulation' || /^\/coin_in_circulation\/ledger\/\d+$/.test(horizonPath);
  if (!allowed) {
    sendJson(res, 404, { error: 'The demo proxy exposes only read-only coin_in_circulation routes.' });
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'The Horizon proxy is read-only.' }, { Allow: 'GET, HEAD' });
    return true;
  }
  let query = '';
  if (horizonPath === '/coin_in_circulation' && url.searchParams.has('from')) {
    query = `?from=${encodeURIComponent(url.searchParams.get('from') ?? '')}`;
  }
  const upstreamUrl = `${upstreamBase}${horizonPath}${query}`;
  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: { Accept: 'application/hal+json, application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      ...securityHeaders(),
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown upstream error';
    sendJson(res, 502, { error: `Official Horizon could not be reached by the proxy: ${message}` });
  }
  return true;
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path.' });
    return;
  }
  if (pathname.includes('\0')) {
    sendJson(res, 400, { error: 'Malformed URL path.' });
    return;
  }
  const requested = pathname === '/' ? '/index.html' : pathname;
  let filePath = path.resolve(DIST, `.${requested}`);
  if (filePath !== DIST && !filePath.startsWith(`${DIST}${path.sep}`)) {
    sendJson(res, 403, { error: 'Forbidden path.' });
    return;
  }
  let info;
  try {
    info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      info = await stat(filePath);
    }
  } catch {
    if (path.extname(pathname) !== '') {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    filePath = path.join(DIST, 'index.html');
    try {
      info = await stat(filePath);
    } catch {
      sendJson(res, 503, { error: 'The static build is missing. Run `npm run build:demo` first.' });
      return;
    }
  }

  const extension = path.extname(filePath).toLowerCase();
  const cacheControl = filePath.includes(`${path.sep}assets${path.sep}`)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  res.writeHead(200, {
    ...securityHeaders(),
    'Content-Type': MIME[extension] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath)
    .on('error', () => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Could not read the static file.' });
      else res.destroy();
    })
    .pipe(res);
}

function log(message: string): void {
  console.log(message);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const db: SignalDb = openSignalDb(DATA_FILE);

let registry: LoadedRegistry | undefined;
try {
  registry = loadRegistry(
    path.join(ROOT, 'registry', 'kinesis-addresses.signed.json'),
    path.join(ROOT, 'registry', 'registry-public-key.pem'),
  );
} catch (error) {
  console.error(`[registry] Address registry is unavailable: ${error instanceof Error ? error.message : String(error)}`);
}

const apiConfig: SignalApiConfig = {
  db,
  adminToken: ADMIN_TOKEN,
  allowPrivateWebhooks: ALLOW_PRIVATE_WEBHOOKS,
  now: () => new Date(),
  registry,
  enableStatements: STATEMENTS_ENABLED,
  backingWatch: {
    stateFile: WATCH_STATE_FILE,
    staleAfterDays: WATCH.staleAfterDays,
    coverageFloorPct: WATCH.coverageFloorPct,
    archiveIntervalMs: WATCH.archiveIntervalMs,
    tickMs: WATCH.tickMs,
  },
};

const server = http.createServer((req, res) => {
  let url: URL;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendJson(res, 400, { error: 'Malformed request URL.' });
    return;
  }
  void (async () => {
    try {
      if (await handleSignalApi(req, res, url, apiConfig)) return;
      if (await proxyHorizon(req, res, url)) return;
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, {
          error: 'Unknown API route. Supply Signals lives under /api/v1; the read-only Horizon proxy under /api/horizon/{kau|kag}.',
        });
        return;
      }
      await serveStatic(req, res, url);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error.' });
      else res.destroy();
    }
  })();
});

const stop = new AbortController();

async function indexLoop(): Promise<void> {
  while (!stop.signal.aborted) {
    const started = Date.now();
    try {
      await syncAll({ db, log });
    } catch (error) {
      console.error('[indexer] unexpected loop error:', error);
    }
    await sleep(Math.max(0, POLL_MS - (Date.now() - started)), stop.signal);
  }
  log('[indexer] stopped');
}

async function deliveryLoop(): Promise<void> {
  while (!stop.signal.aborted) {
    try {
      enqueueDeliveries(db, new Date());
      const result = await dispatchDueDeliveries(db, { log });
      if (result.attempted > 0) {
        log(
          `[webhooks] attempted ${result.attempted} · delivered ${result.delivered} · retrying ${result.retried} · failed ${result.failed}`,
        );
      }
    } catch (error) {
      console.error('[webhooks] unexpected loop error:', error);
    }
    await sleep(1_000, stop.signal);
  }
  log('[webhooks] stopped');
}

async function backingWatchLoop(): Promise<void> {
  // Let the server start listening first. Each tick records today's coverage point from the
  // local index (no external request); the official archive is fetched only when due.
  await sleep(1_500, stop.signal);
  while (!stop.signal.aborted) {
    try {
      const result = await runBackingWatchCheck({
        stateFile: WATCH_STATE_FILE,
        db,
        now: () => new Date(),
        archiveIntervalMs: WATCH.archiveIntervalMs,
      });
      if (!result.ok) {
        console.error(`[backing-watch] archive check failed: ${result.error ?? 'unknown error'}`);
      } else if (result.archiveChecked) {
        if (result.archiveChanged) {
          const latest = result.state.archive?.latest;
          log(`[backing-watch] archive snapshot recorded (${result.state.snapshots.length} total); newest link: ${latest?.label ?? 'none'}`);
        } else {
          log('[backing-watch] archive unchanged; no new snapshot');
        }
      }
    } catch (error) {
      console.error('[backing-watch] unexpected loop error:', error);
    }
    await sleep(WATCH.tickMs, stop.signal);
  }
  log('[backing-watch] stopped');
}

const loops: Array<Promise<void>> = [];
let loopsStarted = false;
function startBackgroundLoops(): void {
  if (loopsStarted) return;
  loopsStarted = true;
  loops.push(deliveryLoop());
  if (!DISABLE_INDEXER) loops.unshift(indexLoop());
  else log('[indexer] disabled by SIGNAL_DISABLE_INDEXER=1');
  if (!WATCH.disabled) loops.push(backingWatchLoop());
  else log('[backing-watch] disabled by BACKING_WATCH_DISABLED=1');
}

const STATEMENTS_LOG = STATEMENTS_ENABLED
  ? `enabled (local-first key signing${isLoopbackBindHost(HOST) ? '' : ' on non-loopback bind'})`
  : isLoopbackBindHost(HOST)
    ? 'disabled by SIGNAL_DISABLE_STATEMENTS=1'
    : 'disabled on this non-loopback bind (set SIGNAL_ENABLE_STATEMENTS=1 to enable)';

server.on('error', (error) => {
  console.error(`Could not start the Supply Signals server on ${HOST}:${PORT}: ${error.message}`);
  // No background loops are started until the listen callback succeeds, so exiting here cannot strand timers.
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`Kinesis Community Tools + Supply Signals at http://${shownHost}:${PORT}`);
  console.log(`  UI:         http://${shownHost}:${PORT}/         · signals view: /signals.html`);
  console.log(`  API:        http://${shownHost}:${PORT}/api/v1   · discovery + endpoint list`);
  console.log(`  Health:     http://${shownHost}:${PORT}/healthz`);
  console.log(`  Data file:  ${DATA_FILE}`);
  console.log(`  Tools:      /tools.html · /address-check.html · /statements.html · /backing.html`);
  console.log(`  Version ${SERVICE_VERSION} · poll ${POLL_MS} ms · webhook admin ${ADMIN_TOKEN ? 'enabled (bearer token)' : 'disabled (set SIGNAL_ADMIN_TOKEN)'}`);
  console.log(`  Registry:   ${registry ? `verified (${registry.keyId}, ${registry.payload.entries.length} entries)` : 'NOT loaded'} · Yield Receipts ${STATEMENTS_LOG}`);
  console.log(
    `  Watchdog:   ${WATCH.disabled ? 'disabled' : `archive check every ${Math.round(WATCH.archiveIntervalMs / 3_600_000)} h · loop tick ${Math.round(WATCH.tickMs / 60_000)} min (daily coverage from local index, no archive fetch unless due) · stale after ${WATCH.staleAfterDays} d · coverage floor ${WATCH.coverageFloorPct}%`}`,
  );
  if (ALLOW_PRIVATE_WEBHOOKS) console.log('  Private/local webhook destinations are ALLOWED (prototype setting).');
  startBackgroundLoops();
});

let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`\n${signal} received, shutting down…`);
    stop.abort();
    try {
      server.close();
      // Keep the shutdown bounded if a client leaves a connection open.
      server.closeAllConnections?.();
    } catch {
      // Server may not have started listening yet.
    }
    const waits = Promise.allSettled(loops);
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, 4_000).unref());
    void Promise.race([waits, deadline]).then(() => {
      try {
        db.close();
      } catch {
        // Already closed.
      }
      process.exit(0);
    });
  });
}
