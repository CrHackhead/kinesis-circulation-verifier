import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildBackingResponse } from '../server/backing';
import {
  DEFAULT_COVERAGE_FLOOR_PCT,
  DEFAULT_STALE_AFTER_DAYS,
  archiveFingerprint,
  auditIdFromSlug,
  auditSlugForId,
  buildBackingWatchView,
  parseAuditArchive,
  runBackingWatchCheck,
  watchThresholdsFromEnv,
} from '../server/backing-watch';
import { syntheticBackingDb } from './backing-fixture';
import { startSignalApi } from './api-test-server';

const ARCHIVE_URL = 'https://example.test/audits/';
const tempDirs: string[] = [];
function tempStateFile(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kinesis-watch-'));
  tempDirs.push(dir);
  return path.join(dir, 'backing-watch.json');
}
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function archiveHtml(slugs: string[]): string {
  const links = slugs
    .map((slug) => `<li><a href="https://example.test/${slug}/"><span>View</span></a></li>`)
    .join('');
  return `<!doctype html><html><body><nav><a href="/audits/">Audits</a><a href="https://other.test/audit-january-2030/">Other</a></nav><ul>${links}<li><a href="https://example.test/audit-october-2026/#top">Duplicate</a></li></ul></body></html>`;
}

const BASE_SLUGS = ['audit-october-2026', 'audit-april-2026', 'audit-october-2025', 'audit-april-2025', 'audit-october-2024'];

function fakeArchive(html: string, counter?: { calls: number }): typeof fetch {
  return (async () => {
    if (counter) counter.calls += 1;
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
  }) as typeof fetch;
}

describe('Audit archive parsing', () => {
  it('extracts dated audit links in page order, normalises URLs and ignores navigation, duplicates and other hosts', () => {
    const entries = parseAuditArchive(archiveHtml(BASE_SLUGS), ARCHIVE_URL);
    expect(entries.map((entry) => entry.slug)).toEqual(BASE_SLUGS);
    expect(entries.map((entry) => entry.label)).toEqual(['October 2026', 'April 2026', 'October 2025', 'April 2025', 'October 2024']);
    expect(entries[0]?.url).toBe('https://example.test/audit-october-2026/');
    expect(auditSlugForId('2026-10')).toBe('audit-october-2026');
    expect(auditSlugForId('2026-13')).toBeNull();
    expect(auditIdFromSlug('audit-october-2026')).toBe('2026-10');
    expect(auditIdFromSlug('audit-unknown-2026')).toBeNull();
    expect(archiveFingerprint(entries)).toMatch(/^[0-9a-f]{64}$/);
    expect(archiveFingerprint(entries)).toBe(archiveFingerprint(parseAuditArchive(archiveHtml(BASE_SLUGS), ARCHIVE_URL)));
    expect(archiveFingerprint(entries)).not.toBe(archiveFingerprint(entries.slice(0, 4)));
  });

  it('refuses an archive page with no dated audit links instead of recording an empty archive', () => {
    expect(() => parseAuditArchive('<html><body><a href="/about">About</a><a href="/audits/">Audits</a></body></html>', ARCHIVE_URL)).toThrow(/No dated/);
  });
});

describe('Watchdog snapshot lifecycle', () => {
  it('records a baseline, only adds a snapshot on change, keeps alerts honest and retains the last good state on fetch failure', async () => {
    const stateFile = tempStateFile();
    const db = syntheticBackingDb();
    let now = new Date('2026-12-24T12:00:00.000Z');
    let html = archiveHtml(BASE_SLUGS);
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(html, { status: 200 });
    }) as typeof fetch;

    const baseline = await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl, db, now: () => now });
    expect(baseline.ok).toBe(true);
    expect(baseline.archiveChanged).toBe(true);
    expect(baseline.state.snapshots).toHaveLength(1);
    expect(baseline.state.snapshots[0]).toMatchObject({ change: 'baseline', added: expect.any(Array), removed: [] });
    expect(baseline.state.snapshots[0]?.entries).toHaveLength(5);
    expect(baseline.state.archive?.latest?.slug).toBe('audit-october-2026');
    expect(baseline.state.checks).toBe(1);
    expect(baseline.state.failures).toBe(0);
    expect(baseline.state.coverageHistory).toHaveLength(1);
    expect(baseline.state.coverageHistory[0]).toMatchObject({ date: '2026-12-24', KAU: { coveragePct: '101.4860', tokenChangeSinceAudit: '-37144.2770000' }, KAG: { coveragePct: '100.4112' } });

    now = new Date('2026-12-25T12:00:00.000Z');
    const unchanged = await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl, db, now: () => now });
    expect(unchanged.ok).toBe(true);
    expect(unchanged.archiveChanged).toBe(false);
    expect(unchanged.state.snapshots).toHaveLength(1);
    expect(unchanged.state.checks).toBe(2);
    expect(unchanged.state.coverageHistory.map((point) => point.date)).toEqual(['2026-12-24', '2026-12-25']);
    expect(calls).toBe(2);

    now = new Date('2026-12-26T12:00:00.000Z');
    html = archiveHtml(['audit-january-2027', ...BASE_SLUGS]);
    const changed = await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl, db, now: () => now });
    expect(changed.ok).toBe(true);
    expect(changed.archiveChanged).toBe(true);
    expect(changed.state.snapshots).toHaveLength(2);
    expect(changed.state.snapshots[0]).toMatchObject({ change: 'changed', removed: [] });
    expect(changed.state.snapshots[0]?.added.map((entry) => entry.slug)).toEqual(['audit-january-2027']);
    expect(changed.state.archive?.latest?.label).toBe('January 2027');
    expect(changed.state.coverageHistory).toHaveLength(3);

    // A failed fetch keeps the last good archive/snapshots and records the error.
    now = new Date('2026-12-27T12:00:00.000Z');
    const failingFetch = (async () => new Response('upstream down', { status: 503 })) as typeof fetch;
    const failed = await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl: failingFetch, db, now: () => now });
    expect(failed.ok).toBe(false);
    expect(failed.error).toMatch(/HTTP 503/);
    expect(failed.state.lastError).toMatch(/HTTP 503/);
    expect(failed.state.failures).toBe(1);
    expect(failed.state.consecutiveFailures).toBe(1);
    expect(failed.state.checks).toBe(4);
    expect(failed.state.archive?.latest?.slug).toBe('audit-january-2027');
    expect(failed.state.snapshots).toHaveLength(2);

    const view = buildBackingWatchView({
      state: failed.state,
      backing: buildBackingResponse(db, now),
      now,
      staleAfterDays: DEFAULT_STALE_AFTER_DAYS,
      coverageFloorPct: DEFAULT_COVERAGE_FLOOR_PCT,
    });
    expect(view.archiveUrlReachable).toBe(false);
    expect(view.archiveMatchesTranscribed).toBe(false);
    expect(view.untranscribedArchiveEntries.map((entry) => entry.slug)).toEqual(['audit-january-2027']);
    const alertIds = view.alerts.map((alert) => alert.id);
    expect(alertIds).toContain('archive-unreachable');
    expect(alertIds).toContain('archive-changed');
    expect(alertIds).toContain('archive-untranscribed');
    expect(alertIds).toContain('stated-disagreement-2026-10-KAG');
    expect(view.alerts.find((alert) => alert.id === 'archive-untranscribed')?.severity).toBe('warning');
  });
});

describe('Watchdog view alerts and thresholds', () => {
  it('matches the archive to the transcribed audits and flags only the real stated-figure discrepancy on the current data', () => {
    const db = syntheticBackingDb();
    const now = new Date('2026-12-24T12:00:00.000Z');
    const backing = buildBackingResponse(db, now);
    const alpha = (async () => new Response(archiveHtml(BASE_SLUGS), { status: 200 })) as typeof fetch;
    // Build the state synchronously through a tiny in-test baseline helper: the API path is covered separately.
    return runBackingWatchCheck({ stateFile: tempStateFile(), archiveUrl: ARCHIVE_URL, fetchImpl: alpha, db, now: () => now }).then(({ state }) => {
      const view = buildBackingWatchView({ state, backing, now, staleAfterDays: 200, coverageFloorPct: 100 });
      expect(view.archiveMatchesTranscribed).toBe(true);
      expect(view.untranscribedArchiveEntries).toEqual([]);
      expect(view.unlistedTranscribedAudits).toEqual([]); // older archive links are deliberately not transcribed, newer ones are all present
      expect(view.alerts.map((alert) => alert.id)).toEqual(['stated-disagreement-2026-10-KAG']);
      expect(view.alerts[0]?.message).toContain('3672140.447');
      expect(view.alerts[0]?.message).toContain('3672140.4476000');
      expect(view.alerts[0]?.message).toContain('-0.0006000');
      expect(view.state?.coverageHistory[0]).toMatchObject({ KAU: { currentCirculation: '2701485.8154000' }, KAG: { currentCirculation: '3662175.0396000' } });
    });
  });

  it('raises stale, coverage-floor and never-run alerts at the configured thresholds', async () => {
    const stateFile = tempStateFile();
    const db = syntheticBackingDb();
    const now = new Date('2026-12-24T12:00:00.000Z');
    await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl: fakeArchive(archiveHtml(BASE_SLUGS)), db, now: () => now });
    const { state } = { state: (await import('../server/backing-watch')).readBackingWatchState(stateFile)! };
    const backing = buildBackingResponse(db, now);
    const clone = structuredClone(backing);
    clone.latest.againstToday.KAU.coveragePct = '95.0267';
    clone.latest.againstToday.KAU.tokenChangeSinceAudit = '136352.3506000';
    const lowCoverage = buildBackingWatchView({ state, backing: clone, now, staleAfterDays: 200, coverageFloorPct: 100 });
    const coverageAlert = lowCoverage.alerts.find((alert) => alert.id === 'coverage-KAU');
    expect(coverageAlert?.severity).toBe('warning');
    expect(coverageAlert?.message).toContain('95.0267%');
    expect(coverageAlert?.message).toContain('not a new audit');
    expect(lowCoverage.alerts.some((alert) => alert.id === 'coverage-KAG')).toBe(false);

    const later = buildBackingWatchView({ state, backing, now: new Date('2027-06-30T00:00:00.000Z'), staleAfterDays: 200, coverageFloorPct: 100 });
    expect(later.alerts.find((alert) => alert.id === 'audit-stale')?.message).toMatch(/beyond the 200-day threshold/);

    const never = buildBackingWatchView({ state: null, backing, now, staleAfterDays: 200, coverageFloorPct: 100 });
    expect(never.state).toBeNull();
    expect(never.archiveMatchesTranscribed).toBeNull();
    expect(never.alerts.map((alert) => alert.id)).toContain('watch-not-run');

    const missingTranscribed = buildBackingWatchView({
      state: { ...state, archive: { ...state.archive!, latest: { slug: 'audit-april-2026', label: 'April 2026', url: 'https://example.test/audit-april-2026/' }, entries: state.archive!.entries.filter((entry) => entry.slug !== 'audit-october-2026') } },
      backing,
      now,
      staleAfterDays: 200,
      coverageFloorPct: 100,
    });
    expect(missingTranscribed.unlistedTranscribedAudits).toEqual([{ id: '2026-10', label: 'October 2026' }]);
    expect(missingTranscribed.alerts.map((alert) => alert.id)).toContain('archive-missing-transcribed');
  });

  it('parses threshold environment variables without treating empty strings as zero', () => {
    expect(watchThresholdsFromEnv({})).toEqual({ staleAfterDays: 200, coverageFloorPct: 100, intervalMs: 21_600_000, disabled: false });
    expect(watchThresholdsFromEnv({ BACKING_WATCH_STALE_DAYS: '', BACKING_WATCH_COVERAGE_FLOOR: '', BACKING_WATCH_INTERVAL_MS: '' })).toEqual({
      staleAfterDays: 200,
      coverageFloorPct: 100,
      intervalMs: 21_600_000,
      disabled: false,
    });
    expect(watchThresholdsFromEnv({ BACKING_WATCH_STALE_DAYS: '365', BACKING_WATCH_COVERAGE_FLOOR: '99.5', BACKING_WATCH_INTERVAL_MS: '60000', BACKING_WATCH_DISABLED: '1' })).toEqual({
      staleAfterDays: 365,
      coverageFloorPct: 99.5,
      intervalMs: 60_000,
      disabled: true,
    });
    expect(watchThresholdsFromEnv({ BACKING_WATCH_INTERVAL_MS: '10' }).intervalMs).toBe(21_600_000);
  });
});

describe('Watchdog API', () => {
  it('serves the public, CORS-enabled watchdog view and returns 503 when not configured', async () => {
    const stateFile = tempStateFile();
    const now = new Date('2026-12-24T12:00:00.000Z');
    await runBackingWatchCheck({ stateFile, archiveUrl: ARCHIVE_URL, fetchImpl: fakeArchive(archiveHtml(BASE_SLUGS)), db: syntheticBackingDb(), now: () => now });
    const api = await startSignalApi({
      db: syntheticBackingDb(),
      now: () => now,
      backingWatch: { stateFile, staleAfterDays: 200, coverageFloorPct: 100 },
    });
    try {
      const response = await fetch(`${api.base}/api/v1/backing/watch`);
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      const view = (await response.json()) as {
        archiveMatchesTranscribed: boolean;
        alerts: Array<{ id: string }>;
        thresholds: { staleAfterDays: number; coverageFloorPct: number };
        state: { archive: { latest: { label: string } }; snapshots: unknown[]; coverageHistory: unknown[] };
      };
      expect(view.archiveMatchesTranscribed).toBe(true);
      expect(view.thresholds).toEqual({ staleAfterDays: 200, coverageFloorPct: 100 });
      expect(view.alerts.map((alert) => alert.id)).toEqual(['stated-disagreement-2026-10-KAG']);
      expect(view.state.archive.latest.label).toBe('October 2026');
      expect(view.state.snapshots).toHaveLength(1);
      expect(view.state.coverageHistory).toHaveLength(1);
      const preflight = await fetch(`${api.base}/api/v1/backing/watch`, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
      const wrongMethod = await fetch(`${api.base}/api/v1/backing/watch`, { method: 'POST' });
      expect(wrongMethod.status).toBe(405);
    } finally {
      await api.close();
    }

    const unconfigured = await startSignalApi({ db: syntheticBackingDb(), now: () => now });
    try {
      const response = await fetch(`${unconfigured.base}/api/v1/backing/watch`);
      expect(response.status).toBe(503);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('watch_unavailable');
    } finally {
      await unconfigured.close();
    }
  });
});
