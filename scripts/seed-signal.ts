#!/usr/bin/env node
/**
 * Fast local bootstrap for Supply Signals.
 *
 * Imports the complete qualifying-event exports already committed under
 * artifacts/ (events-kau.csv.gz, events-kag.csv.gz) into the SQLite index, so
 * a demo does not have to replay 370k raw operations before anything appears.
 * Every running total is re-checked with integer stroops while importing. The
 * first live sync then verifies the seeded state against official Horizon, and
 * from that point the incremental indexer catches up from the last token.
 *
 * A fresh deployment with no artifacts uses the indexer's own from-genesis
 * backfill instead (just start the server).
 *
 *   npm run signal:seed
 *   npm run signal:seed -- --data-dir D:\path\to\state --artifacts .\artifacts
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { METAL_CONFIG, METALS, type Metal } from '../src/domain/accounts';
import { parseAmountToStroops, stroopsToDecimal } from '../src/domain/money';
import { chainKeyOf } from '../src/signals/ordering';
import { openSignalDb, readIndexState, writeIndexState, type IndexState, type SignalDb } from '../server/signal/db';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv: string[]): { dataDir: string; artifactsDir: string } {
  let dataDir = process.env.SIGNAL_DATA_DIR || path.join(PROJECT_ROOT, '.signal');
  let artifactsDir = path.join(PROJECT_ROOT, 'artifacts');
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--data-dir') dataDir = path.resolve(argv[++i] ?? '');
    else if (arg === '--artifacts') artifactsDir = path.resolve(argv[++i] ?? '');
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: tsx scripts/seed-signal.ts [--data-dir <dir>] [--artifacts <dir>]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return { dataDir, artifactsDir };
}

/** Minimal RFC-4180-style line splitter (quoted fields may contain commas or doubled quotes). */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

interface ParsedEvent {
  metal: Metal;
  ledger: number;
  timestamp: string;
  pagingToken: string;
  operationId: string;
  transactionHash: string;
  kind: 'mint' | 'redemption';
  operationType: 'create_account' | 'payment';
  amountStroops: string;
  amount: string;
  mintedAfter: string;
  redeemedAfter: string;
  circulationAfter: string;
  sourceAccount: string;
  destinationAccount: string;
}

const REQUIRED_COLUMNS = [
  'metal', 'ledger', 'timestamp', 'paging_token', 'operation_id', 'transaction_hash', 'event_type',
  'operation_type', 'amount', 'amount_stroops', 'minted_after', 'redeemed_after', 'circulation_after',
  'source_account', 'destination_account',
];

function parseCsv(text: string, metal: Metal): ParsedEvent[] {
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  const header = splitCsvLine(lines[0] ?? '');
  const index = new Map(header.map((name, position) => [name.trim(), position]));
  for (const column of REQUIRED_COLUMNS) {
    if (!index.has(column)) throw new Error(`CSV for ${metal} is missing column "${column}".`);
  }
  const cell = (fields: string[], column: string): string => fields[index.get(column) ?? -1] ?? '';
  const events: ParsedEvent[] = [];
  for (let lineNo = 1; lineNo < lines.length; lineNo++) {
    const fields = splitCsvLine(lines[lineNo] ?? '');
    if (fields.length !== header.length) {
      throw new Error(`${metal}: CSV line ${lineNo + 1} has ${fields.length} fields, expected ${header.length}.`);
    }
    const eventMetal = cell(fields, 'metal');
    if (eventMetal !== metal) throw new Error(`${metal}: CSV line ${lineNo + 1} is for ${eventMetal}.`);
    const kind = cell(fields, 'event_type');
    const operationType = cell(fields, 'operation_type');
    if (kind !== 'mint' && kind !== 'redemption') throw new Error(`${metal}: invalid event_type at line ${lineNo + 1}.`);
    if (operationType !== 'create_account' && operationType !== 'payment') {
      throw new Error(`${metal}: invalid operation_type at line ${lineNo + 1}.`);
    }
    const ledger = Number(cell(fields, 'ledger'));
    if (!Number.isSafeInteger(ledger) || ledger < 1) throw new Error(`${metal}: invalid ledger at line ${lineNo + 1}.`);
    events.push({
      metal,
      ledger,
      timestamp: cell(fields, 'timestamp'),
      pagingToken: cell(fields, 'paging_token'),
      operationId: cell(fields, 'operation_id'),
      transactionHash: cell(fields, 'transaction_hash'),
      kind,
      operationType,
      amountStroops: cell(fields, 'amount_stroops'),
      amount: cell(fields, 'amount'),
      mintedAfter: cell(fields, 'minted_after'),
      redeemedAfter: cell(fields, 'redeemed_after'),
      circulationAfter: cell(fields, 'circulation_after'),
      sourceAccount: cell(fields, 'source_account'),
      destinationAccount: cell(fields, 'destination_account'),
    });
  }
  return events;
}

function seedMetal(db: SignalDb, metal: Metal, file: string): void {
  const existing = readIndexState(db, metal);
  const eventCount = db.prepare('SELECT COUNT(*) AS count FROM events WHERE metal = ?').get(metal) as { count?: number } | undefined;
  if ((existing && (existing.cursor !== null || existing.lastEventLedger !== null)) || Number(eventCount?.count ?? 0) > 0) {
    console.log(`[${metal}] state already initialized; skipping seed. Delete the state file to re-seed from scratch.`);
    return;
  }
  if (!existsSync(file)) {
    console.log(`[${metal}] no ${path.basename(file)} found; skipping (the live indexer will backfill from genesis).`);
    return;
  }
  const started = Date.now();
  const events = parseCsv(gunzipSync(readFileSync(file)).toString('utf8'), metal);
  if (events.length === 0) {
    console.log(`[${metal}] export is empty; skipping.`);
    return;
  }

  const config = METAL_CONFIG[metal];
  const nowIso = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO events (
      metal, paging_token, operation_id, ledger, timestamp, day, chain_key, kind, operation_type,
      amount_stroops, amount, minted_after, redeemed_after, circulation_after,
      source_account, destination_account, transaction_hash, indexed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let minted = 0n;
  let redeemed = 0n;
  let mintEvents = 0;
  let redemptionEvents = 0;
  let previousToken = -1n;

  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (!event) continue;
      const token = BigInt(event.pagingToken);
      if (token <= previousToken) throw new Error(`${metal}: export is not strictly ascending at paging token ${event.pagingToken}.`);
      previousToken = token;
      const amount = parseAmountToStroops(event.amount);
      if (!/^\d+$/.test(event.amountStroops) || BigInt(event.amountStroops) !== amount) {
        throw new Error(`${metal}: line ${i + 2} amount and amount_stroops disagree.`);
      }
      if (event.kind === 'mint') {
        minted += amount;
        mintEvents += 1;
      } else {
        redeemed += amount;
        redemptionEvents += 1;
      }
      if (stroopsToDecimal(minted) !== event.mintedAfter) {
        throw new Error(`${metal}: running minted total disagrees at paging token ${event.pagingToken}.`);
      }
      if (stroopsToDecimal(redeemed) !== event.redeemedAfter) {
        throw new Error(`${metal}: running redeemed total disagrees at paging token ${event.pagingToken}.`);
      }
      if (stroopsToDecimal(minted - redeemed) !== event.circulationAfter) {
        throw new Error(`${metal}: running circulation disagrees at paging token ${event.pagingToken}.`);
      }
      const source = event.sourceAccount;
      const destination = event.destinationAccount;
      const accounts = config.accounts;
      // Re-check the accounting rule itself, not just the arithmetic.
      const mintRule = event.kind === 'mint' && source === accounts.emission && destination !== accounts.root;
      const redemptionRule =
        event.kind === 'redemption' &&
        event.operationType === 'payment' &&
        source === accounts.hotWallet &&
        (destination === accounts.emission || destination === accounts.root);
      if (!mintRule && !redemptionRule) {
        throw new Error(`${metal}: line ${i + 2} does not satisfy the published mint/redemption rule.`);
      }
      if (source === accounts.feePool || destination === accounts.feePool) {
        throw new Error(`${metal}: line ${i + 2} involves the Fee Pool.`);
      }
      insert.run(
        metal,
        event.pagingToken,
        event.operationId,
        event.ledger,
        event.timestamp,
        new Date(event.timestamp).toISOString().slice(0, 10),
        chainKeyOf({ timestamp: event.timestamp, pagingToken: event.pagingToken, metal }),
        event.kind,
        event.operationType,
        event.amountStroops,
        event.amount,
        event.mintedAfter,
        event.redeemedAfter,
        event.circulationAfter,
        event.sourceAccount,
        event.destinationAccount,
        event.transactionHash,
        nowIso,
      );
    }

    const last = events[events.length - 1];
    if (!last) throw new Error('Export has no rows.');
    const state: IndexState = {
      metal,
      status: 'catching_up',
      cursor: last.pagingToken,
      indexedLedger: last.ledger,
      targetLedger: last.ledger,
      verified: false,
      verifiedLedger: null,
      verifiedAt: null,
      lastAttemptAt: null,
      lastError: null,
      minted: stroopsToDecimal(minted),
      redeemed: stroopsToDecimal(redeemed),
      mintEvents,
      redemptionEvents,
      lastEventLedger: last.ledger,
      lastEventTimestamp: last.timestamp,
      lastEventToken: last.pagingToken,
      pagesProcessed: 0,
      operationsProcessed: 0,
      updatedAt: nowIso,
    };
    writeIndexState(db, state);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  console.log(
    `[${metal}] seeded ${events.length.toLocaleString('en-US')} events up to ledger ${events[events.length - 1]?.ledger} · circulation ${stroopsToDecimal(minted - redeemed)} ${metal} · ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
}

function main(): void {
  const { dataDir, artifactsDir } = parseArgs(process.argv.slice(2));
  const dbFile = path.join(dataDir, 'signals.db');
  console.log(`Opening ${dbFile}`);
  const db = openSignalDb(dbFile);
  try {
    for (const metal of METALS) {
      seedMetal(db, metal, path.join(artifactsDir, `events-${metal.toLowerCase()}.csv.gz`));
    }
    console.log('Seed complete. Start the server (npm run signal) or run `npm run signal:sync` to verify against official Horizon.');
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
