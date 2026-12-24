import type { Metal } from '../domain/accounts';

export type FineUnit = 'g' | 'ozt';

export interface BackingQuote {
  page: number;
  label: string;
  quote: string;
}

export interface BackingMetalAudit {
  metal: Metal;
  /** Audited fine metal, as printed in the report. */
  fine: string;
  fineUnit: FineUnit;
  /** "1 KAU = 1 g fine gold" style statement from Kinesis. */
  tokenUnitBasis: string;
  /** Token circulation Kinesis states as of the inventory ledger. */
  statedTokens: string;
  statedLedger: number;
  tokenQuote: BackingQuote;
  fineQuote: BackingQuote;
}

export interface BackingDocumentPage {
  page: number;
  title: string;
  /** Local immutable copy served under /audit/… */
  image: string;
  /** Official page image URL from kinesis.money. */
  officialUrl: string;
  sha256: string;
  /** Optional verbatim excerpt printed on this page (shown under the thumbnail). */
  quote?: string;
}

export interface BackingAudit {
  id: string;
  label: string;
  auditPageUrl: string;
  inventoryDate: string;
  attendance: string;
  auditReferenceDate: string;
  kinesisLetterDate: string;
  auditor: string;
  bvLetterDate: string | null;
  bvReportRef: string | null;
  reserveNote: string;
  vaultLocations?: string[];
  sampledPct?: string;
  holdingsItems?: { gold: number; silver: number; total: number };
  metals: Record<Metal, BackingMetalAudit>;
  documents: BackingDocumentPage[];
}

/**
 * How a letter's printed token figure relates to the replay at the letter's
 * printed number of decimal places:
 * - 'rounded'   — equals round-half-up of the replay (the normal case);
 * - 'truncated' — equals the replay cut off at that precision and is one
 *                 last-digit unit below round-half-up; an informational
 *                 precision note, still counted as agreement;
 * - 'mismatch'  — neither; a genuine stated-figure disagreement.
 */
export type BackingStatedPrecision = 'rounded' | 'truncated' | 'mismatch';

export interface BackingMetalResult {
  metal: Metal;
  fine: string;
  fineUnit: FineUnit;
  tokenUnitBasis: string;
  statedTokens: string;
  statedLedger: number;
  /** Exact seven-decimal circulation replayed from on-chain events up to statedLedger. */
  replayedTokens: string;
  replayedAtLedger: number;
  replayedTimestamp: string;
  /** Classification at the letter's printed precision. See BackingStatedPrecision. */
  statedPrecision: BackingStatedPrecision;
  /** True at printed precision: 'rounded' or the informational 'truncated' case. False only for 'mismatch'. */
  statedAgrees: boolean;
  /** Stated tokens minus the seven-decimal replay, signed (for example "-0.0006000" when the letter prints lower). */
  statedDelta: string;
  /** Audited fine metal divided by replayed tokens at the inventory ledger, percent with 4 decimals. */
  coveragePct: string;
  /** Audited fine metal minus tokens at the ledger (positive = metal above token count). */
  headroomFine: string;
  tokenQuote: BackingQuote;
  fineQuote: BackingQuote;
}

export interface BackingReportResult extends BackingAudit {
  results: Record<Metal, BackingMetalResult>;
}

export interface BackingAgainstToday {
  metal: Metal;
  latestAuditId: string;
  label: string;
  inventoryDate: string;
  fine: string;
  fineUnit: FineUnit;
  /** On-chain circulation now (latest event the index has verified). */
  currentCirculation: string;
  currentAsOfLedger: number;
  currentAsOfTimestamp: string;
  /** Latest audited fine metal divided by today's circulation. Point-in-time metal, current tokens. */
  coveragePct: string;
  /** Current circulation minus tokens at the audit ledger (negative after net redemptions). */
  tokenChangeSinceAudit: string;
  note: string;
}

export interface BackingResponse {
  generatedAt: string;
  archiveUrl: string;
  archiveCheckedAt: string;
  unitBasis: { KAU: string; KAG: string; sourceUrl: string; quote: string };
  reports: BackingReportResult[];
  latest: {
    id: string;
    label: string;
    inventoryDate: string;
    againstToday: Record<Metal, BackingAgainstToday>;
  };
  notes: {
    basis: string;
    limitations: string[];
  };
}

// ---------------------------------------------------------------------------
// Archive watchdog (GET /api/v1/backing/watch)
// ---------------------------------------------------------------------------

export interface BackingArchiveEntry {
  slug: string;
  label: string;
  url: string;
}

export interface BackingArchiveSnapshot {
  observedAt: string;
  fingerprint: string;
  change: 'baseline' | 'changed';
  entries: BackingArchiveEntry[];
  added: BackingArchiveEntry[];
  removed: BackingArchiveEntry[];
}

export interface BackingCoveragePoint {
  date: string;
  generatedAt: string;
  KAU: { currentCirculation: string; coveragePct: string; tokenChangeSinceAudit: string };
  KAG: { currentCirculation: string; coveragePct: string; tokenChangeSinceAudit: string };
}

export interface BackingWatchState {
  version: 1;
  archiveUrl: string;
  firstCheckedAt: string | null;
  lastAttemptAt: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastCoverageError: string | null;
  consecutiveFailures: number;
  checks: number;
  failures: number;
  /** Number of daily coverage observations recorded from the local index (independent of archive checks). */
  coverageUpdates?: number;
  lastCoverageAt?: string | null;
  archive: { fingerprint: string; entries: BackingArchiveEntry[]; latest: BackingArchiveEntry | null } | null;
  snapshots: BackingArchiveSnapshot[];
  coverageHistory: BackingCoveragePoint[];
}

export interface BackingWatchAlert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
}

export interface BackingWatchView {
  generatedAt: string;
  archiveUrl: string;
  thresholds: {
    staleAfterDays: number;
    coverageFloorPct: number;
    /** Archive-list check cadence; coverage observations are recorded on every loop tick and do not fetch the archive. */
    archiveIntervalMs: number;
    /** Server loop wake cadence for recording the daily local coverage point (and checking the archive only when due). */
    tickMs: number;
  };
  /** When the archive is next due, based on the last attempt + archiveIntervalMs. Null before the first run. */
  nextArchiveCheckAt: string | null;
  /** True when the next watchdog pass would fetch the archive (or when it is already overdue). */
  archiveDue: boolean;
  state: BackingWatchState | null;
  alerts: BackingWatchAlert[];
  latestTranscribed: { id: string; label: string; inventoryDate: string; auditReferenceDate: string } | null;
  /** True when the newest entry on the archive is the newest transcribed audit. Null when the archive has not been checked. */
  archiveMatchesTranscribed: boolean | null;
  untranscribedArchiveEntries: BackingArchiveEntry[];
  unlistedTranscribedAudits: Array<{ id: string; label: string }>;
  archiveUrlReachable: boolean | null;
}
