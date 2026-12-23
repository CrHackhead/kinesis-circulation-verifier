#!/usr/bin/env node
/**
 * Independent KAU/KAG circulation reproducer.
 *
 * It walks every successful Horizon operation up to an official latest-event
 * anchor, applies Kinesis's native mint/redemption rule in integer stroops,
 * and compares the result with Horizon's own snapshot at the audit and latest
 * ledgers. No Horizon circulation total is used in the reconstruction.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIT_2026_LABEL,
  isMetal,
  METAL_CONFIG,
  METALS,
  type Metal,
} from '../src/domain/accounts';
import {
  CirculationAccumulator,
  ledgerFromPagingToken,
  type CirculationEvent,
} from '../src/domain/ledger';
import {
  formatLedger,
  formatStroops,
  stroopsToDecimal,
} from '../src/domain/money';
import { fetchOperationsPage, HorizonClient, type HorizonSnapshot } from '../src/data/horizon';
import {
  EVIDENCE_SCHEMA_VERSION,
  type EvidenceAmounts,
  type EvidenceDifference,
  type EvidenceEvent,
  type EvidenceManifest,
  type EvidenceSnapshot,
  type MetalEvidence,
} from '../src/data/evidence';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const GENERATOR = 'kinesis-circulation-verifier/0.1.0';

interface CliOptions {
  metals: Metal[];
  outDir: string;
  evidenceOut: string | null;
  eventsOut: string | null;
  previewEvents: number;
  extraLedgers: number[];
  help: boolean;
}

function usage(): string {
  return `Kinesis circulation verifier

Usage:
  npm run verify -- [options]

Options:
  --metal <KAU|KAG|both>       Metals to verify (default: both)
  --out <directory>            Recompute report directory (default: artifacts)
  --evidence-out <directory>   Also write the small UI proof bundle (manifest.json + <metal>.json)
  --events-out <directory>     Also write a full qualifying-events CSV per metal
  --preview-events <n>         Recent events embedded in each proof snapshot (default: 10, max: 100)
  --extra-ledger <number>      Also verify this ledger; may be repeated or comma-separated
  --help                       Show this help

Example:
  npm run verify -- --metal both --evidence-out public/evidence --events-out artifacts

The reconstruction starts at the first successful operation and is compared with
Horizon's /coin_in_circulation/ledger/{sequence}. Only GET requests are made.`;
}

function parsePositiveInteger(value: string, flag: string): number {
  if (!/^\d+$/.test(value)) throw new Error(`${flag} expects a positive integer, received ${JSON.stringify(value)}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${flag} expects a positive integer.`);
  return parsed;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    metals: [...METALS],
    outDir: path.join(PROJECT_ROOT, 'artifacts'),
    evidenceOut: null,
    eventsOut: null,
    previewEvents: 10,
    extraLedgers: [],
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    const flag = raw.split('=')[0]!;
    const inline = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1) : null;
    const value = (): string => {
      if (inline !== null) return inline;
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} requires a value.`);
      return next;
    };
    switch (flag) {
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--metal': {
        const requested = value().split(',').map((entry) => entry.trim().toUpperCase());
        if (requested.length === 1 && (requested[0] === 'BOTH' || requested[0] === 'ALL')) {
          options.metals = [...METALS];
        } else {
          const unique = [...new Set(requested)];
          if (unique.length === 0 || !unique.every(isMetal)) throw new Error('--metal expects KAU, KAG, or both.');
          options.metals = unique;
        }
        break;
      }
      case '--out':
        options.outDir = path.resolve(value());
        break;
      case '--evidence-out':
        options.evidenceOut = path.resolve(value());
        break;
      case '--events-out':
        options.eventsOut = path.resolve(value());
        break;
      case '--preview-events': {
        const parsed = parsePositiveInteger(value(), '--preview-events');
        if (parsed > 100) throw new Error('--preview-events cannot exceed 100.');
        options.previewEvents = parsed;
        break;
      }
      case '--extra-ledger':
        for (const entry of value().split(',')) {
          const parsed = parsePositiveInteger(entry.trim(), '--extra-ledger');
          if (parsed > 4_294_967_295) throw new Error('--extra-ledger must be a uint32 ledger number.');
          options.extraLedgers.push(parsed);
        }
        break;
      default:
        throw new Error(`Unknown option: ${raw}. Use --help for usage.`);
    }
  }
  return options;
}

function eventToEvidence(event: CirculationEvent): EvidenceEvent {
  return {
    index: event.index,
    ledger: event.ledger,
    timestamp: event.timestamp,
    pagingToken: event.pagingToken,
    operationId: event.operationId,
    transactionHash: event.transactionHash,
    kind: event.kind,
    operationType: event.operationType,
    amount: stroopsToDecimal(event.amountStroops),
    amountStroops: event.amountStroops.toString(),
    sourceAccount: event.sourceAccount,
    destinationAccount: event.destinationAccount,
    mintedAfter: stroopsToDecimal(event.mintedAfterStroops),
    redeemedAfter: stroopsToDecimal(event.redeemedAfterStroops),
    circulationAfter: stroopsToDecimal(event.circulationAfterStroops),
  };
}

function amountsFromSnapshot(snapshot: HorizonSnapshot): EvidenceAmounts {
  return {
    minted: stroopsToDecimal(snapshot.mintedStroops),
    redeemed: stroopsToDecimal(snapshot.redeemedStroops),
    circulation: stroopsToDecimal(snapshot.circulationStroops),
  };
}

async function buildSnapshotEvidence(
  metal: Metal,
  id: string,
  label: string,
  event: CirculationEvent,
  accumulator: CirculationAccumulator,
  client: HorizonClient,
  previewEvents: number,
  signal?: AbortSignal,
): Promise<EvidenceSnapshot> {
  const official = await client.snapshotAtLedger(metal, event.ledger, signal);
  const independent = {
    minted: stroopsToDecimal(event.mintedAfterStroops),
    redeemed: stroopsToDecimal(event.redeemedAfterStroops),
    circulation: stroopsToDecimal(event.circulationAfterStroops),
  };
  const differences: EvidenceDifference[] = [];
  let horizon: EvidenceSnapshot['horizon'];

  if (!official.available) {
    differences.push({ field: 'Horizon snapshot', horizon: 'unavailable', independent: 'available' });
    horizon = { ...independent, lastLedger: 0, timestamp: '' };
  } else {
    horizon = {
      ...amountsFromSnapshot(official),
      lastLedger: official.lastLedger,
      timestamp: official.lastLedgerTimestamp,
    };
    if (official.lastLedger !== event.ledger) {
      differences.push({ field: 'Last qualifying ledger', horizon: String(official.lastLedger), independent: String(event.ledger) });
    }
    if (official.lastLedgerTimestamp !== event.timestamp) {
      differences.push({ field: 'Timestamp', horizon: official.lastLedgerTimestamp, independent: event.timestamp });
    }
    if (official.mintedStroops !== event.mintedAfterStroops) {
      differences.push({ field: 'Minted', horizon: official.mintedStroops.toString(), independent: event.mintedAfterStroops.toString() });
    }
    if (official.redeemedStroops !== event.redeemedAfterStroops) {
      differences.push({ field: 'Redeemed', horizon: official.redeemedStroops.toString(), independent: event.redeemedAfterStroops.toString() });
    }
    if (official.circulationStroops !== event.circulationAfterStroops) {
      differences.push({ field: 'Circulation', horizon: official.circulationStroops.toString(), independent: event.circulationAfterStroops.toString() });
    }
  }

  const throughEvent = accumulator.events.slice(0, event.index);
  let mintEvents = 0;
  let redemptionEvents = 0;
  let mintCreateAccountEvents = 0;
  let mintPaymentEvents = 0;
  for (const item of throughEvent) {
    if (item.kind === 'mint') {
      mintEvents += 1;
      if (item.operationType === 'create_account') mintCreateAccountEvents += 1;
      else mintPaymentEvents += 1;
    } else {
      redemptionEvents += 1;
    }
  }

  const tail = throughEvent.slice(Math.max(0, throughEvent.length - previewEvents));
  return {
    id,
    label,
    ledger: event.ledger,
    timestamp: event.timestamp,
    independent,
    horizon,
    comparison: { matches: differences.length === 0, differences },
    counts: { mintEvents, redemptionEvents, mintCreateAccountEvents, mintPaymentEvents },
    eventWindow: { limit: previewEvents, returned: tail.length, totalEventsAtLedger: event.index },
    events: tail.map(eventToEvidence),
  };
}

async function horizonRootMeta(horizonUrl: string): Promise<{ horizonVersion: string | null; coreVersion: string | null }> {
  try {
    const response = await fetch(`${horizonUrl}/`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { horizonVersion: null, coreVersion: null };
    const payload = (await response.json()) as { horizon_version?: unknown; core_version?: unknown };
    return {
      horizonVersion: typeof payload.horizon_version === 'string' ? payload.horizon_version : null,
      coreVersion: typeof payload.core_version === 'string' ? payload.core_version : null,
    };
  } catch {
    return { horizonVersion: null, coreVersion: null };
  }
}

interface ScanOutcome {
  pages: number;
  operationsReturned: number;
  successfulOperationsScanned: number;
  failedOperationsScanned: number;
  lastLedgerObserved: number;
  fromPagingToken: string | null;
  toPagingToken: string | null;
  operationTypeCounts: Record<string, number>;
}

interface MetalRun {
  evidence: MetalEvidence;
  events: CirculationEvent[];
  scan: ScanOutcome;
  allMatch: boolean;
  diagnosticCount: number;
}

async function runMetal(metal: Metal, options: CliOptions): Promise<MetalRun> {
  const config = METAL_CONFIG[metal];
  const tag = `[${metal}]`;
  const client = new HorizonClient({ mode: 'direct' });
  const startedAt = new Date().toISOString();
  const started = Date.now();

  const [rootMeta, latest] = await Promise.all([horizonRootMeta(config.horizonUrl), client.latest(metal)]);
  if (!latest.snapshot) throw new Error(`${metal}: Horizon has no latest circulation snapshot to anchor the scan.`);
  const anchor = latest.snapshot;
  if (anchor.lastLedger < config.auditLedger) {
    throw new Error(`${metal}: the audit ledger ${config.auditLedger} is later than the current Horizon anchor ${anchor.lastLedger}.`);
  }
  console.log(`${tag} anchor ledger ${formatLedger(anchor.lastLedger)} · ${anchor.lastLedgerTimestamp}`);
  console.log(`${tag} walking raw operations (this reads history; audit totals are not used as inputs)`);

  const accumulator = new CirculationAccumulator(config.accounts, { collectEvents: true });
  const scan: ScanOutcome = {
    pages: 0,
    operationsReturned: 0,
    successfulOperationsScanned: 0,
    failedOperationsScanned: 0,
    lastLedgerObserved: 0,
    fromPagingToken: null,
    toPagingToken: null,
    operationTypeCounts: {},
  };

  let nextUrl: string | null = null;
  let stop = false;
  let previousToken: bigint | null = null;

  while (!stop) {
    const requestedUrl: string | null = nextUrl;
    const page = await fetchOperationsPage(config.horizonUrl, nextUrl, { timeoutMs: 30_000, maxRetries: 4 });
    scan.pages += 1;

    for (const operation of page.records) {
      const token = String(operation.paging_token);
      const ledger = ledgerFromPagingToken(token);
      if (ledger > anchor.lastLedger) {
        stop = true;
        break;
      }
      if (previousToken !== null && BigInt(token) <= previousToken) {
        throw new Error(`${metal}: operations are not strictly ascending at paging token ${token}.`);
      }
      previousToken = BigInt(token);
      // Count only records at or before the anchor, not trailing items from the last page.
      scan.operationsReturned += 1;
      if (scan.fromPagingToken === null) scan.fromPagingToken = token;
      scan.toPagingToken = token;
      scan.lastLedgerObserved = Math.max(scan.lastLedgerObserved, ledger);
      scan.operationTypeCounts[operation.type] = (scan.operationTypeCounts[operation.type] ?? 0) + 1;

      if (operation.transaction_successful === true) scan.successfulOperationsScanned += 1;
      else if (operation.transaction_successful === false) scan.failedOperationsScanned += 1;

      accumulator.apply(operation);
    }

    if (stop) break;
    if (!page.next) break;
    if (page.next === requestedUrl) throw new Error(`${metal}: Horizon returned the same pagination link twice.`);
    nextUrl = page.next;
    if (scan.pages % 25 === 0) {
      console.log(
        `${tag} ${scan.pages.toLocaleString('en-US')} pages · ${scan.successfulOperationsScanned.toLocaleString('en-US')} operations · ledger ${formatLedger(scan.lastLedgerObserved || 0)}`,
      );
    }
  }

  const reconstructed = accumulator.snapshot;
  if (reconstructed.lastEventLedger !== anchor.lastLedger) {
    throw new Error(
      `${metal}: independent scan ended at event ledger ${reconstructed.lastEventLedger ?? '(none)'} but Horizon anchored ledger ${anchor.lastLedger}. Refusing to label a partial scan a match.`,
    );
  }

  const latestEvent = accumulator.events.at(-1);
  if (!latestEvent) throw new Error(`${metal}: no qualifying events were reconstructed.`);

  const snapshots: EvidenceSnapshot[] = [];
  const seenLedgers = new Set<number>();
  snapshots.push(
    await buildSnapshotEvidence(
      metal,
      'audit-2026-10',
      AUDIT_2026_LABEL,
      accumulator.atLedger(config.auditLedger) ??
        (() => {
          throw new Error(`${metal}: no reconstructed snapshot exists at the audit ledger.`);
        })(),
      accumulator,
      client,
      options.previewEvents,
    ),
  );
  seenLedgers.add(config.auditLedger);

  for (const extra of [...new Set(options.extraLedgers)].sort((a, b) => a - b)) {
    if (seenLedgers.has(extra)) continue;
    const event = accumulator.atLedger(extra);
    if (!event) {
      console.warn(`${tag} extra ledger ${formatLedger(extra)} precedes the first qualifying event; skipped.`);
      continue;
    }
    snapshots.push(
      await buildSnapshotEvidence(
        metal,
        `ledger-${extra}`,
        `Ledger ${formatLedger(extra)}`,
        event,
        accumulator,
        client,
        options.previewEvents,
      ),
    );
    seenLedgers.add(extra);
  }

  if (!seenLedgers.has(anchor.lastLedger)) {
    snapshots.push(
      await buildSnapshotEvidence(metal, 'latest', 'Latest verified', latestEvent, accumulator, client, options.previewEvents),
    );
  }

  const finishedAt = new Date().toISOString();
  const diagnosticsByCode = new Map<string, { code: string; count: number; samplePagingTokens: string[]; message: string }>();
  for (const diagnostic of accumulator.diagnostics) {
    const existing = diagnosticsByCode.get(diagnostic.code);
    if (existing) {
      existing.count += 1;
      if (existing.samplePagingTokens.length < 3) existing.samplePagingTokens.push(diagnostic.pagingToken);
    } else {
      diagnosticsByCode.set(diagnostic.code, {
        code: diagnostic.code,
        count: 1,
        samplePagingTokens: [diagnostic.pagingToken],
        message: diagnostic.message,
      });
    }
  }

  const evidence: MetalEvidence = {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    generatedAt: finishedAt,
    generator: GENERATOR,
    metal,
    network: {
      name: config.name,
      horizonUrl: config.horizonUrl,
      networkPassphrase: config.networkPassphrase,
      horizonVersion: rootMeta.horizonVersion,
      coreVersion: rootMeta.coreVersion,
    },
    accounts: config.accounts,
    scan: {
      startedAt,
      finishedAt,
      pages: scan.pages,
      operationsReturned: scan.operationsReturned,
      successfulOperationsScanned: scan.successfulOperationsScanned,
      lastLedgerObserved: scan.lastLedgerObserved,
      fromPagingToken: scan.fromPagingToken,
      toPagingToken: scan.toPagingToken,
      diagnostics: [...diagnosticsByCode.values()],
    },
    snapshots,
  };

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `${tag} scanned ${scan.successfulOperationsScanned.toLocaleString('en-US')} successful operations over ${scan.pages.toLocaleString('en-US')} pages in ${elapsed}s · ${accumulator.events.length.toLocaleString('en-US')} qualifying events`,
  );
  for (const snapshot of snapshots) {
    console.log(
      `${tag} ${snapshot.comparison.matches ? 'MATCH   ' : 'MISMATCH'} ${snapshot.label} @ ${formatLedger(snapshot.ledger)} · circulation ${formatStroops(BigInt(snapshot.independent.circulation.replace('.', '')), 7)} ${metal}`,
    );
    if (!snapshot.comparison.matches) {
      for (const diff of snapshot.comparison.differences) {
        console.log(`${tag}   ${diff.field}: Horizon ${diff.horizon} · independent ${diff.independent}`);
      }
    }
  }
  if (accumulator.diagnostics.length > 0) {
    console.warn(`${tag} ${accumulator.diagnostics.length} diagnostic(s) need review; see diagnostics in the report.`);
  }

  return {
    evidence,
    events: accumulator.events,
    scan,
    allMatch: snapshots.every((snapshot) => snapshot.comparison.matches),
    diagnosticCount: accumulator.diagnostics.length,
  };
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

async function writeEventsCsv(file: string, metal: Metal, events: CirculationEvent[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const stream = createWriteStream(file, { encoding: 'utf8' });
  const header = [
    'metal',
    'ledger',
    'timestamp',
    'paging_token',
    'operation_id',
    'transaction_hash',
    'event_type',
    'operation_type',
    'amount',
    'amount_stroops',
    'minted_after',
    'redeemed_after',
    'circulation_after',
    'source_account',
    'destination_account',
  ];
  stream.write(`${header.join(',')}\n`);
  for (const event of events) {
    const row = [
      metal,
      String(event.ledger),
      event.timestamp,
      event.pagingToken,
      event.operationId,
      event.transactionHash,
      event.kind,
      event.operationType,
      stroopsToDecimal(event.amountStroops),
      event.amountStroops.toString(),
      stroopsToDecimal(event.mintedAfterStroops),
      stroopsToDecimal(event.redeemedAfterStroops),
      stroopsToDecimal(event.circulationAfterStroops),
      event.sourceAccount,
      event.destinationAccount,
    ].map(csvCell);
    if (!stream.write(`${row.join(',')}\n`)) await once(stream, 'drain');
  }
  stream.end();
  await once(stream, 'finish');
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  console.log('Kinesis circulation verifier · independent reconstruction from raw operations');
  console.log(`Metals: ${options.metals.join(', ')} · writing reports to ${options.outDir}`);
  if (options.evidenceOut) console.log(`Evidence bundle: ${options.evidenceOut}`);
  if (options.eventsOut) console.log(`Event CSV export: ${options.eventsOut}`);
  console.log('');

  const results = await Promise.all(options.metals.map((metal) => runMetal(metal, options)));

  console.log('\n=== Summary ===');
  let ok = true;
  for (const result of results) {
    const { evidence } = result;
    console.log(
      `${evidence.metal}: ${evidence.scan.successfulOperationsScanned.toLocaleString('en-US')} operations scanned · ${result.events.length.toLocaleString('en-US')} qualifying events · ${evidence.snapshots.length} snapshot(s)`,
    );
    for (const snapshot of evidence.snapshots) {
      console.log(
        `  ${snapshot.comparison.matches ? 'MATCH' : 'MISMATCH'}  ${snapshot.label} @ ledger ${formatLedger(snapshot.ledger)} · ${snapshot.independent.circulation} ${evidence.metal}`,
      );
    }
    if (!result.allMatch || result.diagnosticCount > 0) ok = false;

    const report = {
      ...evidence,
      scan: { ...evidence.scan, operationTypeCounts: result.scan.operationTypeCounts },
      eventsCsv: options.eventsOut ? path.basename(path.join(options.eventsOut, `events-${evidence.metal.toLowerCase()}.csv`)) : null,
    };
    await writeJson(path.join(options.outDir, `recompute-${evidence.metal.toLowerCase()}.json`), report);
    if (options.evidenceOut) {
      await writeJson(path.join(options.evidenceOut, `${evidence.metal.toLowerCase()}.json`), evidence);
    }
    if (options.eventsOut) {
      const csvPath = path.join(options.eventsOut, `events-${evidence.metal.toLowerCase()}.csv`);
      await writeEventsCsv(csvPath, evidence.metal, result.events);
      console.log(`  wrote ${csvPath}`);
    }
  }

  if (options.evidenceOut) {
    const manifest: EvidenceManifest = {
      schemaVersion: EVIDENCE_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      generator: GENERATOR,
      metals: {},
    };
    for (const result of results) {
      manifest.metals[result.evidence.metal] = {
        file: `${result.evidence.metal.toLowerCase()}.json`,
        snapshots: result.evidence.snapshots.map((snapshot) => ({
          id: snapshot.id,
          label: snapshot.label,
          ledger: snapshot.ledger,
        })),
      };
    }
    await writeJson(path.join(options.evidenceOut, 'manifest.json'), manifest);
    console.log(`\nWrote UI evidence manifest to ${path.join(options.evidenceOut, 'manifest.json')}`);
  }
  console.log(`Wrote recompute reports to ${options.outDir}`);
  console.log(ok ? 'RESULT: every reconstructed snapshot matches Horizon; no diagnostics.' : 'RESULT: review required (mismatch or diagnostic present).');
  if (!ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error('\nVerification failed.');
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
