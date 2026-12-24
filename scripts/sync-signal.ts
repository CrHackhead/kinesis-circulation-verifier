#!/usr/bin/env node
/**
 * One-shot incremental sync for Supply Signals (cron / manual smoke test).
 *
 *   npm run signal:sync
 *   npm run signal:sync -- --data-dir D:\state --metal KAU
 *
 * Exits non-zero when any synced metal's state is degraded afterwards, so a
 * cron job or CI check notices a Horizon mismatch immediately.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMetal, type Metal } from '../src/domain/accounts';
import { openSignalDb, listIndexStates } from '../server/signal/db';
import { syncAll, syncMetal } from '../server/signal/indexer';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv: string[]): { dataDir: string; metals: Metal[] } {
  let dataDir = process.env.SIGNAL_DATA_DIR || path.join(PROJECT_ROOT, '.signal');
  const metals: Metal[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--data-dir') {
      dataDir = path.resolve(argv[++i] ?? '');
    } else if (arg === '--metal') {
      const value = (argv[++i] ?? '').toUpperCase();
      if (!isMetal(value)) throw new Error('--metal must be KAU or KAG.');
      metals.push(value);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: tsx scripts/sync-signal.ts [--data-dir <dir>] [--metal KAU|KAG]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { dataDir, metals };
}

async function main(): Promise<number> {
  const { dataDir, metals } = parseArgs(process.argv.slice(2));
  const dbFile = path.join(dataDir, 'signals.db');
  console.log(`Opening ${dbFile}`);
  const db = openSignalDb(dbFile);
  try {
    const log = (message: string): void => console.log(message);
    console.log('Syncing from official Horizon; a first run reads all raw operations and can take a while…');
    if (metals.length === 0) await syncAll({ db, log });
    else for (const metal of metals) await syncMetal({ db, log }, metal);

    let ok = true;
    console.log('\nState:');
    for (const state of listIndexStates(db)) {
      if (metals.length > 0 && !metals.includes(state.metal)) continue;
      console.log(
        `  ${state.metal}: ${state.status} · as of ledger ${state.lastEventLedger ?? 'none'} · circulation ${state.minted} − ${state.redeemed} · events ${state.mintEvents + state.redemptionEvents} · verified ${state.verified ? `at ${state.verifiedLedger}` : 'no'}`,
      );
      if (state.lastError) console.log(`    last error: ${state.lastError}`);
      if (state.status === 'degraded' || state.lastError !== null) ok = false;
    }
    return ok ? 0 : 1;
  } finally {
    db.close();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  });
