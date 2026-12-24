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
export const DEFAULT_WATCH_INTERVAL_MS = 6 * 60 * 60 * 1000;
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
  /** When supplied, a daily coverage point is recorded from the local index. */
  db?: SignalDb;
  /** Fail before making a network request (used by callers that only want thresholds/state). */
  skipFetch?: boolean;
}

export interface BackingWatchCheckResult {
  ok: boolean;
  state: BackingWatchState;
  archiveChanged: boolean;
  /** Error from the archive fetch, if this attempt failed. The previous good snapshot is retained. */
  error: string | null;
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
 * One watchdog pass. Fetches the official archive, records a snapshot only
 * when the fingerprint of its dated audit links changes, and optionally
 * records/refreshes today's coverage observation. A fetch error never erases
 * the last good archive/snapshots; it increments consecutiveFailures and sets
 * lastError, which the view surfaces as an alert.
 */
export async function runBackingWatchCheck(options: BackingWatchCheckOptions): Promise<BackingWatchCheckResult> {
  const archiveUrl = options.archiveUrl ?? BACKING_ARCHIVE_URL;
  const stateFile = options.stateFile;
  const now = options.now ?? (() => new Date());
  const nowDate = now();
  const nowIso = nowDate.toISOString();
  let state: BackingWatchState;
  try {
    state = readBackingWatchState(stateFile) ?? emptyWatchState(archiveUrl);
  } catch {
    state = emptyWatchState(archiveUrl);
  }
  state.archiveUrl = archiveUrl;
  state.checks += 1;
  state.lastAttemptAt = nowIso;

  let entries: BackingArchiveEntry[] | null = null;
  let fetchError: string | null = null;
  if (options.skipFetch) {
    fetchError = 'Archive fetch was skipped for this check.';
  } else {
    try {
      entries = await fetchAuditArchive(options.fetchImpl ?? globalThis.fetch, archiveUrl);
    } catch (error) {
      fetchError = error instanceof Error ? error.message : String(error);
    }
  }

  let archiveChanged = false;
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
    state.lastError = fetchError ?? 'Unknown archive fetch error.';
    state.failures += 1;
    state.consecutiveFailures += 1;
  }

  if (options.db) {
    try {
      const backing = buildBackingResponse(options.db, nowDate);
      const point = coveragePointFrom(backing, nowIso);
      state.coverageHistory = [...state.coverageHistory.filter((existing) => existing.date !== point.date), point]
        .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
        .slice(-MAX_COVERAGE_POINTS);
      state.lastCoverageError = null;
    } catch (error) {
      state.lastCoverageError = error instanceof Error ? error.message : String(error);
    }
  }

  writeBackingWatchState(stateFile, state);
  return { ok: entries !== null, state, archiveChanged, error: entries !== null ? null : state.lastError };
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
}

/**
 * Turn watchdog state + the current backing response into alerts. Pure: tests
 * can feed any date, coverage or archive snapshot to exercise thresholds.
 */
export function buildBackingWatchView(input: BuildWatchViewInput): BackingWatchView {
  const staleAfterDays = input.staleAfterDays ?? DEFAULT_STALE_AFTER_DAYS;
  const coverageFloorPct = input.coverageFloorPct ?? DEFAULT_COVERAGE_FLOOR_PCT;
  const state = input.state;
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
      message: 'Run `npm run backing:watch` (or start the server with the watchdog enabled) to record a baseline snapshot of the official audit archive and a coverage observation.',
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
        if (result.statedAgrees) continue;
        alerts.push({
          id: `stated-disagreement-${report.id}-${metal}`,
          severity: 'warning',
          title: `Stated ${metal} circulation differs from the replay — ${report.label}`,
          message: `Kinesis prints ${result.statedTokens} ${metal} at ledger ${result.statedLedger}, while the replay from this index reads ${result.replayedTokens} ${metal} (stated − replay = ${result.statedDelta} ${metal}). Coverage uses the replay. Treat the printed figure as a discrepancy to check with Kinesis; it was not adjusted here.`,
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
    thresholds: { staleAfterDays, coverageFloorPct },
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
  });
}

/** Config helper used by the server/CLI for environment thresholds. */
export function watchThresholdsFromEnv(env: Record<string, string | undefined> = process.env): {
  staleAfterDays: number;
  coverageFloorPct: number;
  intervalMs: number;
  disabled: boolean;
} {
  const parseEnvNumber = (raw: string | undefined): number | null => {
    if (raw === undefined || raw.trim() === '') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const stale = parseEnvNumber(env.BACKING_WATCH_STALE_DAYS);
  const floor = parseEnvNumber(env.BACKING_WATCH_COVERAGE_FLOOR);
  const interval = parseEnvNumber(env.BACKING_WATCH_INTERVAL_MS);
  return {
    staleAfterDays: stale !== null && stale > 0 ? stale : DEFAULT_STALE_AFTER_DAYS,
    coverageFloorPct: floor !== null && floor >= 0 ? floor : DEFAULT_COVERAGE_FLOOR_PCT,
    intervalMs: interval !== null && interval >= 60_000 ? interval : DEFAULT_WATCH_INTERVAL_MS,
    disabled: env.BACKING_WATCH_DISABLED === '1',
  };
}
