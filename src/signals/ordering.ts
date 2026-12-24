/**
 * Cross-chain chronological order for Supply Signals events.
 *
 * Kinesis Gold and Silver are separate ledgers, so there is no single chain
 * sequence number for both. The public feed orders events by
 *   (UTC timestamp, zero-padded operation token, metal)
 * which is total, deterministic and independent of which metal the indexer
 * happened to backfill first. The server stores this key and hands out an
 * opaque cursor derived from it; the browser uses the same function to merge
 * refreshed pages without re-implementing the ordering rule.
 */
import type { Metal } from '../domain/accounts';

export interface ChainOrderInput {
  timestamp: string;
  pagingToken: string;
  metal: Metal;
}

const TOKEN_WIDTH = 24;

export function chainKeyOf(event: ChainOrderInput): string {
  const iso = new Date(event.timestamp).toISOString();
  return `${iso}|${event.pagingToken.padStart(TOKEN_WIDTH, '0')}|${event.metal}`;
}

/** -1 when left sorts earlier, 1 when later, 0 when equal. Plain code-unit order. */
export function compareChainKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
