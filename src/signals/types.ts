/**
 * Wire types shared by the Supply Signals API (server/signal) and the browser
 * client (src/signals). They describe JSON only; no Node or DOM types live here.
 */
import type { Metal } from '../domain/accounts';

export type SignalState = 'backfilling' | 'catching_up' | 'live' | 'degraded';
export type EventKind = 'mint' | 'redemption';
export type OperationType = 'create_account' | 'payment';

export interface SupplyVerification {
  status: 'pending' | 'matched' | 'mismatch' | 'stale';
  checkedAt: string | null;
  checkedLedger: number | null;
}

export interface SupplyMetal {
  metal: Metal;
  minted: string;
  redeemed: string;
  circulation: string;
  mintEvents: number;
  redemptionEvents: number;
  asOfLedger: number | null;
  asOfTimestamp: string | null;
  state: SignalState;
  indexedThroughLedger: number | null;
  targetLedger: number | null;
  progress: { pagesProcessed: number; operationsProcessed: number };
  verification: SupplyVerification;
  lastAttemptAt: string | null;
  lastError: string | null;
}

export interface SupplyResponse {
  service: string;
  version: string;
  generatedAt: string;
  metals: SupplyMetal[];
}

export interface SignalEvent {
  /** Stable `metal:pagingToken` identifier. */
  id: string;
  /** Opaque cursor for keyset pagination; equals the value to pass as after/before. */
  cursor: string;
  metal: Metal;
  kind: EventKind;
  operationType: OperationType;
  amount: string;
  ledger: number;
  timestamp: string;
  pagingToken: string;
  transactionHash: string;
  sourceAccount: string;
  destinationAccount: string;
  supplyAfter: { minted: string; redeemed: string; circulation: string };
}

export interface EventsPage {
  events: SignalEvent[];
  page: {
    limit: number;
    order: 'asc' | 'desc';
    nextCursor: string | null;
    next: string | null;
  };
}

export interface SupplyDay {
  date: string;
  mints: string;
  redemptions: string;
  net: string;
  minted: string;
  redeemed: string;
  circulation: string;
  mintEvents: number;
  redemptionEvents: number;
  /** Ledger of the day's last qualifying event; null on zero-filled days before the first event. */
  lastLedger: number | null;
}

export interface DailyResponse {
  metal: Metal;
  from: string;
  to: string;
  days: SupplyDay[];
}

export interface WebhookView {
  id: string;
  url: string;
  description: string | null;
  metals: Metal[];
  kinds: EventKind[];
  minAmount: string;
  createdAt: string;
  lastEnqueuedSeq: number;
}

export interface CreateWebhookResponse {
  webhook: WebhookView;
  /** Returned once at creation; keep it to verify delivery signatures. */
  secret: string;
}

export interface DeliveryView {
  id: string;
  webhookId: string;
  type: 'supply.event' | 'webhook.test';
  eventSeq: number | null;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  createdAt: string;
  nextAttemptAt: string;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  payload: unknown;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
