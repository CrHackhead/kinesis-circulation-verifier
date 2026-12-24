/**
 * Backing verifier: compares the audited fine-metal weights published by
 * Kinesis/Bureau Veritas with this project's independent replay of on-chain
 * circulation at the exact inventory ledgers Kinesis cites.
 *
 * The metal figures are point-in-time and transcribed from the official page
 * images (src/backing/audits.ts). The token figures are recomputed from the
 * local index — never taken from Kinesis's letter — and checked against the
 * stated amount at its printed precision.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { METALS, type Metal } from '../src/domain/accounts';
import { parseAmountToStroops, stroopsToDecimal } from '../src/domain/money';
import {
  BACKING_ARCHIVE_CHECKED_AT,
  BACKING_ARCHIVE_URL,
  BACKING_AUDITS,
  BACKING_UNIT_BASIS_QUOTE,
  BACKING_UNIT_BASIS_URL,
} from '../src/backing/audits';
import type {
  BackingAgainstToday,
  BackingMetalResult,
  BackingReportResult,
  BackingResponse,
  BackingStatedPrecision,
} from '../src/backing/types';
import type { SignalDb } from './signal/db';

interface EventRow {
  ledger: number;
  timestamp: string;
  circulation_after: string;
}

function lastEventAtOrBeforeLedger(db: SignalDb, metal: Metal, ledger: number): EventRow | null {
  const row = db
    .prepare('SELECT ledger, timestamp, circulation_after FROM events WHERE metal = ? AND ledger <= ? ORDER BY chain_key DESC LIMIT 1')
    .get(metal, ledger) as EventRow | undefined;
  return row ?? null;
}

function lastEvent(db: SignalDb, metal: Metal): EventRow | null {
  const row = db
    .prepare('SELECT ledger, timestamp, circulation_after FROM events WHERE metal = ? ORDER BY chain_key DESC LIMIT 1')
    .get(metal) as EventRow | undefined;
  return row ?? null;
}

function digitsAfterPoint(text: string): number {
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * Compare Kinesis's printed figure with the replay at the letter's printed
 * number of decimals. Normal round-half-up is 'rounded'; if the printed figure
 * instead equals the replay cut off at that precision and sits one last-digit
 * unit below round-half-up, it is 'truncated' — an informational precision
 * note, still counted as agreement. Anything else is a real 'mismatch'.
 */
export function statedPrecisionOf(stated: string, replayed: string): BackingStatedPrecision {
  const statedClean = stated.replace(/,/g, '').trim();
  const decimals = digitsAfterPoint(statedClean);
  if (decimals > 7) throw new Error(`Stated token precision exceeds 7 decimals: ${stated}`);
  const statedStroops = parseAmountToStroops(statedClean);
  const replayedStroops = parseAmountToStroops(replayed);
  const factor = 10n ** BigInt(7 - decimals);
  const rounded = ((replayedStroops + factor / 2n) / factor) * factor;
  if (rounded === statedStroops) return 'rounded';
  const truncated = (replayedStroops / factor) * factor;
  if (truncated === statedStroops) return 'truncated';
  return 'mismatch';
}

/**
 * True when the printed figure agrees with the replay at its printed precision:
 * ordinary round-half-up, or the last-digit truncation case that the UI/API
 * reports as an informational precision note. False only for 'mismatch'.
 */
export function statedAgreesWithReplay(stated: string, replayed: string): boolean {
  return statedPrecisionOf(stated, replayed) !== 'mismatch';
}

/**
 * Audited fine metal ÷ on-chain tokens, as a percent string with 4 decimals
 * (for example "100.0779"). Both inputs are exact fixed-point strings with
 * the same 7-decimal scale; the result is rounded half-up.
 */
export function coveragePercent(fine: string, tokens: string): string {
  const fineStroops = parseAmountToStroops(fine.replace(/,/g, '').trim());
  const tokenStroops = parseAmountToStroops(tokens.replace(/,/g, '').trim());
  if (tokenStroops <= 0n) return '0.0000';
  const scaled = (fineStroops * 1_000_000n + tokenStroops / 2n) / tokenStroops;
  return `${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`;
}

/** Signed fine-metal difference, in the metal's unit (g for KAU, ozt for KAG), 7 decimals. */
export function headroomFine(fine: string, tokens: string): string {
  const difference = parseAmountToStroops(fine.replace(/,/g, '').trim()) - parseAmountToStroops(tokens.replace(/,/g, '').trim());
  return difference < 0n ? `-${stroopsToDecimal(-difference)}` : stroopsToDecimal(difference);
}

function buildMetalResult(db: SignalDb, reportId: string, metal: Metal): { result: BackingMetalResult; audit: (typeof BACKING_AUDITS)[number] } {
  const audit = BACKING_AUDITS.find((entry) => entry.id === reportId);
  if (!audit) throw new Error(`Unknown audit ${reportId}.`);
  const spec = audit.metals[metal];
  const event = lastEventAtOrBeforeLedger(db, metal, spec.statedLedger);
  if (!event) {
    throw new Error(`${audit.label} ${metal}: the local index has no event at or before ledger ${spec.statedLedger}; load the full history first.`);
  }
  const replayedTokens = stroopsToDecimal(parseAmountToStroops(event.circulation_after));
  const statedDeltaStroops = parseAmountToStroops(spec.statedTokens) - parseAmountToStroops(replayedTokens);
  const statedDelta =
    statedDeltaStroops < 0n ? `-${stroopsToDecimal(-statedDeltaStroops)}` : stroopsToDecimal(statedDeltaStroops);
  const statedPrecision = statedPrecisionOf(spec.statedTokens, replayedTokens);
  return {
    audit,
    result: {
      metal,
      fine: spec.fine,
      fineUnit: spec.fineUnit,
      tokenUnitBasis: spec.tokenUnitBasis,
      statedTokens: spec.statedTokens,
      statedLedger: spec.statedLedger,
      replayedTokens,
      replayedAtLedger: event.ledger,
      replayedTimestamp: event.timestamp,
      statedPrecision,
      statedAgrees: statedPrecision !== 'mismatch',
      statedDelta,
      coveragePct: coveragePercent(spec.fine, replayedTokens),
      headroomFine: headroomFine(spec.fine, replayedTokens),
      tokenQuote: spec.tokenQuote,
      fineQuote: spec.fineQuote,
    },
  };
}

export function buildBackingResponse(db: SignalDb, generatedAt: Date = new Date()): BackingResponse {
  const reports: BackingReportResult[] = BACKING_AUDITS.map((audit) => {
    const results = Object.fromEntries(
      METALS.map((metal) => [metal, buildMetalResult(db, audit.id, metal)]),
    );
    return {
      ...audit,
      results: {
        KAU: (results.KAU as ReturnType<typeof buildMetalResult>).result,
        KAG: (results.KAG as ReturnType<typeof buildMetalResult>).result,
      },
    };
  });

  const latestReport = reports[0];
  if (!latestReport) throw new Error('No backing audits are configured.');
  const latestAudit = BACKING_AUDITS[0];

  const againstToday = Object.fromEntries(
    METALS.map((metal) => {
      const latestResult = latestReport.results[metal];
      const current = lastEvent(db, metal);
      if (!current) throw new Error(`${metal}: no indexed events available for current circulation.`);
      const currentStroops = parseAmountToStroops(current.circulation_after);
      const auditTokensStroops = parseAmountToStroops(latestResult.replayedTokens);
      const change = currentStroops - auditTokensStroops;
      const changeText = change < 0n ? `-${stroopsToDecimal(-change)}` : stroopsToDecimal(change);
      const note =
        change > 0n
          ? `${stroopsToDecimal(change)} ${metal} have been issued since the audit ledger. Those tokens are not covered by a published independent count yet; latest audited metal ÷ today's circulation is a point-in-time coverage, not a new audit.`
          : change < 0n
            ? `Circulation is down by ${stroopsToDecimal(-change)} ${metal} (net redemptions) since the audit ledger. Today's ratio reuses the audit-date metal figure, not a fresh count of current vault holdings.`
            : 'Circulation is unchanged since the audit ledger. Today\'s ratio reuses the audit-date metal figure, not a fresh count of current vault holdings.';
      const entry: BackingAgainstToday = {
        metal,
        latestAuditId: latestAudit?.id ?? latestReport.id,
        label: latestReport.label,
        inventoryDate: latestReport.inventoryDate,
        fine: latestResult.fine,
        fineUnit: latestResult.fineUnit,
        currentCirculation: current.circulation_after,
        currentAsOfLedger: current.ledger,
        currentAsOfTimestamp: current.timestamp,
        coveragePct: coveragePercent(latestResult.fine, current.circulation_after),
        tokenChangeSinceAudit: changeText,
        note,
      };
      return [metal, entry];
    }),
  ) as Record<Metal, BackingAgainstToday>;

  return {
    generatedAt: generatedAt.toISOString(),
    archiveUrl: BACKING_ARCHIVE_URL,
    archiveCheckedAt: BACKING_ARCHIVE_CHECKED_AT,
    unitBasis: {
      KAU: '1 KAU = 1 gram of fine gold',
      KAG: '1 KAG = 1 troy ounce of fine silver',
      sourceUrl: BACKING_UNIT_BASIS_URL,
      quote: BACKING_UNIT_BASIS_QUOTE,
    },
    reports,
    latest: {
      id: latestReport.id,
      label: latestReport.label,
      inventoryDate: latestReport.inventoryDate,
      againstToday,
    },
    notes: {
      basis:
        'Coverage = audited fine metal ÷ KAU/KAG in circulation at the inventory ledger Kinesis cites. Kinesis’s stated token figure and the exact circulation replayed from on-chain events by this project’s index are both shown; the replayed figure is not an input copied from Kinesis.',
      limitations: [
        'Point-in-time metal. The weights are what Bureau Veritas reported at the inventory/audit dates, not a live vault balance. The “against today” ratio divides that latest audited metal by today’s on-chain circulation; it is not a new audit.',
        `Reserve bars are included. ${latestReport.reserveNote} Coverage at the audit ledger is therefore slightly above 100%.`,
        'Two dates per report. Kinesis compares token circulation at the inventory-report date and ledger; the Bureau Veritas letter’s Audit Reference Date is a few days later. Both dates are shown.',
        'What this does not verify: that every vault, bar, insurance policy or redemption claim is valid, or that non-core addresses are external. Bureau Veritas weighed a sample of at least 5% of total weight and compared records; bar-level lists are not included in the pages transcribed here.',
        'Transcription. Figures are transcribed from the official page images (vendored copies with SHA-256 pinned here). The official audit page is linked on every report; report any discrepancy.',
        `Archive check date ${BACKING_ARCHIVE_CHECKED_AT}: the latest audit listed on Kinesis’s audit archive was ${latestReport.label} (inventory ${latestReport.inventoryDate}). Later audits will be added when published; the watchdog on the Backing page monitors the archive for changes.`,
      ],
    },
  };
}

export interface BackingEvidenceCheck {
  ok: boolean;
  checkedFiles: number;
  issues: string[];
}

/**
 * Check that the vendored evidence pages exist and match the SHA-256 pinned in
 * src/backing/audits.ts. Run as part of `npm run backing:verify`.
 */
export function verifyBackingEvidence(publicDir: string): BackingEvidenceCheck {
  const issues: string[] = [];
  let checkedFiles = 0;
  for (const audit of BACKING_AUDITS) {
    for (const document of audit.documents) {
      const relative = document.image.replace(/^\//, '');
      const file = path.join(publicDir, relative);
      checkedFiles += 1;
      if (!existsSync(file)) {
        issues.push(`${audit.id} page ${document.page}: missing local evidence file ${relative}`);
        continue;
      }
      const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
      if (digest !== document.sha256) {
        issues.push(`${audit.id} page ${document.page}: sha256 mismatch (expected ${document.sha256}, found ${digest})`);
      }
    }
  }
  return { ok: issues.length === 0, checkedFiles, issues };
}
