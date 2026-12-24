/**
 * Incremental Kinesis supply index.
 *
 * One pass per metal:
 *   1. ask official Horizon for the latest qualifying-event snapshot (the anchor);
 *   2. resume the raw-operation cursor from the last committed page;
 *   3. replay operations in ledger order with the SAME classifier the
 *      circulation verifier uses, stopping at the anchor ledger;
 *   4. compare the replayed minted/redeemed/circulation/timestamp with the
 *      official snapshot at all seven decimals before calling it verified.
 *
 * Events and the checkpoint commit in one SQLite transaction per page, so a
 * crash resumes exactly where it stopped and never double-counts an event.
 */
import {
  HorizonClient,
  fetchOperationsPage,
  type HorizonSnapshot,
} from '../../src/data/horizon';
import { METAL_CONFIG, METALS, type Metal } from '../../src/domain/accounts';
import {
  CirculationAccumulator,
  ledgerFromPagingToken,
  type RunningTotals,
} from '../../src/domain/ledger';
import {
  formatLedger,
  parseAmountToStroops,
  stroopsToDecimal,
} from '../../src/domain/money';
import { chainKeyOf } from '../../src/signals/ordering';
import {
  ensureIndexState,
  readIndexState,
  writeIndexState,
  type IndexState,
  type SignalDb,
} from './db';

export interface IndexerOptions {
  db: SignalDb;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
  log?: (message: string) => void;
  request?: { timeoutMs?: number; maxRetries?: number };
}

const INSERT_EVENT = `
  INSERT INTO events (
    metal, paging_token, operation_id, ledger, timestamp, day, chain_key, kind, operation_type,
    amount_stroops, amount, minted_after, redeemed_after, circulation_after,
    source_account, destination_account, transaction_hash, indexed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const BUMP_PROGRESS = `
  UPDATE index_state SET
    cursor = ?, indexed_ledger = ?,
    pages_processed = pages_processed + 1,
    operations_processed = operations_processed + ?,
    minted = ?, redeemed = ?, mint_events = ?, redemption_events = ?,
    last_event_ledger = ?, last_event_timestamp = ?, last_event_token = ?,
    updated_at = ?
  WHERE metal = ?
`;

function pageUrl(horizonUrl: string, cursor: string | null): string | null {
  if (!cursor) return null;
  const url = new URL('/operations', horizonUrl);
  url.searchParams.set('limit', '200');
  url.searchParams.set('order', 'asc');
  url.searchParams.set('include_failed', 'false');
  url.searchParams.set('cursor', cursor);
  return url.toString();
}

function runningTotalsFromState(state: IndexState): RunningTotals {
  const mintedStroops = parseAmountToStroops(state.minted);
  const redeemedStroops = parseAmountToStroops(state.redeemed);
  return {
    mintedStroops,
    redeemedStroops,
    circulationStroops: mintedStroops - redeemedStroops,
    mintEvents: state.mintEvents,
    redemptionEvents: state.redemptionEvents,
    // Not persisted individually: the indexer only needs the two event-kind
    // counters to continue the global event index.
    mintCreateAccountEvents: 0,
    mintPaymentEvents: 0,
    lastEventLedger: state.lastEventLedger,
    lastEventTimestamp: state.lastEventTimestamp,
    lastEventPagingToken: state.lastEventToken,
  };
}

/** Null when the replayed state agrees with the official snapshot; otherwise human-readable differences. */
function differences(snapshot: RunningTotals, official: HorizonSnapshot): string[] {
  const diffs: string[] = [];
  const compare = (label: string, ours: bigint, theirs: bigint): void => {
    if (ours !== theirs) diffs.push(`${label}: index ${stroopsToDecimal(ours)} vs official ${stroopsToDecimal(theirs)}`);
  };
  compare('minted', snapshot.mintedStroops, official.mintedStroops);
  compare('redeemed', snapshot.redeemedStroops, official.redeemedStroops);
  compare('circulation', snapshot.circulationStroops, official.circulationStroops);
  if (snapshot.lastEventLedger !== official.lastLedger) {
    diffs.push(`last event ledger: index ${snapshot.lastEventLedger ?? 'none'} vs official ${official.lastLedger}`);
  }
  const ourTime = snapshot.lastEventTimestamp ? Date.parse(snapshot.lastEventTimestamp) : Number.NaN;
  const officialTime = Date.parse(official.lastLedgerTimestamp);
  if (!(ourTime === officialTime)) {
    diffs.push(
      `last event timestamp: index ${snapshot.lastEventTimestamp ?? 'none'} vs official ${official.lastLedgerTimestamp}`,
    );
  }
  return diffs;
}

function isoDay(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) throw new Error(`Operation has an invalid created_at timestamp: ${timestamp}`);
  return date.toISOString().slice(0, 10);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Bring one metal up to the current official anchor. Errors are recorded in
 * the state row instead of thrown, so the caller's poll loop and the other
 * metal keep running; the API exposes `state` and `lastError` honestly.
 */
export async function syncMetal(options: IndexerOptions, metal: Metal): Promise<IndexState> {
  const { db } = options;
  const log = options.log ?? (() => {});
  const now = (): Date => (options.now ? options.now() : new Date());
  const config = METAL_CONFIG[metal];
  const timeoutMs = options.request?.timeoutMs ?? 30_000;
  const maxRetries = options.request?.maxRetries ?? 3;

  const state = ensureIndexState(db, metal);

  try {
    const client = new HorizonClient({
      mode: 'direct',
      fetchImpl: options.fetchImpl,
      timeoutMs,
      maxRetries,
    });
    const latest = await client.latest(metal);
    const official = latest.snapshot;
    if (!official) throw new Error('Horizon reported no qualifying mint or redemption event yet; nothing to verify against.');
    const target = official.lastLedger;

    // Already exactly at the anchor: verify the persisted totals again and
    // avoid touching the raw-operation history at all.
    if (state.lastEventLedger === target) {
      const diffs = differences(runningTotalsFromState(state), official);
      const at = now().toISOString();
      state.lastAttemptAt = at;
      state.updatedAt = at;
      state.targetLedger = target;
      if (diffs.length === 0) {
        state.status = 'live';
        state.verified = true;
        state.verifiedLedger = target;
        state.verifiedAt = at;
        state.lastError = null;
        writeIndexState(db, state);
        log(`[${metal}] verified at ledger ${formatLedger(target)} · circulation ${stroopsToDecimal(stateToCirculation(state))} ${metal}`);
      } else {
        state.status = 'degraded';
        state.verified = false;
        state.verifiedLedger = target;
        state.verifiedAt = at;
        state.lastError = `Official snapshot mismatch at ledger ${target}: ${diffs.join('; ')}`;
        writeIndexState(db, state);
        log(`[${metal}] MISMATCH at ledger ${formatLedger(target)}: ${diffs.join('; ')}`);
      }
      return state;
    }

    if (state.lastEventLedger !== null && state.lastEventLedger > target) {
      throw new Error(
        `Local index is ahead of the official anchor (last event ledger ${formatLedger(state.lastEventLedger)} > ${formatLedger(target)}); refusing to scan backwards.`,
      );
    }

    const startedAt = now().toISOString();
    state.status = state.verifiedAt ? 'catching_up' : 'backfilling';
    state.lastError = null;
    state.targetLedger = target;
    state.lastAttemptAt = startedAt;
    state.updatedAt = startedAt;
    writeIndexState(db, state);
    log(
      `[${metal}] ${state.status === 'backfilling' ? 'backfilling' : 'catching up'} to ledger ${formatLedger(target)} from cursor ${state.cursor ?? '(genesis)'}`,
    );

    const accumulator = new CirculationAccumulator(config.accounts, {
      collectEvents: true,
      initialState: runningTotalsFromState(state),
    });
    const insertEvent = db.prepare(INSERT_EVENT);
    const bumpProgress = db.prepare(BUMP_PROGRESS);

    let nextUrl: string | null = pageUrl(config.horizonUrl, state.cursor);
    let stop = false;
    let pagesThisRun = 0;
    let processedThisRun = 0;
    let lastToken = state.cursor;
    let lastLedger = state.indexedLedger;

    while (!stop) {
      const requestedUrl = nextUrl;
      const page = await fetchOperationsPage(config.horizonUrl, nextUrl, {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries,
      });
      let stopAfterPage = false;
      let applied = 0;
      const indexedAt = now().toISOString();
      const diagnosticsBefore = accumulator.diagnostics.length;

      db.exec('BEGIN IMMEDIATE');
      try {
        for (const operation of page.records) {
          const token = String(operation.paging_token);
          const ledger = ledgerFromPagingToken(token);
          if (ledger > target) {
            stopAfterPage = true;
            break;
          }
          const event = accumulator.apply(operation);
          if (event) {
            insertEvent.run(
              metal,
              event.pagingToken,
              event.operationId,
              event.ledger,
              event.timestamp,
              isoDay(event.timestamp),
              chainKeyOf({ timestamp: event.timestamp, pagingToken: event.pagingToken, metal }),
              event.kind,
              event.operationType,
              event.amountStroops.toString(),
              stroopsToDecimal(event.amountStroops),
              stroopsToDecimal(event.mintedAfterStroops),
              stroopsToDecimal(event.redeemedAfterStroops),
              stroopsToDecimal(event.circulationAfterStroops),
              event.sourceAccount,
              event.destinationAccount,
              event.transactionHash,
              indexedAt,
            );
          }
          lastToken = token;
          lastLedger = ledger;
          applied += 1;
        }
        const snapshot = accumulator.snapshot;
        bumpProgress.run(
          lastToken,
          lastLedger,
          applied,
          stroopsToDecimal(snapshot.mintedStroops),
          stroopsToDecimal(snapshot.redeemedStroops),
          snapshot.mintEvents,
          snapshot.redemptionEvents,
          snapshot.lastEventLedger,
          snapshot.lastEventTimestamp,
          snapshot.lastEventPagingToken,
          indexedAt,
          metal,
        );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }

      pagesThisRun += 1;
      processedThisRun += applied;
      stop = stopAfterPage;

      // Malformed qualifying operations and merge candidates are not counted;
      // the shared classifier flags them for a human. Keep them visible in the
      // indexer log rather than dropping them silently.
      for (const diagnostic of accumulator.diagnostics.slice(diagnosticsBefore)) {
        log(`[${metal}] diagnostic ${diagnostic.code} at paging token ${diagnostic.pagingToken}: ${diagnostic.message}`);
      }

      if (stop) break;
      if (!page.next) break;
      if (page.next === requestedUrl) throw new Error('Horizon returned the same operations pagination link twice.');
      nextUrl = page.next;

      if (pagesThisRun % 100 === 0) {
        const progress = target > 0 ? Math.min(100, Math.floor(((lastLedger ?? 0) / target) * 100)) : 0;
        log(
          `[${metal}] ${progress}% · ${formatLedger(lastLedger ?? 0)} / ${formatLedger(target)} · page ${pagesThisRun.toLocaleString('en-US')} · ${processedThisRun.toLocaleString('en-US')} operations this run`,
        );
      }
    }

    const replay = accumulator.snapshot;
    if (replay.lastEventLedger !== target) {
      throw new Error(
        `Horizon operations ended at event ledger ${replay.lastEventLedger ?? 'none'} before the official anchor ${target}; refusing to verify a partial replay.`,
      );
    }

    const finishedAt = now().toISOString();
    const persisted = readIndexState(db, metal) ?? state;
    const diffs = differences(replay, official);
    persisted.lastAttemptAt = finishedAt;
    persisted.updatedAt = finishedAt;
    persisted.targetLedger = target;
    if (diffs.length === 0) {
      persisted.status = 'live';
      persisted.verified = true;
      persisted.verifiedLedger = target;
      persisted.verifiedAt = finishedAt;
      persisted.lastError = null;
      writeIndexState(db, persisted);
      log(
        `[${metal}] verified at ledger ${formatLedger(target)} · circulation ${stroopsToDecimal(replay.circulationStroops)} ${metal} · ${replay.mintEvents.toLocaleString('en-US')} mints + ${replay.redemptionEvents.toLocaleString('en-US')} redemptions · ${pagesThisRun.toLocaleString('en-US')} pages / ${processedThisRun.toLocaleString('en-US')} operations this run`,
      );
    } else {
      persisted.status = 'degraded';
      persisted.verified = false;
      persisted.verifiedLedger = target;
      persisted.verifiedAt = finishedAt;
      persisted.lastError = `Official snapshot mismatch at ledger ${target}: ${diffs.join('; ')}`;
      writeIndexState(db, persisted);
      log(`[${metal}] MISMATCH at ledger ${formatLedger(target)}: ${diffs.join('; ')}`);
    }
    return persisted;
  } catch (error) {
    const message = errorMessage(error).slice(0, 600);
    const failedAt = now().toISOString();
    const persisted = readIndexState(db, metal) ?? state;
    persisted.status = persisted.verifiedAt ? 'degraded' : 'backfilling';
    persisted.lastError = message;
    persisted.lastAttemptAt = failedAt;
    persisted.updatedAt = failedAt;
    writeIndexState(db, persisted);
    log(`[${metal}] sync failed: ${message}`);
    return persisted;
  }
}

function stateToCirculation(state: IndexState): bigint {
  return parseAmountToStroops(state.minted) - parseAmountToStroops(state.redeemed);
}

/** Sync every supported metal in order. Errors are captured per metal in the state rows. */
export async function syncAll(options: IndexerOptions): Promise<IndexState[]> {
  const results: IndexState[] = [];
  for (const metal of METALS) {
    results.push(await syncMetal({ ...options, db: options.db }, metal));
  }
  return results;
}
