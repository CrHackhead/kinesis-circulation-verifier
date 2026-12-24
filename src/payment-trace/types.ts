import type { Metal } from '../domain/accounts';
import type { EventKind, OperationType } from '../signals/types';

export type TraceDirection = 'in' | 'out' | 'self' | null;

export interface TraceQualification {
  qualifying: boolean;
  kind: EventKind | null;
  /** Short human label for the badge, e.g. "Qualifying mint" or "Not a supply mint or redemption". */
  label: string;
  /** Machine reason for ignored operations, or null when qualifying / diagnostic. */
  reason: string | null;
  /** Diagnostic message from the controller for operations needing review; null otherwise. */
  diagnostic: string | null;
}

export interface TraceOperation {
  /** Index of the operation within its transaction (0-based; Horizon order). */
  index: number;
  id: string | null;
  /** Raw Horizon operation type, e.g. "payment", "create_account". */
  type: string;
  typeLabel: string;
  successful: boolean;
  timestamp: string | null;
  ledger: number | null;
  sourceAccount: string | null;
  destinationAccount: string | null;
  /** Native KAU/KAG amount in the network's metal, seven decimals. Null when the operation carries no amount (for example an account merge). */
  amount: string | null;
  /** Direction relative to a queried address; null in transaction view. */
  direction: TraceDirection;
  transactionHash: string | null;
  qualification: TraceQualification;
}

export interface TraceQualifyingEvent {
  metal: Metal;
  kind: EventKind;
  operationType: OperationType;
  amount: string;
  sourceAccount: string;
  destinationAccount: string;
  ledger: number | null;
  timestamp: string;
  operationIndex: number;
  signalsUrl: string;
}

export interface TraceTransaction {
  hash: string;
  ledger: number | null;
  createdAt: string | null;
  successful: boolean;
  sourceAccount: string | null;
  feeCharged: string | null;
  operationCount: number | null;
  memoType: string;
  /** Sanitised public memo, or null. Never HTML; render as text. Truncated to 300 characters. */
  memo: string | null;
  memoTruncated: boolean;
}

export interface TraceTransactionNetwork {
  metal: Metal;
  status: 'found' | 'not-found' | 'error';
  error: string | null;
  horizonUrl: string;
  transaction: TraceTransaction | null;
  operations: TraceOperation[];
  qualifying: TraceQualifyingEvent[];
  otherOperations: number;
  truncated: boolean;
}

export interface PaymentTraceTransactionResponse {
  kind: 'transaction';
  hash: string;
  generatedAt: string;
  cached: boolean;
  networks: TraceTransactionNetwork[];
  warnings: string[];
  notice: string;
}

export interface TraceAddressNetwork {
  metal: Metal;
  status: 'ok' | 'not-found' | 'error';
  error: string | null;
  horizonUrl: string;
  operations: TraceOperation[];
  /** Raw operations returned by Horizon for this page. */
  returned: number;
  /** Native KAU/KAG movements shown after filtering. */
  shown: number;
  /** Other operation types returned by Horizon but not shown. */
  otherOperations: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PaymentTraceAddressResponse {
  kind: 'address';
  address: string;
  generatedAt: string;
  cached: boolean;
  limit: number;
  networks: TraceAddressNetwork[];
  warnings: string[];
  notice: string;
}

export type PaymentTraceResponse = PaymentTraceTransactionResponse | PaymentTraceAddressResponse;

export interface PaymentTraceRequestOptions {
  limit?: number;
  cursor?: string | null;
}
