import { METALS, type Metal } from '../src/domain/accounts';
import { chainKeyOf } from '../src/signals/ordering';
import { openSignalDb, type SignalDb } from '../server/signal/db';

/** Insert a synthetic qualifying event at a cited ledger with a given post-event circulation. */
export function addCirculationEvent(db: SignalDb, metal: Metal, ledger: number, timestamp: string, circulation: string): void {
  db.prepare(`
    INSERT INTO events (
      metal, paging_token, operation_id, ledger, timestamp, day, chain_key, kind, operation_type,
      amount_stroops, amount, minted_after, redeemed_after, circulation_after,
      source_account, destination_account, transaction_hash, indexed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'mint', 'create_account', '1', '0.0000001', ?, '0.0000000', ?, 'GSRC', 'GDST', 'test', '2026-12-24T00:00:00.000Z')
  `).run(
    metal,
    String(ledger),
    String(ledger),
    ledger,
    timestamp,
    timestamp.slice(0, 10),
    chainKeyOf({ timestamp, pagingToken: String(ledger), metal }),
    circulation,
    circulation,
  );
}

/** Mirror the on-chain circulation this project replayed at each cited ledger on 24 Dec 2026. */
export const REPLAYED_AT_AUDIT: Array<{ id: string; ledgerByMetal: Record<Metal, { ledger: number; replayed: string; timestamp: string }> }> = [
  { id: '2026-10', ledgerByMetal: { KAU: { ledger: 46115280, replayed: '2738630.0924000', timestamp: '2026-10-23T02:57:41Z' }, KAG: { ledger: 46138190, replayed: '3672140.4476000', timestamp: '2026-10-22T02:51:26Z' } } },
  { id: '2026-04', ledgerByMetal: { KAU: { ledger: 43137668, replayed: '2565133.4648000', timestamp: '2026-04-20T01:43:46Z' }, KAG: { ledger: 43174022, replayed: '3683448.0566000', timestamp: '2026-04-20T01:44:29Z' } } },
  { id: '2025-10', ledgerByMetal: { KAU: { ledger: 40147667, replayed: '2391328.8342000', timestamp: '2025-10-17T03:49:06Z' }, KAG: { ledger: 40186308, replayed: '3724726.8596000', timestamp: '2025-10-17T03:56:17Z' } } },
  { id: '2025-04', ledgerByMetal: { KAU: { ledger: 37189876, replayed: '1508101.4952000', timestamp: '2025-04-16T00:44:04Z' }, KAG: { ledger: 37227501, replayed: '3695715.1326000', timestamp: '2025-04-16T00:58:32Z' } } },
];

/** In-memory index carrying just the events needed by the Backing Verifier. */
export function syntheticBackingDb(): SignalDb {
  const db = openSignalDb(':memory:');
  for (const entry of REPLAYED_AT_AUDIT) {
    for (const metal of METALS) {
      const row = entry.ledgerByMetal[metal];
      addCirculationEvent(db, metal, row.ledger, row.timestamp, row.replayed);
    }
  }
  addCirculationEvent(db, 'KAU', 99999999, '2026-12-24T00:00:00Z', '2701485.8154000');
  addCirculationEvent(db, 'KAG', 99999999, '2026-12-24T00:00:00Z', '3662175.0396000');
  return db;
}
