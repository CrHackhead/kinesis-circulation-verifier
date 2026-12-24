#!/usr/bin/env node
/**
 * Zero-dependency preview server for the community demo.
 *
 * - Serves the static Vite build in ../dist.
 * - Exposes only three read-only official Horizon routes under /api/horizon/{kau|kag}:
 *     GET /coin_in_circulation
 *     GET /coin_in_circulation?from=<ISO-8601>
 *     GET /coin_in_circulation/ledger/<sequence>
 *   This exists solely because the official nodes allow CORS only for
 *   https://explorer.kinesis.money. A Kinesis-hosted build uses direct mode
 *   and does not need this proxy.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const UPSTREAMS = {
  kau: 'https://kau-mainnet.kinesisgroup.io',
  kag: 'https://kag-mainnet.kinesisgroup.io',
};

const MIME = {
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

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

function sendJson(res, status, body, extraHeaders = {}) {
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

async function proxyHorizon(req, res, url) {
  const match = /^\/api\/horizon\/(kau|kag)(\/.*)?$/.exec(url.pathname);
  if (!match) return false;
  const metal = match[1];
  const horizonPath = match[2] || '/';
  const allowed = horizonPath === '/coin_in_circulation' || /^\/coin_in_circulation\/ledger\/\d+$/.test(horizonPath);
  if (!allowed) {
    sendJson(res, 404, { error: 'The demo proxy exposes only read-only coin_in_circulation routes.' });
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'The Horizon demo proxy is read-only.' }, { Allow: 'GET, HEAD' });
    return true;
  }

  // Only the optional `from` parameter is forwarded.
  let query = '';
  if (horizonPath === '/coin_in_circulation' && url.searchParams.has('from')) {
    query = `?from=${encodeURIComponent(url.searchParams.get('from') ?? '')}`;
  }
  const upstreamUrl = `${UPSTREAMS[metal]}${horizonPath}${query}`;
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
    sendJson(res, 502, { error: `Official Horizon could not be reached by the demo proxy: ${message}` });
  }
  return true;
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
    return;
  }
  let pathname;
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
    // Client-side routes fall back to the SPA shell, except missing assets.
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

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendJson(res, 400, { error: 'Malformed request URL.' });
    return;
  }
  void (async () => {
    try {
      if (await proxyHorizon(req, res, url)) return;
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Unknown demo API route. Only the read-only /api/horizon/{kau|kag}/coin_in_circulation endpoints exist.' });
        return;
      }
      await serveStatic(req, res, url);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal preview-server error.' });
      else res.destroy();
    }
  })();
});

server.listen(PORT, HOST, () => {
  console.log(`Kinesis Community Tools demo running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log('Serving ./dist · read-only proxy for official KAU/KAG Horizon circulation endpoints');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
