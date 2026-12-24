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
  /** True when the replayed amount agrees with the stated token figure at its printed precision. */
  statedAgrees: boolean;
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
