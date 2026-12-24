#!/usr/bin/env node
/**
 * Build the backend-free static trust copies of Address Check + Backing Verify
 * into dist-static/.
 *
 *   npm run build:static
 *
 * Output: index.html/tools.html, address-check.html, backing.html, assets/,
 * audit/ page images, embed.js, embed-demo.html, and data/:
 *   - address-check.json  signed registry wrapper (public key + signed document);
 *                         verified in the browser with WebCrypto Ed25519.
 *   - backing.json        dated buildBackingResponse() snapshot from the local
 *                         on-chain index (.signal/signals.db by default). The
 *                         static page labels it as a snapshot; it does not
 *                         re-run the replay in the browser.
 *
 * The backing snapshot needs the local index. Seed or sync Supply Signals first
 * (npm run signal:seed / signal:sync) or point SIGNAL_DATA_DIR at an existing
 * data directory. This script refuses to build a backing snapshot without it.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBackingResponse, verifyBackingEvidence } from '../server/backing';
import { loadRegistry, toRegistryResponse } from '../server/registry';
import { openSignalDb } from '../server/signal/db';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist-static');
const DATA_DIR = process.env.SIGNAL_DATA_DIR || path.join(ROOT, '.signal');
const DB_FILE = path.join(DATA_DIR, 'signals.db');

function fail(message: string): never {
  console.error(`[build:static] ${message}`);
  process.exit(1);
}

console.log('[build:static] building Address Check + Backing Verify (mode static)');
const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(viteBin)) fail(`Vite was not found at ${viteBin}. Run npm ci first.`);
const vite = spawnSync(process.execPath, [viteBin, 'build', '--mode', 'static'], { cwd: ROOT, stdio: 'inherit' });
if (vite.status !== 0) fail(`Vite build failed with exit code ${vite.status ?? 'unknown'}.`);
if (!existsSync(OUT)) fail('Vite reported success but dist-static/ is missing.');

// 1) Registry snapshot: the same wrapper the live API serves, verified in-browser.
const registry = loadRegistry(
  path.join(ROOT, 'registry', 'kinesis-addresses.signed.json'),
  path.join(ROOT, 'registry', 'registry-public-key.pem'),
);
const registryResponse = toRegistryResponse(registry);
const dataDir = path.join(OUT, 'data');
mkdirSync(dataDir, { recursive: true });
writeFileSync(path.join(dataDir, 'address-check.json'), `${JSON.stringify(registryResponse, null, 2)}\n`, 'utf8');

// 2) Backing snapshot from this project's index.
const evidence = verifyBackingEvidence(path.join(ROOT, 'public'));
if (!evidence.ok) {
  for (const issue of evidence.issues) console.error(`  evidence issue: ${issue}`);
  fail('Vendored audit evidence failed its SHA-256 check; refusing to publish a backing snapshot.');
}
if (!existsSync(DB_FILE)) {
  fail(
    `No local index at ${DB_FILE}. Seed or sync Supply Signals first (npm run signal:seed) or set SIGNAL_DATA_DIR, then re-run npm run build:static. The static Backing Verify copy needs the on-chain replay snapshot.`,
  );
}
const db = openSignalDb(DB_FILE);
let backing;
try {
  backing = buildBackingResponse(db, new Date());
} finally {
  try {
    db.close();
  } catch {
    // Already closed.
  }
}
writeFileSync(path.join(dataDir, 'backing.json'), `${JSON.stringify(backing, null, 2)}\n`, 'utf8');

// 2b) Backend-free data at the live API paths too, so embed.js can use one code path
//     on a static host (extensionless JSON files; fetch still parses the body).
const staticApiDir = path.join(OUT, 'api', 'v1');
mkdirSync(staticApiDir, { recursive: true });
copyFileSync(path.join(dataDir, 'address-check.json'), path.join(staticApiDir, 'addresses'));
copyFileSync(path.join(dataDir, 'backing.json'), path.join(staticApiDir, 'backing'));

// 3) Root entry = tools hub (relative asset URLs still resolve from the root).
copyFileSync(path.join(OUT, 'tools.html'), path.join(OUT, 'index.html'));

if (!existsSync(path.join(OUT, 'embed.js'))) fail('embed.js was not copied by Vite; check public/embed.js.');
const figures = backing.reports.flatMap((report) => ['KAU', 'KAG'].map((metal) => report.results[metal as 'KAU' | 'KAG']));
const mismatches = figures.filter((figure) => !figure.statedAgrees).length;
const precisionNotes = figures.filter((figure) => figure.statedPrecision === 'truncated').length;
console.log(`[build:static] wrote ${path.relative(ROOT, dataDir)}\\address-check.json (registry ${registry.keyId}, ${registry.payload.entries.length} entries)`);
console.log(
  `[build:static] wrote ${path.relative(ROOT, dataDir)}\\backing.json (generated ${backing.generatedAt}; latest ${backing.latest.id}; ${figures.length - mismatches}/${figures.length} stated-token figures agree at printed precision; ${mismatches} mismatch${mismatches === 1 ? '' : 'es'}; ${precisionNotes} precision note${precisionNotes === 1 ? '' : 's'} for truncated last digits)`,
);
console.log(`[build:static] static site ready at ${OUT}`);
console.log('[build:static] preview with: npm run static:preview  (default http://127.0.0.1:4174/)');
console.log('[build:static] The static backing figures are a dated snapshot; re-run this build to refresh it.');
