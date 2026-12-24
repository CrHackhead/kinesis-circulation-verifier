/**
 * Backing watchdog: watches the official Kinesis audit archive for changes and
 * stores dated snapshots, plus a daily coverage observation from the local
 * index. It deliberately does NOT read or transcribe new audit figures: an
 * archive change only produces an alert for a human to verify the new report
 * and add it to src/backing/audits.ts (then run `npm run backing:verify`).
 *
 * State lives in a small JSON file under SIGNAL_DATA_DIR (default
 * .signal/backing-watch.json), not in the supply index database.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Metal } from '../src/domain/accounts';
import { BACKING_ARCHIVE_URL, BACKING_AUDITS } from '../src/backing/audits';
import type {
  BackingArchiveEntry,
  BackingArchiveSnapshot,
  BackingCoveragePoint,
  BackingResponse,
  BackingWatchAlert,
  BackingWatchState,
  BackingWatchView,
} from '../src/backing/types';
import { buildBackingResponse } from './backing';
import type { SignalDb } from './signal/db';

export const DEFAULT_STALE_AFTER_DAYS = 200;
export const DEFAULT_COVERAGE_FLOOR_PCT = 100;
/**
 * Kinesis audits are roughly six-monthly, and the published letters lag the
 * inventory date by about six weeks. Checking the official archive weekly
 * adds at most a week to that lag while cutting bandwidth ~28x versus the
 * original six-hour default. (Measured 24 Dec 2026: the archive page is about
 * 128 KB compressed with no ETag/Last-Modified, so conditional polling is not
 * available.)
 */
export const DEFAULT_ARCHIVE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * How often the server loop wakes to record today's coverage observation from
 * the local index. This wake-up makes no external request unless an archive
 * check is due on that tick.
 */
export const DEFAULT_TICK_MS = 6 * 60 * 60 * 1000;
const MAX_SNAPSHOTS = 100;
const MAX_COVERAGE_POINTS = 730;
const WATCHDOG_UA = 'kinesis-circulation-verifier-watchdog/0.33 (+https://github.com/CrHackhead/kinesis-circulation-verifier)';

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

/** e.g. 2026-10 → "audit-october-2026" (the slug Kinesis uses on its archive). */
export function auditSlugForId(id: string): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(id);
  if (!match) return null;
  const index = Number(match[2]) - 1;
  const month = MONTH_NAMES[index];
  return month ? `audit-${month}-${match[1]}` : null;
}

/** e.g. "audit-october-2026" → "2026-10"; null when the slug is not a dated audit. */
export function auditIdFromSlug(slug: string): string | null {
  const match = /^audit-([a-z]+)-(\d{4})$/i.exec(slug);
  if (!match) return null;
  const index = MONTH_NAMES.indexOf((match[1] ?? '').toLowerCase());
  if (index < 0) return null;
  return `${match[2]}-${String(index + 1).padStart(2, '0')}`;
}

function titleFromSlug(slug: string): string {
  const match = /^audit-([a-z]+)-(\d{4})$/i.exec(slug);
  if (!match) return slug;
  const month = (match[1] ?? '').toLowerCase();
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${match[2]}`;
}

/**
 * Extract dated audit links from the official archive HTML in DOM order.
 * Only `/audit-<month>-<year>/` links on the archive host count; navigation,
 * CSS and other anchors are ignored. Throws if no audit links are found so an
 * HTML change cannot be mistaken for an empty archive.
 */
export function parseAuditArchive(html: string, archiveUrl: string = BACKING_ARCHIVE_URL): BackingArchiveEntry[] {
  const base = new URL(archiveUrl);
  const entries: BackingArchiveEntry[] = [];
  const seen = new Set<string>();
  const anchorPattern = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const href = (match[1] ?? '').trim();
    if (!href || /^(mailto:|javascript:|tel:)/i.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
    const pathname = resolved.pathname.replace(/\/+$/, '');
    const slug = pathname.replace(/^\//, '').toLowerCase();
    if (!/^audit-[a-z]+-\d{4}$/.test(slug)) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);
    entries.push({
      slug,
      label: titleFromSlug(slug),
      url: `${resolved.origin}${pathname}/`,
    });
  }
  if (entries.length === 0) {
    throw new Error('No dated /audit-<month>-<year>/ links were found in the official archive HTML; its structure may have changed.');
  }
  return entries;
}

export function archiveFingerprint(entries: BackingArchiveEntry[]): string {
  const stable = entries.map((entry) => ({ slug: entry.slug, url: entry.url }));
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

export function emptyWatchState(archiveUrl: string = BACKING_ARCHIVE_URL): BackingWatchState {
  return {
    version: 1,
    archiveUrl,
    firstCheckedAt: null,
    lastAttemptAt: null,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastCoverageError: null,
    consecutiveFailures: 0,
    checks: 0,
    failures: 0,
    coverageUpdates: 0,
    lastCoverageAt: null,
    archive: null,
    snapshots: [],
    coverageHistory: [],
  };
}

export function readBackingWatchState(stateFile: string): BackingWatchState | null {
  if (!existsSync(stateFile)) return null;
  const parsed = JSON.parse(readFileSync(stateFile, 'utf8')) as Partial<BackingWatchState>;
  if (!parsed || parsed.version !== 1) throw new Error('Unsupported or invalid backing watchdog state file.');
  return { ...emptyWatchState(parsed.archiveUrl ?? BACKING_ARCHIVE_URL), ...parsed } as BackingWatchState;
}

export function writeBackingWatchState(stateFile: string, state: BackingWatchState): void {
  mkdirSync(path.dirname(stateFile), { recursive: true });
  const temporary = `${stateFile}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  renameSync(temporary, stateFile);
}

export function coveragePointFrom(backing: BackingResponse, generatedAt: string): BackingCoveragePoint {
  const pick = (metal: Metal): BackingCoveragePoint['KAU'] => ({
    currentCirculation: backing.latest.againstToday[metal].currentCirculation,
    coveragePct: backing.latest.againstToday[metal].coveragePct,
    tokenChangeSinceAudit: backing.latest.againstToday[metal].tokenChangeSinceAudit,
  });
  return { date: generatedAt.slice(0, 10), generatedAt, KAU: pick('KAU'), KAG: pick('KAG') };
}

export interface BackingWatchCheckOptions {
  stateFile: string;
  archiveUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /**
   * When supplied, today's coverage observation is recorded/refreshed from the
   * local index. This is a local database read and is independent of whether
   * the archive is due for a network check.
   */
  db?: SignalDb;
  /** Archive check interval in ms. Default 7 days; a value of 0 makes it due on every pass. */
  archiveIntervalMs?: number;
  /** Bypass the archive interval and fetch now (the CLI's --force-archive). */
  forceArchive?: boolean;
}

export interface BackingWatchCheckResult {
  /** False only when an archive fetch was attempted and failed. Skipping an archive check because it is not due is ok. */
  ok: boolean;
  state: BackingWatchState;
  /** True when this pass was due to fetch (or forced to fetch) the archive. */
  archiveDue: boolean;
  /** True when this pass actually attempted an archive fetch. */
  archiveChecked: boolean;
  archiveChanged: boolean;
  /** Error from the archive fetch, if this attempt failed. The previous good snapshot is retained. */
  error: string | null;
  /** True when a coverage observation was recorded from the local index on this pass. */
  coverageRecorded: boolean;
}

async function fetchAuditArchive(fetchImpl: typeof fetch, archiveUrl: string): Promise<BackingArchiveEntry[]> {
  const response = await fetchImpl(archiveUrl, {
    headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': WATCHDOG_UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`Official audit archive returned HTTP ${response.status}.`);
  const html = await response.text();
  return parseAuditArchive(html, archiveUrl);
}

/**
 * One watchdog pass, with two decoupled jobs:
 *
 *  1. Archive check — only when the interval since the last attempt has elapsed
 *     (default weekly), or when `forceArchive` is set. Fetches the official
 *     archive and records a snapshot only when the dated-link fingerprint
 *     changes. A fetch error never erases the last good archive/snapshots; it
 *     increments consecutiveFailures and sets lastError.
 *  2. Coverage observation — when a database is supplied, records/refreshes
 *     today's coverage point from the local index on every pass. This makes no
 *     external request and runs even when the archive is not due, so the daily
 *     coverage history no longer depends on the archive polling cadence.
 *
 * The state file is written once at the end of the pass.
 */
export async function runBackingWatchCheck(options: BackingWatchCheckOptions): Promise<BackingWatchCheckResult> {
  const archiveUrl = options.archiveUrl ?? BACKING_ARCHIVE_URL;
  const stateFile = options.stateFile;
  const now = options.now ?? (() => new Date());
  const nowDate = now();
  const nowIso = nowDate.toISOString();
  const archiveIntervalMs = Math.max(0, options.archiveIntervalMs ?? DEFAULT_ARCHIVE_INTERVAL_MS);
  let state: BackingWatchState;
  try {
    state = readBackingWatchState(stateFile) ?? emptyWatchState(archiveUrl);
  } catch {
    state = emptyWatchState(archiveUrl);
  }
  state.archiveUrl = archiveUrl;

  // 1) Archive check: due when never attempted, when the interval has elapsed, or when forced.
  const lastAttemptMs = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : Number.NaN;
  const archiveDue =
    options.forceArchive === true || !Number.isFinite(lastAttemptMs) || nowDate.getTime() - lastAttemptMs >= archiveIntervalMs;
  let archiveChecked = false;
  let archiveChanged = false;
  let fetchFailed = false;
  if (archiveDue) {
    archiveChecked = true;
    state.checks += 1;
    state.lastAttemptAt = nowIso;
    let entries: BackingArchiveEntry[] | null = null;
    let fetchError: string | null = null;
    try {
      entries = await fetchAuditArchive(options.fetchImpl ?? globalThis.fetch, archiveUrl);
    } catch (error) {
      fetchError = error instanceof Error ? error.message : String(error);
    }
    if (entries !== null) {
      const fingerprint = archiveFingerprint(entries);
      const previous = state.archive;
      archiveChanged = !previous || previous.fingerprint !== fingerprint;
      if (archiveChanged) {
        const previousUrls = new Set((previous?.entries ?? []).map((entry) => entry.url));
        const nextUrls = new Set(entries.map((entry) => entry.url));
        const added = entries.filter((entry) => !previousUrls.has(entry.url));
        const removed = (previous?.entries ?? []).filter((entry) => !nextUrls.has(entry.url));
        const snapshot: BackingArchiveSnapshot = {
          observedAt: nowIso,
          fingerprint,
          change: previous ? 'changed' : 'baseline',
          entries,
          added,
          removed,
        };
        state.snapshots = [snapshot, ...state.snapshots].slice(0, MAX_SNAPSHOTS);
      }
      state.archive = { fingerprint, entries, latest: entries[0] ?? null };
      state.lastError = null;
      state.consecutiveFailures = 0;
      state.lastCheckedAt = nowIso;
      state.lastSuccessAt = nowIso;
      if (!state.firstCheckedAt) state.firstCheckedAt = nowIso;
    } else {
      fetchFailed = true;
      state.lastError = fetchError ?? 'Unknown archive fetch error.';
      state.failures += 1;
      state.consecutiveFailures += 1;
    }
  }

  // 2) Coverage observation: local index only, always (when a db is supplied), never an external request.
  let coverageRecorded = false;
  if (options.db) {
    try {
      const backing = buildBackingResponse(options.db, nowDate);
      const point = coveragePointFrom(backing, nowIso);
      state.coverageHistory = [...state.coverageHistory.filter((existing) => existing.date !== point.date), point]
        .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
        .slice(-MAX_COVERAGE_POINTS);
      state.lastCoverageError = null;
      state.lastCoverageAt = nowIso;
      state.coverageUpdates = (state.coverageUpdates ?? 0) + 1;
      coverageRecorded = true;
    } catch (error) {
      state.lastCoverageError = error instanceof Error ? error.message : String(error);
    }
  }

  writeBackingWatchState(stateFile, state);
  return {
    ok: !fetchFailed,
    state,
    archiveDue,
    archiveChecked,
    archiveChanged,
    error: fetchFailed ? state.lastError : null,
    coverageRecorded,
  };
}

export function daysBetweenUtc(fromIso: string, to: Date): number {
  const from = Date.parse(`${fromIso.slice(0, 10)}T00:00:00.000Z`);
  return Math.floor((to.getTime() - from) / 86_400_000);
}

export interface BuildWatchViewInput {
  state: BackingWatchState | null;
  backing: BackingResponse | null;
  now: Date;
  staleAfterDays?: number;
  coverageFloorPct?: number;
  archiveIntervalMs?: number;
  tickMs?: number;
}

/**
 * Turn watchdog state + the current backing response into alerts. Pure: tests
 * can feed any date, coverage or archive snapshot to exercise thresholds.
 */
export function buildBackingWatchView(input: BuildWatchViewInput): BackingWatchView {
  const staleAfterDays = input.staleAfterDays ?? DEFAULT_STALE_AFTER_DAYS;
  const coverageFloorPct = input.coverageFloorPct ?? DEFAULT_COVERAGE_FLOOR_PCT;
  const archiveIntervalMs = Math.max(0, input.archiveIntervalMs ?? DEFAULT_ARCHIVE_INTERVAL_MS);
  const tickMs = Math.max(60_000, input.tickMs ?? DEFAULT_TICK_MS);
  const state = input.state;
  const lastAttemptMs = state?.lastAttemptAt ? Date.parse(state.lastAttemptAt) : Number.NaN;
  const nextArchiveDueMs = Number.isFinite(lastAttemptMs) ? lastAttemptMs + archiveIntervalMs : null;
  const nextArchiveCheckAt = nextArchiveDueMs !== null ? new Date(nextArchiveDueMs).toISOString() : null;
  const archiveDue = nextArchiveDueMs === null || input.now.getTime() >= nextArchiveDueMs;
  const alerts: BackingWatchAlert[] = [];
  const transcribedIds = new Map(BACKING_AUDITS.map((audit) => [audit.id, audit]));
  const latest = BACKING_AUDITS[0] ?? null;
  const latestTranscribed = latest
    ? { id: latest.id, label: latest.label, inventoryDate: latest.inventoryDate, auditReferenceDate: latest.auditReferenceDate }
    : null;
  const archive = state?.archive ?? null;
  // Older reports on the archive are deliberately not all transcribed; only flag
  // entries that are newer than the newest transcribed audit (or whose slug we
  // cannot recognise at all), so an ordinary archive is not permanently "alerting".
  const untranscribed = (archive?.entries ?? []).filter((entry) => {
    const id = auditIdFromSlug(entry.slug);
    if (id === null) return true;
    if (transcribedIds.has(id)) return false;
    return latestTranscribed === null || id > latestTranscribed.id;
  });
  const archiveSlugs = new Set((archive?.entries ?? []).map((entry) => entry.slug));
  const unlisted = BACKING_AUDITS.filter((audit) => {
    const slug = auditSlugForId(audit.id);
    return slug !== null && !archiveSlugs.has(slug);
  }).map((audit) => ({ id: audit.id, label: audit.label }));
  const archiveMatchesTranscribed = archive?.latest ? !untranscribed.some((entry) => entry.slug === archive.latest?.slug) : null;

  if (!state || !state.lastAttemptAt) {
    alerts.push({
      id: 'watch-not-run',
      severity: 'info',
      title: 'Archive watchdog has not run yet',
      message: 'Run `npm run backing:watch` (or start the server with the watchdog enabled) to record a baseline snapshot of the official audit archive and a coverage observation. The CLI `-- --force-archive` option checks the archive immediately; coverage observations are recorded on every pass from the local index without fetching the archive.',
    });
  }
  if (state?.lastError) {
    alerts.push({
      id: 'archive-unreachable',
      severity: 'warning',
      title: 'Official audit archive could not be checked',
      message: `${state.lastError} Last successful check: ${state.lastSuccessAt ?? 'never'}. ${state.consecutiveFailures} consecutive failure(s); the last good snapshot is retained and no figures were changed.`,
    });
  }
  if (state?.lastAttemptAt && !input.backing) {
    alerts.push({
      id: 'coverage-unavailable',
      severity: 'warning',
      title: 'Today’s coverage could not be computed from the index',
      message: state.lastCoverageError ?? 'The local index could not build the backing response; load the full history and retry.',
    });
  }
  const changedSnapshot = state?.snapshots.find((snapshot) => snapshot.change === 'changed' && snapshot.added.length > 0);
  if (changedSnapshot) {
    alerts.push({
      id: 'archive-changed',
      severity: 'info',
      title: 'Audit archive changed',
      message: `The official archive changed on ${changedSnapshot.observedAt.slice(0, 10)}: ${changedSnapshot.added
        .map((entry) => entry.label)
        .join(', ')} appeared. Snapshots only record links and dates — verify the new report by hand and transcribe its figures.`,
    });
  }
  if (untranscribed.length > 0) {
    alerts.push({
      id: 'archive-untranscribed',
      severity: 'warning',
      title: 'Official archive lists an audit that is not transcribed here',
      message: `Kinesis lists ${untranscribed.map((entry) => entry.label).join(', ')} on its archive, but this build has no verified transcription of ${untranscribed.length === 1 ? 'that report' : 'those reports'}. Open the official page, read the figures, add the entry to src/backing/audits.ts and run npm run backing:verify. The watchdog does not OCR or guess figures.`,
    });
  }
  if (unlisted.length > 0 && state?.archive) {
    alerts.push({
      id: 'archive-missing-transcribed',
      severity: 'info',
      title: 'A transcribed audit is no longer linked from the archive',
      message: `${unlisted.map((audit) => audit.label).join(', ')} ${unlisted.length === 1 ? 'is' : 'are'} transcribed here but not present in the latest archive snapshot. Check the official archive; the evidence remains available under /audit/.`,
    });
  }

  if (input.backing) {
    for (const report of input.backing.reports) {
      for (const metal of ['KAU', 'KAG'] as const) {
        const result = report.results[metal];
        if (result.statedPrecision === 'truncated') {
          const statedDecimals = result.statedTokens.includes('.') ? result.statedTokens.split('.')[1]!.length : 0;
          alerts.push({
            id: `stated-precision-${report.id}-${metal}`,
            severity: 'info',
            title: `Precision note: ${metal} printed by truncating the last digit — ${report.label}`,
            message: `Kinesis prints ${result.statedTokens} ${metal} at ledger ${result.statedLedger}; the replay from this index reads ${result.replayedTokens} ${metal}. The printed figure is the replay truncated at ${statedDecimals} decimals (stated − replay = ${result.statedDelta} ${metal}). This last-digit rounding/precision difference is informational only, not a backing shortfall and not a mismatch: it counts as agreement at printed precision, and coverage uses the replay. No stated figure was changed.`,
          });
          continue;
        }
        if (result.statedAgrees) continue;
        alerts.push({
          id: `stated-disagreement-${report.id}-${metal}`,
          severity: 'warning',
          title: `Stated ${metal} circulation disagrees with the replay — ${report.label}`,
          message: `Kinesis prints ${result.statedTokens} ${metal} at ledger ${result.statedLedger}, while the replay from this index reads ${result.replayedTokens} ${metal} (stated − replay = ${result.statedDelta} ${metal}). The difference goes beyond a last-digit truncation at the printed precision. Coverage uses the replay. Treat the printed figure as a discrepancy to check with Kinesis; it was not adjusted here.`,
        });
      }
    }
    for (const metal of ['KAU', 'KAG'] as const) {
      const today = input.backing.latest.againstToday[metal];
      if (Number(today.coveragePct) < coverageFloorPct) {
        alerts.push({
          id: `coverage-${metal}`,
          severity: 'warning',
          title: `${metal} coverage against today’s tokens is below ${coverageFloorPct}%`,
          message: `${today.coveragePct}%: ${today.fine} ${today.fineUnit} of audited metal ÷ ${today.currentCirculation} ${metal} in circulation at ledger ${today.currentAsOfLedger} (${today.currentAsOfTimestamp.slice(0, 10)}). Change since the ${today.label} audit ledger: ${today.tokenChangeSinceAudit} ${metal}. This compares point-in-time audited metal with today’s tokens; it is not a new audit and does not by itself prove metal is missing.`,
        });
      }
    }
    if (latest) {
      const age = daysBetweenUtc(latest.inventoryDate, input.now);
      if (age > staleAfterDays) {
        alerts.push({
          id: 'audit-stale',
          severity: 'warning',
          title: `Latest transcribed audit is ${age} days old`,
          message: `The newest transcribed audit has inventory date ${latest.inventoryDate}, ${age} days ago and beyond the ${staleAfterDays}-day threshold. Check the official archive for a newer report; if one is listed, transcribe and verify it. Age is measured from the inventory date, not the publication date.`,
        });
      }
    }
  }

  return {
    generatedAt: input.now.toISOString(),
    archiveUrl: state?.archiveUrl ?? BACKING_ARCHIVE_URL,
    thresholds: { staleAfterDays, coverageFloorPct, archiveIntervalMs, tickMs },
    nextArchiveCheckAt,
    archiveDue,
    state,
    alerts,
    latestTranscribed,
    archiveMatchesTranscribed,
    untranscribedArchiveEntries: untranscribed,
    unlistedTranscribedAudits: unlisted,
    archiveUrlReachable: state ? (state.lastError ? false : state.lastSuccessAt ? true : null) : null,
  };
}

/** Convenience for the API: read the state file (tolerating a malformed file) and build the view. */
export function loadBackingWatchView(options: {
  stateFile: string;
  db: SignalDb;
  now: Date;
  staleAfterDays?: number;
  coverageFloorPct?: number;
  archiveIntervalMs?: number;
  tickMs?: number;
}): BackingWatchView {
  let state: BackingWatchState | null = null;
  try {
    state = readBackingWatchState(options.stateFile);
  } catch {
    state = null;
  }
  let backing: BackingResponse | null = null;
  try {
    backing = buildBackingResponse(options.db, options.now);
  } catch {
    backing = null;
  }
  return buildBackingWatchView({
    state,
    backing,
    now: options.now,
    staleAfterDays: options.staleAfterDays,
    coverageFloorPct: options.coverageFloorPct,
    archiveIntervalMs: options.archiveIntervalMs,
    tickMs: options.tickMs,
  });
}

/** Config helper used by the server/CLI for environment thresholds. */
export interface WatchThresholds {
  staleAfterDays: number;
  coverageFloorPct: number;
  /** Archive-list check cadence (BACKING_WATCH_INTERVAL_MS; default 7 days). */
  archiveIntervalMs: number;
  /** Loop wake cadence for local coverage observations + due archive checks (BACKING_WATCH_TICK_MS; default 6 hours). */
  tickMs: number;
  disabled: boolean;
}

export function watchThresholdsFromEnv(env: Record<string, string | undefined> = process.env): WatchThresholds {
  const parseEnvNumber = (raw: string | undefined): number | null => {
    if (raw === undefined || raw.trim() === '') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const stale = parseEnvNumber(env.BACKING_WATCH_STALE_DAYS);
  const floor = parseEnvNumber(env.BACKING_WATCH_COVERAGE_FLOOR);
  // BACKING_WATCH_INTERVAL_MS now means the archive-check interval (weekly by default).
  const archiveInterval = parseEnvNumber(env.BACKING_WATCH_INTERVAL_MS);
  // BACKING_WATCH_TICK_MS is how often the loop records the local daily coverage observation / checks due-ness.
  const tick = parseEnvNumber(env.BACKING_WATCH_TICK_MS);
  return {
    staleAfterDays: stale !== null && stale > 0 ? stale : DEFAULT_STALE_AFTER_DAYS,
    coverageFloorPct: floor !== null && floor >= 0 ? floor : DEFAULT_COVERAGE_FLOOR_PCT,
    archiveIntervalMs: archiveInterval !== null && archiveInterval >= 60_000 ? archiveInterval : DEFAULT_ARCHIVE_INTERVAL_MS,
    tickMs: tick !== null && tick >= 60_000 ? tick : DEFAULT_TICK_MS,
    disabled: env.BACKING_WATCH_DISABLED === '1',
  };
}
