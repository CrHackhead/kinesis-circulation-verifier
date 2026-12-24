#!/usr/bin/env node
/**
 * One watchdog tick for cron / manual use:
 *   npm run backing:watch                      scheduled tick: record today's coverage from the local index;
 *                                              fetch the official archive only if the interval is due (default 7 days)
 *   npm run backing:watch -- --force-archive   check the archive immediately, bypassing the interval
 *   npm run backing:watch -- --json            print the full BackingWatchView
 *
 * Exit 1 only if an archive fetch was attempted on this pass and failed. A pass that records
 * coverage (and skips the not-due archive check) is successful. The watchdog records links,
 * timestamps and coverage observations only; it never transcribes new audit figures.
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
const args = process.argv.slice(2);
const json = args.includes('--json');
const forceArchive = args.includes('--force-archive');
const now = new Date();

function duration(ms: number): string {
  if (ms % 86_400_000 === 0) return `${ms / 86_400_000} d`;
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  return `${Math.round(ms / 1000)} s`;
}

const db = openSignalDb(DATA_FILE);
let exitCode = 0;
try {
  const result = await runBackingWatchCheck({
    stateFile: STATE_FILE,
    db,
    now: () => now,
    archiveIntervalMs: thresholds.archiveIntervalMs,
    forceArchive,
  });
  const view = loadBackingWatchView({
    stateFile: STATE_FILE,
    db,
    now,
    staleAfterDays: thresholds.staleAfterDays,
    coverageFloorPct: thresholds.coverageFloorPct,
    archiveIntervalMs: thresholds.archiveIntervalMs,
    tickMs: thresholds.tickMs,
  });
  if (json) {
    process.stdout.write(
      `${JSON.stringify({ ...view, lastRun: { archiveDue: result.archiveDue, archiveChecked: result.archiveChecked, archiveChanged: result.archiveChanged, coverageRecorded: result.coverageRecorded, forced: forceArchive } }, null, 2)}\n`,
    );
  } else {
    const archive = result.state.archive;
    console.log(`Backing watchdog · ${now.toISOString()}`);
    console.log(`  State file: ${STATE_FILE}`);
    const archiveStatus = result.archiveChecked
      ? result.ok
        ? 'checked'
        : `FAILED: ${result.error ?? 'unknown error'}`
      : `not due — skipped${forceArchive ? '' : ' (use -- --force-archive to check now)'}`;
    console.log(`  Archive:    ${view.archiveUrl} (${archiveStatus})`);
    console.log(
      `  Schedule:   archive every ${duration(view.thresholds.archiveIntervalMs)} · loop tick ${duration(view.thresholds.tickMs)} · ` +
        `next archive check ${view.archiveDue ? 'due now' : view.nextArchiveCheckAt ?? 'not scheduled'} · coverage observation recorded from the local index on this pass: ${result.coverageRecorded ? 'yes' : 'no'}`,
    );
    console.log(`  Archive latest: ${archive?.latest ? `${archive.latest.label} · ${archive.latest.url}` : 'not recorded yet'}`);
    console.log(`  Transcribed latest: ${view.latestTranscribed ? `${view.latestTranscribed.label} (inventory ${view.latestTranscribed.inventoryDate})` : 'none'}`);
    console.log(`  Archive matches the newest transcribed audit: ${view.archiveMatchesTranscribed === null ? 'n/a' : view.archiveMatchesTranscribed ? 'yes' : 'NO'}`);
    if (!result.archiveChecked) {
      console.log('  Snapshot: archive was not checked on this pass; existing snapshots are unchanged');
    } else if (result.archiveChanged) {
      const snapshot = result.state.snapshots[0];
      console.log(`  Snapshot: ${snapshot?.change === 'baseline' ? 'baseline recorded' : 'archive CHANGED'} · ${snapshot?.entries.length ?? 0} links · +${snapshot?.added.length ?? 0} / -${snapshot?.removed.length ?? 0}`);
    } else {
      console.log('  Snapshot: archive unchanged; no new snapshot');
    }
    console.log(
      `  Archive checks: ${result.state.checks} · archive fetch failures: ${result.state.failures} · consecutive: ${result.state.consecutiveFailures} · snapshots: ${result.state.snapshots.length}`,
    );
    console.log(
      `  Coverage updates: ${result.state.coverageUpdates ?? 0} · last local observation: ${result.state.lastCoverageAt ?? 'never'} · stored daily points: ${result.state.coverageHistory.length}`,
    );
    const point = result.state.coverageHistory[result.state.coverageHistory.length - 1];
    console.log(`  Latest coverage point:${point ? ` ${point.date} · KAU ${Number(point.KAU.coveragePct).toFixed(2)}% vs today · KAG ${Number(point.KAG.coveragePct).toFixed(2)}% vs today` : ' none yet'}`);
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
