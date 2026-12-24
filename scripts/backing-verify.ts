#!/usr/bin/env node
/**
 * Verify the Backing Verifier end to end against the local index:
 *   - vendored evidence pages exist and match their pinned SHA-256 hashes;
 *   - every stated token amount is reproduced by the on-chain replay at the cited ledger;
 *   - print the coverage table (audit-date and against today).
 *
 *   npm run backing:verify [-- --data-dir <dir> --public <dir>]
 *
 * Exits non-zero if any evidence file or replayed token figure fails.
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
    let allAgree = true;
    for (const audit of report.reports) {
      for (const metal of METALS) {
        const result = audit.results[metal];
        allAgree &&= result.statedAgrees;
        console.log(
          `${audit.id.padEnd(10)} ${metal.padEnd(6)} ${`${result.fine} ${result.fineUnit}`.padEnd(22)} ${`${result.statedTokens} (${result.statedLedger})`.padEnd(38)} ${`${result.replayedTokens} (${result.replayedAtLedger})`.padEnd(38)} ${result.statedAgrees ? 'yes' : 'NO '}     ${result.coveragePct}%   +${result.headroomFine} ${result.fineUnit}`,
        );
      }
    }
    console.log('\nAgainst today’s on-chain circulation (latest audited metal ÷ today’s tokens):');
    for (const metal of METALS) {
      const today = report.latest.againstToday[metal];
      console.log(`  ${metal}: ${today.coveragePct}% · ${today.fine} ${today.fineUnit} vs ${today.currentCirculation} ${metal} at ledger ${today.currentAsOfLedger} · change since audit ${today.tokenChangeSinceAudit} ${metal}`);
    }
    if (!allAgree || !evidence.ok) {
      console.error('\nBACKING VERIFY FAILED');
      process.exitCode = 1;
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
