import type { CoreAccounts } from './accounts';
import {
  classifyOperation,
  type DiagnosticCode,
  type HorizonOperation,
  type QualifyingOperation,
} from './classify';
import { MAX_UINT32 } from './money';

export interface RunningTotals {
  mintedStroops: bigint;
  redeemedStroops: bigint;
  circulationStroops: bigint;
  mintEvents: number;
  redemptionEvents: number;
  mintCreateAccountEvents: number;
  mintPaymentEvents: number;
  lastEventLedger: number | null;
  lastEventTimestamp: string | null;
  lastEventPagingToken: string | null;
}

export interface CirculationEvent extends QualifyingOperation {
  index: number;
  ledger: number;
  pagingToken: string;
  operationId: string;
  transactionHash: string;
  timestamp: string;
  mintedAfterStroops: bigint;
  redeemedAfterStroops: bigint;
  circulationAfterStroops: bigint;
}

export interface DiagnosticRecord {
  code: DiagnosticCode;
  pagingToken: string;
  message: string;
}

/**
 * A Stellar TOID packs the ledger sequence into its high 32 bits:
 *   (ledger << 32) | (transaction order << 12) | operation index.
 * Horizon exposes it as an operation's numeric paging_token.
 */
export function ledgerFromPagingToken(pagingToken: string): number {
  if (!/^\d+$/.test(pagingToken)) throw new Error(`Invalid operation paging token: ${JSON.stringify(pagingToken)}.`);
  const ledger = Number(BigInt(pagingToken) >> 32n);
  if (!Number.isSafeInteger(ledger) || ledger < 1 || ledger > MAX_UINT32) {
    throw new Error(`Paging token ${pagingToken} does not contain a valid ledger sequence.`);
  }
  return ledger;
}

const EMPTY_TOTALS = (): RunningTotals => ({
  mintedStroops: 0n,
  redeemedStroops: 0n,
  circulationStroops: 0n,
  mintEvents: 0,
  redemptionEvents: 0,
  mintCreateAccountEvents: 0,
  mintPaymentEvents: 0,
  lastEventLedger: null,
  lastEventTimestamp: null,
  lastEventPagingToken: null,
});

/**
 * Pure, exact running ledger. Nothing is stored as a float: amounts and totals
 * are integer stroops. Events are optional so the same rules can serve both a
 * low-memory sweep and an audit trail listing.
 */
export class CirculationAccumulator {
  private readonly totals: RunningTotals;

  readonly events: CirculationEvent[] = [];
  readonly diagnostics: DiagnosticRecord[] = [];

  constructor(
    private readonly accounts: CoreAccounts,
    private readonly options: {
      collectEvents?: boolean;
      /**
       * Resume a previously persisted replay. The incremental indexer reloads
       * its exact running totals so new events continue the same numbering and
       * cumulative amounts; a fresh sweep simply omits this option.
       */
      initialState?: RunningTotals;
    } = {},
  ) {
    this.totals = options.initialState ? { ...options.initialState } : EMPTY_TOTALS();
  }

  apply(operation: HorizonOperation): CirculationEvent | undefined {
    const classification = classifyOperation(operation, this.accounts);
    if (classification.kind === 'ignored') return undefined;
    if (classification.kind === 'diagnostic') {
      this.diagnostics.push({
        code: classification.code,
        pagingToken: String(operation.paging_token),
        message: classification.message,
      });
      return undefined;
    }

    const pagingToken = String(operation.paging_token);
    const ledger = ledgerFromPagingToken(pagingToken);
    if (!operation.created_at) throw new Error(`Operation ${operation.id ?? pagingToken} has no created_at timestamp.`);

    if (classification.kind === 'mint') {
      this.totals.mintedStroops += classification.amountStroops;
      this.totals.mintEvents += 1;
      if (classification.operationType === 'create_account') this.totals.mintCreateAccountEvents += 1;
      else this.totals.mintPaymentEvents += 1;
    } else {
      this.totals.redeemedStroops += classification.amountStroops;
      this.totals.redemptionEvents += 1;
    }
    this.totals.circulationStroops = this.totals.mintedStroops - this.totals.redeemedStroops;
    this.totals.lastEventLedger = ledger;
    this.totals.lastEventTimestamp = operation.created_at;
    this.totals.lastEventPagingToken = pagingToken;

    if (this.totals.circulationStroops < 0n) {
      throw new Error(`Reconstructed circulation became negative at operation ${operation.id ?? pagingToken}; refusing to continue.`);
    }

    const event: CirculationEvent = {
      ...classification,
      index: this.totals.mintEvents + this.totals.redemptionEvents,
      ledger,
      pagingToken,
      operationId: operation.id ?? pagingToken,
      transactionHash: operation.transaction_hash ?? '',
      timestamp: operation.created_at,
      mintedAfterStroops: this.totals.mintedStroops,
      redeemedAfterStroops: this.totals.redeemedStroops,
      circulationAfterStroops: this.totals.circulationStroops,
    };
    if (this.options.collectEvents) this.events.push(event);
    return event;
  }

  get snapshot(): RunningTotals {
    return { ...this.totals };
  }

  /** Last qualifying event at or before a ledger. Returns null before the first event. */
  atLedger(ledger: number): CirculationEvent | null {
    let low = 0;
    let high = this.events.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const event = this.events[mid]!;
      if (event.ledger <= ledger) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found >= 0 ? this.events[found]! : null;
  }
}
