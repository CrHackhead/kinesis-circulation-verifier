import { METAL_CONFIG } from '../domain/accounts';
import { formatAmount } from '../domain/money';
import type { SignalEvent, SupplyMetal } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** UTC date/time parts in a compact, locale-independent form for tables. */
export function formatEventTimestamp(iso: string): { date: string; time: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = MONTHS[date.getUTCMonth()] ?? '';
  const time = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')} UTC`;
  return { date: `${day} ${month} ${date.getUTCFullYear()}`, time };
}

/** One-line UTC timestamp used in card metadata. */
export function formatEventFull(iso: string): string {
  const parts = formatEventTimestamp(iso);
  return parts ? `${parts.date} · ${parts.time}` : iso;
}

/** HH:MM:SS UTC for "updated"/"checked" labels. */
export function formatClock(date: Date): string {
  if (Number.isNaN(date.getTime())) return '—';
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}:${String(date.getUTCSeconds()).padStart(2, '0')} UTC`;
}

export function shortAccount(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/**
 * Where the supply went: an address for mints, or the protocol destination
 * (Emission / Root) for redemptions. Addresses stay abbreviated in the table;
 * the full value is available in the cell's title and in the API.
 */
export function counterpartyLabel(
  event: Pick<SignalEvent, 'metal' | 'kind' | 'destinationAccount'>,
): string {
  if (event.kind === 'mint') return shortAccount(event.destinationAccount);
  const accounts = METAL_CONFIG[event.metal].accounts;
  if (event.destinationAccount === accounts.root) return 'Root';
  if (event.destinationAccount === accounts.emission) return 'Emission';
  return shortAccount(event.destinationAccount);
}

/** Signed, fixed four-decimal amount for the feed; exact seven decimals live in the API/title. */
export function signedAmount(event: Pick<SignalEvent, 'kind' | 'amount'>): string {
  return `${event.kind === 'mint' ? '+' : '−'}${formatAmount(event.amount, 4)}`;
}

/** Ledger progress of a backfill/catch-up, clamped at both ends. */
export function indexPercent(metal: Pick<SupplyMetal, 'indexedThroughLedger' | 'targetLedger'>): number {
  const indexed = metal.indexedThroughLedger;
  const target = metal.targetLedger;
  if (indexed === null || target === null || target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((indexed / target) * 100)));
}

export function stateLabel(metal: Pick<SupplyMetal, 'state' | 'indexedThroughLedger' | 'targetLedger'>): string {
  switch (metal.state) {
    case 'live':
      return 'Live index';
    case 'backfilling':
      return `Backfilling · ${indexPercent(metal)}%`;
    case 'catching_up':
      return `Catching up · ${indexPercent(metal)}%`;
    case 'degraded':
      return 'Degraded';
  }
}
