#!/usr/bin/env node
/**
 * Verify the Backing Verifier end to end against the local index:
 *   - vendored evidence pages exist and match their pinned SHA-256 hashes;
 *   - every stated token amount is reproduced by the on-chain replay at the cited ledger;
 *   - print the coverage table (audit-date and against today).
 *
 *   npm run backing:verify [-- --data-dir <dir> --public <dir>]
 *
 * Exit codes: 0 = evidence hashes match and every stated token figure agrees at
 * printed precision; 2 = evidence hashes match but one or more stated figures
 * disagree with the replay (a printed-figure finding, shown with its delta and
 * never silently adjusted); 1 = an evidence hash check or runtime error failed.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { METALS } from '../src/domain/accounts';
import { openSignalDb } from '../server/signal/db';
import { buildBackingResponse, verifyBackingEvidence } from '../server/backing';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function option(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? path.resolve(args[index + 1] ?? '') : fallback;
}

function main(): void {
  const args = process.argv.slice(2);
  const dataDir = option(args, '--data-dir', process.env.SIGNAL_DATA_DIR || path.join(ROOT, '.signal'));
  const publicDir = option(args, '--public', path.join(ROOT, 'public'));
  const evidence = verifyBackingEvidence(publicDir);
  console.log(`Evidence pages: ${evidence.checkedFiles - evidence.issues.length}/${evidence.checkedFiles} match their pinned SHA-256`);
  for (const issue of evidence.issues) console.error(`  FAIL ${issue}`);

  const db = openSignalDb(path.join(dataDir, 'signals.db'));
  try {
    const report = buildBackingResponse(db);
    console.log(`\nEvidence collected ${report.archiveCheckedAt} · latest audit ${report.latest.label} (inventory ${report.latest.inventoryDate})\n`);
    console.log('Audit      Metal  Fine metal              Stated tokens (ledger)                 Replayed tokens (ledger)               Agree   Coverage   Headroom');
    const mismatches: Array<{ audit: (typeof report.reports)[number]; metal: (typeof METALS)[number]; result: (typeof report.reports)[number]['results']['KAU'] }> = [];
    for (const audit of report.reports) {
      for (const metal of METALS) {
        const result = audit.results[metal];
        if (!result.statedAgrees) mismatches.push({ audit, metal, result });
        const headroom = `${Number(result.headroomFine) >= 0 ? '+' : ''}${result.headroomFine}`;
        console.log(
          `${audit.id.padEnd(10)} ${metal.padEnd(6)} ${`${result.fine} ${result.fineUnit}`.padEnd(22)} ${`${result.statedTokens} (${result.statedLedger})`.padEnd(38)} ${`${result.replayedTokens} (${result.replayedAtLedger})`.padEnd(38)} ${result.statedAgrees ? 'yes' : 'NO '}     ${result.coveragePct}%   ${headroom} ${result.fineUnit}${result.statedAgrees ? '' : `   stated − replay = ${result.statedDelta} ${metal}`}`,
        );
      }
    }
    console.log('\nAgainst today’s on-chain circulation (latest audited metal ÷ today’s tokens):');
    for (const metal of METALS) {
      const today = report.latest.againstToday[metal];
      console.log(`  ${metal}: ${today.coveragePct}% · ${today.fine} ${today.fineUnit} vs ${today.currentCirculation} ${metal} at ledger ${today.currentAsOfLedger} · change since audit ${today.tokenChangeSinceAudit} ${metal}`);
    }
    if (!evidence.ok) {
      console.error('\nBACKING VERIFY FAILED: vendored evidence hash check failed.');
      process.exitCode = 1;
    } else if (mismatches.length > 0) {
      console.error(
        `\nBACKING VERIFY FINDING (exit 2): ${evidence.checkedFiles}/${evidence.checkedFiles} evidence hashes match, but ${mismatches.length} of ${report.reports.length * METALS.length} stated token figures disagree with the on-chain replay at printed precision:`,
      );
      for (const { audit, metal, result } of mismatches) {
        console.error(`  ${audit.label} ${metal}: letter ${result.statedTokens} vs replay ${result.replayedTokens} at ledger ${result.statedLedger} → stated − replay = ${result.statedDelta} ${metal}. Coverage uses the replay.`);
      }
      console.error('This is recorded as a printed-figure discrepancy to check with Kinesis; it was not adjusted. See docs/BACKING_VERIFY.md.');
      process.exitCode = 2;
    } else {
      console.log('\nBACKING VERIFY PASSED: evidence hashes match and every stated token figure agrees with the on-chain replay.');
    }
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
}
