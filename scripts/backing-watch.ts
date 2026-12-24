#!/usr/bin/env node
/**
 * One audit-archive watchdog pass for cron / manual checks:
 *   npm run backing:watch            human-readable summary; exit 1 only if the archive could not be checked
 *   npm run backing:watch -- --json  print the full BackingWatchView
 *
 * State defaults to .signal/backing-watch.json (override with BACKING_WATCH_STATE_FILE or SIGNAL_DATA_DIR).
 * The watchdog records links, timestamps and coverage observations only. It never transcribes new audit figures.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadBackingWatchView,
  runBackingWatchCheck,
  watchThresholdsFromEnv,
} from '../server/backing-watch';
import { openSignalDb } from '../server/signal/db';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.SIGNAL_DATA_DIR || path.join(ROOT, '.signal');
const STATE_FILE = process.env.BACKING_WATCH_STATE_FILE || path.join(DATA_DIR, 'backing-watch.json');
const DATA_FILE = path.join(DATA_DIR, 'signals.db');
const thresholds = watchThresholdsFromEnv(process.env);
const json = process.argv.includes('--json');
const now = new Date();

const db = openSignalDb(DATA_FILE);
let exitCode = 0;
try {
  const result = await runBackingWatchCheck({ stateFile: STATE_FILE, db, now: () => now });
  const view = loadBackingWatchView({
    stateFile: STATE_FILE,
    db,
    now,
    staleAfterDays: thresholds.staleAfterDays,
    coverageFloorPct: thresholds.coverageFloorPct,
  });
  if (json) {
    process.stdout.write(`${JSON.stringify(view, null, 2)}\n`);
  } else {
    console.log(`Backing watchdog · ${now.toISOString()}`);
    console.log(`  State file: ${STATE_FILE}`);
    console.log(`  Archive:    ${view.archiveUrl} (${result.ok ? 'checked' : `FAILED: ${result.error ?? 'unknown error'}`})`);
    const archive = result.state.archive;
    console.log(`  Archive latest: ${archive?.latest ? `${archive.latest.label} · ${archive.latest.url}` : 'not recorded yet'}`);
    console.log(`  Transcribed latest: ${view.latestTranscribed ? `${view.latestTranscribed.label} (inventory ${view.latestTranscribed.inventoryDate})` : 'none'}`);
    console.log(`  Archive matches the newest transcribed audit: ${view.archiveMatchesTranscribed === null ? 'n/a' : view.archiveMatchesTranscribed ? 'yes' : 'NO'}`);
    if (result.archiveChanged) {
      const snapshot = result.state.snapshots[0];
      console.log(`  Snapshot: ${snapshot?.change === 'baseline' ? 'baseline recorded' : 'archive CHANGED'} · ${snapshot?.entries.length ?? 0} links · +${snapshot?.added.length ?? 0} / -${snapshot?.removed.length ?? 0}`);
    } else {
      console.log('  Snapshot: unchanged since the last check (no new snapshot)');
    }
    console.log(`  Checks: ${result.state.checks} · archive fetch failures: ${result.state.failures} · consecutive: ${result.state.consecutiveFailures}`);
    const point = result.state.coverageHistory[result.state.coverageHistory.length - 1];
    console.log(`  Coverage points: ${result.state.coverageHistory.length}${point ? ` · latest ${point.date}: KAU ${Number(point.KAU.coveragePct).toFixed(2)}% vs today, KAG ${Number(point.KAG.coveragePct).toFixed(2)}%` : ''}`);
    if (result.state.lastError) console.log(`  Last archive error: ${result.state.lastError}`);
    if (result.state.lastCoverageError) console.log(`  Last coverage error: ${result.state.lastCoverageError}`);
    console.log(`  Alerts (${view.alerts.length}):`);
    for (const alert of view.alerts) console.log(`    [${alert.severity}] ${alert.title} — ${alert.message}`);
    if (view.alerts.length === 0) console.log('    none');
    console.log(
      `  Thresholds: stale after ${thresholds.staleAfterDays} days from the latest inventory date; coverage floor ${thresholds.coverageFloorPct}%. ` +
        'A new archive link is not a verified audit: transcribe it into src/backing/audits.ts and run npm run backing:verify.',
    );
  }
  if (!result.ok) exitCode = 1;
} finally {
  try {
    db.close();
  } catch {
    // Already closed.
  }
}
process.exit(exitCode);
