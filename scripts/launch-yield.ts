#!/usr/bin/env node
/**
 * One-command local launcher for Yield Receipts:
 *
 *   npm run yield:local                 build the UI if needed, start a
 *                                       localhost-only server, open the page
 *   npm run yield:local -- --no-open    do not open a browser
 *   npm run yield:local -- --port 4190  use another local port
 *
 * It disables the Supply Signals background indexer and the audit-archive
 * watchdog unless you explicitly override those environment variables, so a
 * holder who only wants statements does not trigger a from-genesis chain
 * backfill. The server binds 127.0.0.1 only. Read-only Kinesis API keys are
 * entered in the browser and used per request; they are not stored or logged.
 * Set SIGNAL_DISABLE_INDEXER=0 / BACKING_WATCH_DISABLED=0 to enable those jobs.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noOpen = args.includes('--no-open');
const portFlagIndex = args.indexOf('--port');
const port = Number((portFlagIndex >= 0 ? args[portFlagIndex + 1] : undefined) ?? process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  console.error('Invalid port. Use --port <number between 1 and 65535> or set PORT.');
  process.exit(1);
}

function runBuild(): void {
  console.log('[yield:local] UI build missing; running npm run build:demo first…');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['run', 'build:demo'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if ((result.status ?? 1) !== 0) {
    console.error('[yield:local] UI build failed; fix the build error or run `npm run build:demo` manually.');
    process.exit(1);
  }
}

const statementsHtml = path.join(ROOT, 'dist', 'statements.html');
const assetsDir = path.join(ROOT, 'dist', 'assets');
if (!existsSync(statementsHtml) || !existsSync(assetsDir)) runBuild();

const tsxCli = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (!existsSync(tsxCli)) {
  console.error('[yield:local] tsx was not found in node_modules. Run `npm ci` first.');
  process.exit(1);
}
const dataDir = process.env.SIGNAL_DATA_DIR || path.join(ROOT, '.signal');
mkdirSync(dataDir, { recursive: true });

const env: NodeJS.ProcessEnv = {
  ...process.env,
  HOST: '127.0.0.1',
  PORT: String(port),
  SIGNAL_DATA_DIR: dataDir,
  // A Yield Receipts-only launcher should not backfill the chain or fetch the audit archive.
  SIGNAL_DISABLE_INDEXER: process.env.SIGNAL_DISABLE_INDEXER ?? '1',
  BACKING_WATCH_DISABLED: process.env.BACKING_WATCH_DISABLED ?? '1',
};
const url = `http://127.0.0.1:${port}/statements.html`;
console.log(`[yield:local] starting local-only Yield Receipts at ${url}`);
console.log('[yield:local] bound to 127.0.0.1 · chain indexer and archive watchdog disabled by default · keys are used per request and never stored or logged');
console.log('[yield:local] enter a read-only KMS API key pair on the page, or use “View demo data”. Ctrl+C stops the server.');

const child = spawn(process.execPath, [tsxCli, path.join(ROOT, 'server', 'signal-server.ts')], { cwd: ROOT, env, stdio: 'inherit' });

let stopping = false;
function stopChild(signal: NodeJS.Signals = 'SIGTERM'): void {
  if (stopping) return;
  stopping = true;
  try {
    child.kill(signal);
  } catch {
    // Child may already have exited.
  }
}
process.on('SIGINT', () => stopChild('SIGINT'));
process.on('SIGTERM', () => stopChild('SIGTERM'));

async function waitUntilHealthy(): Promise<boolean> {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && child.exitCode === null && !stopping) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) return true;
    } catch {
      // Server is still starting; retry until the deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

function openBrowser(target: string): void {
  try {
    if (process.platform === 'win32') {
      const opener = spawn('cmd', ['/c', 'start', '', target], { stdio: 'ignore', detached: true });
      opener.unref();
    } else if (process.platform === 'darwin') {
      const opener = spawn('open', [target], { stdio: 'ignore', detached: true });
      opener.unref();
    } else {
      const opener = spawn('xdg-open', [target], { stdio: 'ignore', detached: true });
      opener.unref();
      opener.on('error', () => console.log(`[yield:local] Could not open a browser automatically; open ${target}`));
    }
  } catch {
    console.log(`[yield:local] Could not open a browser automatically; open ${target}`);
  }
}

void (async () => {
  const healthy = await waitUntilHealthy();
  if (!healthy) {
    console.error('[yield:local] The local server did not become healthy. Check the server output above.');
    stopChild();
    process.exitCode = 1;
    return;
  }
  console.log(`[yield:local] ready: ${url}`);
  if (!noOpen) openBrowser(url);
})();

child.on('exit', (code, signal) => {
  if (!stopping && code !== 0) console.error(`[yield:local] server exited (${signal ?? `code ${code}`}).`);
  process.exit(code ?? (signal ? 1 : 0));
});
