/**
 * SQLite state for Supply Signals. Node's built-in node:sqlite keeps the
 * prototype dependency-free. One process owns the database file; every page
 * of events and its checkpoint commit in the same transaction.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { METALS, type Metal } from '../../src/domain/accounts';
import { chainKeyOf } from '../../src/signals/ordering';
import type { SignalState } from '../../src/signals/types';

export type SignalDb = DatabaseSync;

export const SCHEMA_VERSION = 2;
export const SERVICE_NAME = 'kinesis-supply-signals';
/** Kept in sync with package.json; tests assert the two match. */
export const SERVICE_VERSION = '0.4.1';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS index_state (
  metal                TEXT PRIMARY KEY,
  status               TEXT NOT NULL DEFAULT 'backfilling',
  cursor               TEXT,
  indexed_ledger       INTEGER,
  target_ledger        INTEGER,
  verified             INTEGER NOT NULL DEFAULT 0,
  verified_ledger      INTEGER,
  verified_at          TEXT,
  last_attempt_at      TEXT,
  last_error           TEXT,
  minted               TEXT NOT NULL DEFAULT '0.0000000',
  redeemed             TEXT NOT NULL DEFAULT '0.0000000',
  mint_events          INTEGER NOT NULL DEFAULT 0,
  redemption_events    INTEGER NOT NULL DEFAULT 0,
  last_event_ledger    INTEGER,
  last_event_timestamp TEXT,
  last_event_token     TEXT,
  pages_processed      INTEGER NOT NULL DEFAULT 0,
  operations_processed INTEGER NOT NULL DEFAULT 0,
  updated_at           TEXT
);

CREATE TABLE IF NOT EXISTS events (
  seq                 INTEGER PRIMARY KEY AUTOINCREMENT,
  metal               TEXT NOT NULL,
  paging_token        TEXT NOT NULL,
  operation_id        TEXT NOT NULL,
  ledger              INTEGER NOT NULL,
  timestamp           TEXT NOT NULL,
  day                 TEXT NOT NULL,
  -- (normalized UTC timestamp, padded operation token, metal): chronological cross-chain order.
  chain_key           TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('mint', 'redemption')),
  operation_type      TEXT NOT NULL CHECK (operation_type IN ('create_account', 'payment')),
  amount_stroops      TEXT NOT NULL,
  amount              TEXT NOT NULL,
  minted_after        TEXT NOT NULL,
  redeemed_after      TEXT NOT NULL,
  circulation_after   TEXT NOT NULL,
  source_account      TEXT NOT NULL,
  destination_account TEXT NOT NULL,
  transaction_hash    TEXT NOT NULL,
  indexed_at          TEXT NOT NULL,
  UNIQUE (metal, paging_token)
);
CREATE INDEX IF NOT EXISTS events_metal_seq ON events (metal, seq);
CREATE INDEX IF NOT EXISTS events_day ON events (metal, day);
CREATE INDEX IF NOT EXISTS events_kind_seq ON events (metal, kind, seq);
CREATE INDEX IF NOT EXISTS events_chain_key ON events (chain_key);

CREATE TABLE IF NOT EXISTS webhooks (
  id                TEXT PRIMARY KEY,
  url               TEXT NOT NULL,
  secret            TEXT NOT NULL,
  description       TEXT,
  metals            TEXT NOT NULL,
  kinds             TEXT NOT NULL,
  min_amount_stroops TEXT NOT NULL DEFAULT '0',
  created_at        TEXT NOT NULL,
  last_enqueued_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS deliveries (
  id               TEXT PRIMARY KEY,
  webhook_id       TEXT NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
  event_seq        INTEGER,
  type             TEXT NOT NULL CHECK (type IN ('supply.event', 'webhook.test')),
  payload          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  INTEGER NOT NULL,
  created_at       TEXT NOT NULL,
  last_attempt_at  TEXT,
  delivered_at     TEXT,
  last_status_code INTEGER,
  last_error       TEXT,
  UNIQUE (webhook_id, event_seq)
);
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS deliveries_webhook ON deliveries (webhook_id, created_at);
`;

const STATE_COLUMNS = `
  metal, status, cursor, indexed_ledger, target_ledger, verified, verified_ledger, verified_at,
  last_attempt_at, last_error, minted, redeemed, mint_events, redemption_events,
  last_event_ledger, last_event_timestamp, last_event_token, pages_processed,
  operations_processed, updated_at
`;

export interface IndexState {
  metal: Metal;
  status: SignalState;
  cursor: string | null;
  indexedLedger: number | null;
  targetLedger: number | null;
  verified: boolean;
  verifiedLedger: number | null;
  verifiedAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  minted: string;
  redeemed: string;
  mintEvents: number;
  redemptionEvents: number;
  lastEventLedger: number | null;
  lastEventTimestamp: string | null;
  lastEventToken: string | null;
  pagesProcessed: number;
  operationsProcessed: number;
  updatedAt: string | null;
}

/** Open (creating if needed) the SQLite file and make sure the schema exists. */
export function openSignalDb(location: string): SignalDb {
  if (location !== ':memory:') mkdirSync(path.dirname(path.resolve(location)), { recursive: true });
  const db = new DatabaseSync(location);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (location !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  const versionRow = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  const version = Number(versionRow?.user_version ?? 0);
  if (version > SCHEMA_VERSION) {
    db.close();
    throw new Error(`Signal database schema ${version} is newer than this build supports (${SCHEMA_VERSION}).`);
  }
  if (version === 1) migrateFromV1(db);
  db.exec(SCHEMA);
  if (version !== SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  return db;
}

/**
 * v1 ordered events only by local insertion seq. v2 adds the deterministic
 * chronological chain_key used for public ordering/cursors. Existing rows are
 * backfilled once in a transaction; a fresh database is created directly by SCHEMA.
 */
function migrateFromV1(db: SignalDb): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('ALTER TABLE events ADD COLUMN chain_key TEXT;');
    const rows = db.prepare('SELECT seq, timestamp, paging_token, metal FROM events ORDER BY seq').all() as Array<
      Record<string, unknown>
    >;
    const update = db.prepare('UPDATE events SET chain_key = ? WHERE seq = ?');
    for (const row of rows) {
      update.run(
        chainKeyOf({
          timestamp: String(row.timestamp),
          pagingToken: String(row.paging_token),
          metal: String(row.metal) as Metal,
        }),
        Number(row.seq),
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function emptyIndexState(metal: Metal): IndexState {
  return {
    metal,
    status: 'backfilling',
    cursor: null,
    indexedLedger: null,
    targetLedger: null,
    verified: false,
    verifiedLedger: null,
    verifiedAt: null,
    lastAttemptAt: null,
    lastError: null,
    minted: '0.0000000',
    redeemed: '0.0000000',
    mintEvents: 0,
    redemptionEvents: 0,
    lastEventLedger: null,
    lastEventTimestamp: null,
    lastEventToken: null,
    pagesProcessed: 0,
    operationsProcessed: 0,
    updatedAt: null,
  };
}

function optionalNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function optionalString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function rowToState(row: Record<string, unknown>): IndexState {
  return {
    metal: String(row.metal) as Metal,
    status: String(row.status) as SignalState,
    cursor: optionalString(row.cursor),
    indexedLedger: optionalNumber(row.indexed_ledger),
    targetLedger: optionalNumber(row.target_ledger),
    verified: Number(row.verified) === 1,
    verifiedLedger: optionalNumber(row.verified_ledger),
    verifiedAt: optionalString(row.verified_at),
    lastAttemptAt: optionalString(row.last_attempt_at),
    lastError: optionalString(row.last_error),
    minted: String(row.minted),
    redeemed: String(row.redeemed),
    mintEvents: Number(row.mint_events),
    redemptionEvents: Number(row.redemption_events),
    lastEventLedger: optionalNumber(row.last_event_ledger),
    lastEventTimestamp: optionalString(row.last_event_timestamp),
    lastEventToken: optionalString(row.last_event_token),
    pagesProcessed: Number(row.pages_processed),
    operationsProcessed: Number(row.operations_processed),
    updatedAt: optionalString(row.updated_at),
  };
}

export function readIndexState(db: SignalDb, metal: Metal): IndexState | null {
  const row = db.prepare(`SELECT ${STATE_COLUMNS} FROM index_state WHERE metal = ?`).get(metal) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToState(row) : null;
}

/** Read a metal's state, creating a blank backfill row on first use. */
export function ensureIndexState(db: SignalDb, metal: Metal): IndexState {
  const existing = readIndexState(db, metal);
  if (existing) return existing;
  const blank = emptyIndexState(metal);
  writeIndexState(db, blank);
  return blank;
}

export function listIndexStates(db: SignalDb): IndexState[] {
  const rows = db.prepare(`SELECT ${STATE_COLUMNS} FROM index_state ORDER BY metal`).all() as unknown as Array<
    Record<string, unknown>
  >;
  const byMetal = new Map(rows.map((row) => [String(row.metal), rowToState(row)]));
  return METALS.map((metal) => byMetal.get(metal) ?? emptyIndexState(metal));
}

export function writeIndexState(db: SignalDb, state: IndexState): void {
  db.prepare(`
    INSERT INTO index_state (${STATE_COLUMNS})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (metal) DO UPDATE SET
      status = excluded.status,
      cursor = excluded.cursor,
      indexed_ledger = excluded.indexed_ledger,
      target_ledger = excluded.target_ledger,
      verified = excluded.verified,
      verified_ledger = excluded.verified_ledger,
      verified_at = excluded.verified_at,
      last_attempt_at = excluded.last_attempt_at,
      last_error = excluded.last_error,
      minted = excluded.minted,
      redeemed = excluded.redeemed,
      mint_events = excluded.mint_events,
      redemption_events = excluded.redemption_events,
      last_event_ledger = excluded.last_event_ledger,
      last_event_timestamp = excluded.last_event_timestamp,
      last_event_token = excluded.last_event_token,
      pages_processed = excluded.pages_processed,
      operations_processed = excluded.operations_processed,
      updated_at = excluded.updated_at
  `).run(
    state.metal,
    state.status,
    state.cursor,
    state.indexedLedger,
    state.targetLedger,
    state.verified ? 1 : 0,
    state.verifiedLedger,
    state.verifiedAt,
    state.lastAttemptAt,
    state.lastError,
    state.minted,
    state.redeemed,
    state.mintEvents,
    state.redemptionEvents,
    state.lastEventLedger,
    state.lastEventTimestamp,
    state.lastEventToken,
    state.pagesProcessed,
    state.operationsProcessed,
    state.updatedAt,
  );
}
