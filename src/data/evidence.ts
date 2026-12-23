import type { CoreAccounts, Metal } from '../domain/accounts';
import type { HorizonSnapshot } from './horizon';
import { parseAmountToStroops } from '../domain/money';

export const EVIDENCE_SCHEMA_VERSION = 1;

export interface EvidenceDifference {
  field: string;
  horizon: string;
  independent: string;
}

export interface EvidenceAmounts {
  minted: string;
  redeemed: string;
  circulation: string;
}

export interface EvidenceEvent {
  index: number;
  ledger: number;
  timestamp: string;
  pagingToken: string;
  operationId: string;
  transactionHash: string;
  kind: 'mint' | 'redemption';
  operationType: 'create_account' | 'payment';
  amount: string;
  amountStroops: string;
  sourceAccount: string;
  destinationAccount: string;
  mintedAfter: string;
  redeemedAfter: string;
  circulationAfter: string;
}

export interface EvidenceSnapshot {
  id: string;
  label: string;
  ledger: number;
  timestamp: string;
  independent: EvidenceAmounts;
  horizon: EvidenceAmounts & { lastLedger: number; timestamp: string };
  comparison: { matches: boolean; differences: EvidenceDifference[] };
  counts: {
    mintEvents: number;
    redemptionEvents: number;
    mintCreateAccountEvents: number;
    mintPaymentEvents: number;
  };
  eventWindow: { limit: number; returned: number; totalEventsAtLedger: number };
  events: EvidenceEvent[];
}

export interface EvidenceDiagnosticSummary {
  code: string;
  count: number;
  samplePagingTokens: string[];
  message: string;
}

export interface MetalEvidence {
  schemaVersion: number;
  generatedAt: string;
  generator: string;
  metal: Metal;
  network: {
    name: string;
    horizonUrl: string;
    networkPassphrase: string;
    horizonVersion: string | null;
    coreVersion: string | null;
  };
  accounts: CoreAccounts;
  scan: {
    startedAt: string;
    finishedAt: string;
    pages: number;
    operationsReturned: number;
    successfulOperationsScanned: number;
    lastLedgerObserved: number;
    fromPagingToken: string | null;
    toPagingToken: string | null;
    diagnostics: EvidenceDiagnosticSummary[];
  };
  snapshots: EvidenceSnapshot[];
}

export interface EvidenceManifest {
  schemaVersion: number;
  generatedAt: string;
  generator: string;
  metals: Partial<Record<Metal, { file: string; snapshots: Array<{ id: string; label: string; ledger: number }> }>>;
}

export interface EvidenceComparison {
  status: 'match' | 'mismatch';
  differences: EvidenceDifference[];
}

export function isEvidenceManifest(value: unknown): value is EvidenceManifest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<EvidenceManifest>;
  return candidate.schemaVersion === EVIDENCE_SCHEMA_VERSION && typeof candidate.generatedAt === 'string' && typeof candidate.metals === 'object' && candidate.metals !== null;
}

export function isMetalEvidence(value: unknown): value is MetalEvidence {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<MetalEvidence>;
  return candidate.schemaVersion === EVIDENCE_SCHEMA_VERSION && typeof candidate.generatedAt === 'string' && typeof candidate.metal === 'string' && Array.isArray(candidate.snapshots);
}

/** Compare the snapshot just read from Horizon with the bundled independent result. */
export function compareIndependent(snapshot: HorizonSnapshot, evidence: EvidenceSnapshot): EvidenceComparison {
  const differences: EvidenceDifference[] = [];
  if (snapshot.lastLedger !== evidence.ledger) {
    differences.push({ field: 'Last qualifying ledger', horizon: String(snapshot.lastLedger), independent: String(evidence.ledger) });
  }
  if (snapshot.lastLedgerTimestamp !== evidence.timestamp) {
    differences.push({ field: 'Timestamp', horizon: snapshot.lastLedgerTimestamp, independent: evidence.timestamp });
  }
  const amounts: Array<[string, bigint, string]> = [
    ['Minted', snapshot.mintedStroops, evidence.independent.minted],
    ['Redeemed', snapshot.redeemedStroops, evidence.independent.redeemed],
    ['Circulation', snapshot.circulationStroops, evidence.independent.circulation],
  ];
  for (const [field, actual, expectedText] of amounts) {
    let expected: bigint;
    try {
      expected = parseAmountToStroops(expectedText);
    } catch {
      differences.push({ field, horizon: actual.toString(), independent: `invalid proof value ${JSON.stringify(expectedText)}` });
      continue;
    }
    if (actual !== expected) differences.push({ field, horizon: actual.toString(), independent: expected.toString() });
  }
  return { status: differences.length === 0 ? 'match' : 'mismatch', differences };
}

/** The official endpoint returns the last qualifying event at or before the ledger requested. */
export function sameSnapshotEvent(snapshot: HorizonSnapshot, evidence: EvidenceSnapshot): boolean {
  return snapshot.lastLedger === evidence.ledger;
}
