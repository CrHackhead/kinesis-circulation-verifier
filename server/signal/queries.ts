/**
 * Read-side queries for the Supply Signals API. All amounts stay exact decimal
 * strings on the wire; SQLite's 64-bit integer sums are only used for the
 * bounded daily aggregation (Kinesis supply in stroops is ~1e15, well inside
 * int64) and are cast straight back to text.
 */
import type { Metal } from '../../src/domain/accounts';
import { METALS } from '../../src/domain/accounts';
import { stroopsToDecimal } from '../../src/domain/money';
import type {
  DailyResponse,
  EventKind,
  OperationType,
  SignalEvent,
  SupplyDay,
  SupplyMetal,
  SupplyResponse,
  SupplyVerification,
} from '../../src/signals/types';
import { SERVICE_NAME, SERVICE_VERSION, listIndexStates, type IndexState, type SignalDb } from './db';
import { SignalInputError } from './errors';

export const EVENT_COLUMNS = `
  seq, metal, paging_token, ledger, timestamp, chain_key, kind, operation_type, amount, amount_stroops,
  minted_after, redeemed_after, circulation_after, source_account, destination_account, transaction_hash
`;

/** Opaque, URL-safe pagination token derived from the chronological chain key. */
export function encodeCursor(chainKey: string): string {
  return Buffer.from(chainKey, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string {
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(cursor)) throw new SignalInputError('Pagination cursor is invalid.');
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|\d{24}\|(KAU|KAG)$/.test(decoded)) {
    throw new SignalInputError('Pagination cursor is invalid.');
  }
  return decoded;
}

export function rowToEvent(row: Record<string, unknown>): SignalEvent {
  return {
    id: `${String(row.metal)}:${String(row.paging_token)}`,
    cursor: encodeCursor(String(row.chain_key)),
    metal: String(row.metal) as Metal,
    kind: String(row.kind) as EventKind,
    operationType: String(row.operation_type) as OperationType,
    amount: String(row.amount),
    ledger: Number(row.ledger),
    timestamp: String(row.timestamp),
    pagingToken: String(row.paging_token),
    transactionHash: String(row.transaction_hash),
    sourceAccount: String(row.source_account),
    destinationAccount: String(row.destination_account),
    supplyAfter: {
      minted: String(row.minted_after),
      redeemed: String(row.redeemed_after),
      circulation: String(row.circulation_after),
    },
  };
}

export function solveSupplyVerification(state: IndexState): SupplyVerification {
  if (state.verified && state.verifiedAt) {
    return {
      status: state.status === 'live' ? 'matched' : 'stale',
      checkedAt: state.verifiedAt,
      checkedLedger: state.verifiedLedger,
    };
  }
  if (state.verifiedAt) {
    return { status: 'mismatch', checkedAt: state.verifiedAt, checkedLedger: state.verifiedLedger };
  }
  return { status: 'pending', checkedAt: null, checkedLedger: null };
}

function toSupplyMetal(state: IndexState): SupplyMetal {
  const minted = BigInt(state.minted.replace('.', ''));
  const redeemed = BigInt(state.redeemed.replace('.', ''));
  return {
    metal: state.metal,
    minted: state.minted,
    redeemed: state.redeemed,
    circulation: stroopsToDecimal(minted - redeemed),
    mintEvents: state.mintEvents,
    redemptionEvents: state.redemptionEvents,
    asOfLedger: state.lastEventLedger,
    asOfTimestamp: state.lastEventTimestamp,
    state: state.status,
    indexedThroughLedger: state.indexedLedger,
    targetLedger: state.targetLedger,
    progress: { pagesProcessed: state.pagesProcessed, operationsProcessed: state.operationsProcessed },
    verification: solveSupplyVerification(state),
    lastAttemptAt: state.lastAttemptAt,
    lastError: state.lastError,
  };
}

export function getSupplyResponse(db: SignalDb, generatedAt: Date = new Date()): SupplyResponse {
  const byMetal = new Map(listIndexStates(db).map((state) => [state.metal, state]));
  return {
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    generatedAt: generatedAt.toISOString(),
    metals: METALS.map((metal) => toSupplyMetal(byMetal.get(metal) ?? emptyView(metal))),
  };
}

function emptyView(metal: Metal): IndexState {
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

export interface EventQuery {
  metal?: Metal;
  kind?: EventKind;
  order: 'asc' | 'desc';
  /** Decoded chain-key boundary: exclusive after (asc) or before (desc) in chronological order. */
  cursor: string | null;
  limit: number;
}

export interface EventQueryResult {
  events: SignalEvent[];
  hasMore: boolean;
}

export function queryEvents(db: SignalDb, query: EventQuery): EventQueryResult {
  const clauses: string[] = [];
  const params: string[] = [];
  if (query.metal) {
    clauses.push('metal = ?');
    params.push(query.metal);
  }
  if (query.kind) {
    clauses.push('kind = ?');
    params.push(query.kind);
  }
  if (query.cursor !== null) {
    clauses.push(query.order === 'asc' ? 'chain_key > ?' : 'chain_key < ?');
    params.push(query.cursor);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const direction = query.order === 'asc' ? 'ASC' : 'DESC';
  const rows = db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM events ${where} ORDER BY chain_key ${direction} LIMIT ?`)
    .all(...params, query.limit + 1) as Array<Record<string, unknown>>;
  const hasMore = rows.length > query.limit;
  const events = rows.slice(0, query.limit).map(rowToEvent);
  return { events, hasMore };
}

export function listDailyDays(db: SignalDb, metal: Metal): { first: string | null; last: string | null } {
  const row = db
    .prepare('SELECT MIN(day) AS first, MAX(day) AS last FROM events WHERE metal = ?')
    .get(metal) as { first?: string | null; last?: string | null } | undefined;
  return { first: row?.first ?? null, last: row?.last ?? null };
}

export function addUtcDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function signed(stroops: bigint): string {
  return stroops < 0n ? `-${stroopsToDecimal(-stroops)}` : stroopsToDecimal(stroops);
}

export function getDailyResponse(db: SignalDb, metal: Metal, from: string | null, to: string | null): DailyResponse {
  const { first, last } = listDailyDays(db, metal);
  const resolvedFrom = from ?? first ?? to;
  const resolvedTo = to ?? last ?? resolvedFrom;
  if (resolvedFrom === null || resolvedTo === null) {
    const today = new Date().toISOString().slice(0, 10);
    return { metal, from: from ?? today, to: to ?? today, days: [] };
  }
  const rows = db
    .prepare(`
      WITH per_day AS (
        SELECT day,
          SUM(CASE WHEN kind = 'mint' THEN CAST(amount_stroops AS INTEGER) ELSE 0 END) AS mints,
          SUM(CASE WHEN kind = 'redemption' THEN CAST(amount_stroops AS INTEGER) ELSE 0 END) AS redemptions,
          SUM(CASE WHEN kind = 'mint' THEN 1 ELSE 0 END) AS mint_events,
          SUM(CASE WHEN kind = 'redemption' THEN 1 ELSE 0 END) AS redemption_events,
          MAX(ledger) AS last_ledger
        FROM events
        WHERE metal = ?
        GROUP BY day
      ), running AS (
        SELECT day, mints, redemptions, mint_events, redemption_events, last_ledger,
          SUM(mints) OVER (ORDER BY day ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS minted,
          SUM(redemptions) OVER (ORDER BY day ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS redeemed
        FROM per_day
      )
      SELECT day,
        CAST(mints AS TEXT) AS mints,
        CAST(redemptions AS TEXT) AS redemptions,
        CAST(minted AS TEXT) AS minted,
        CAST(redeemed AS TEXT) AS redeemed,
        CAST(minted - redeemed AS TEXT) AS circulation,
        mint_events, redemption_events, last_ledger
      FROM running
      WHERE day >= ? AND day <= ?
      ORDER BY day ASC
    `)
    .all(metal, resolvedFrom, resolvedTo) as Array<Record<string, unknown>>;

  const byDay = new Map<string, SupplyDay>();
  for (const row of rows) {
    const mints = BigInt(String(row.mints));
    const redemptions = BigInt(String(row.redemptions));
    byDay.set(String(row.day), {
      date: String(row.day),
      mints: stroopsToDecimal(mints),
      redemptions: stroopsToDecimal(redemptions),
      net: signed(mints - redemptions),
      minted: stroopsToDecimal(BigInt(String(row.minted))),
      redeemed: stroopsToDecimal(BigInt(String(row.redeemed))),
      circulation: stroopsToDecimal(BigInt(String(row.circulation))),
      mintEvents: Number(row.mint_events),
      redemptionEvents: Number(row.redemption_events),
      lastLedger: Number(row.last_ledger),
    });
  }

  const days: SupplyDay[] = [];
  // A range may begin in a gap after earlier events. Seed the carry-forward
  // state from the last event before `from`, otherwise those quiet days would
  // incorrectly look like zero circulation.
  let carry: SupplyDay | null = null;
  const before = db
    .prepare('SELECT minted_after, redeemed_after, circulation_after, ledger FROM events WHERE metal = ? AND day < ? ORDER BY seq DESC LIMIT 1')
    .get(metal, resolvedFrom) as Record<string, unknown> | undefined;
  if (before) {
    carry = {
      date: addUtcDays(resolvedFrom, -1),
      mints: '0.0000000',
      redemptions: '0.0000000',
      net: '0.0000000',
      minted: String(before.minted_after),
      redeemed: String(before.redeemed_after),
      circulation: String(before.circulation_after),
      mintEvents: 0,
      redemptionEvents: 0,
      lastLedger: Number(before.ledger),
    };
  }
  for (let day = resolvedFrom; day <= resolvedTo; day = addUtcDays(day, 1)) {
    const found = byDay.get(day);
    if (found) {
      carry = found;
      days.push(found);
    } else if (carry) {
      days.push({
        ...carry,
        date: day,
        mints: '0.0000000',
        redemptions: '0.0000000',
        net: '0.0000000',
        mintEvents: 0,
        redemptionEvents: 0,
      });
    } else {
      days.push({
        date: day,
        mints: '0.0000000',
        redemptions: '0.0000000',
        net: '0.0000000',
        minted: '0.0000000',
        redeemed: '0.0000000',
        circulation: '0.0000000',
        mintEvents: 0,
        redemptionEvents: 0,
        lastLedger: null,
      });
    }
  }
  return { metal, from: resolvedFrom, to: resolvedTo, days };
}

export function countEvents(db: SignalDb): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count?: number } | undefined;
  return Number(row?.count ?? 0);
}
