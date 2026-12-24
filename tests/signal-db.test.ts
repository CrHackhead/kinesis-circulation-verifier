import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SERVICE_VERSION, openSignalDb } from '../server/signal/db';
import { chainKeyOf } from '../src/signals/ordering';

describe('Supply Signals database schema', () => {
  it('keeps the service version aligned with package.json', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    expect(SERVICE_VERSION).toBe(packageJson.version);
  });

  it('creates a fresh schema v2 database with the chronological key column', () => {
    const db = openSignalDb(':memory:');
    const version = db.prepare('PRAGMA user_version').get() as { user_version?: number };
    expect(version.user_version).toBe(2);
    const columns = db.prepare('PRAGMA table_info(events)').all() as Array<{ name?: string }>;
    expect(columns.map((column) => column.name)).toContain('chain_key');
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events'").all() as Array<{ name?: string }>;
    expect(indexes.map((entry) => entry.name)).toContain('events_chain_key');
    expect((db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count?: number }).count).toBe(0);
  });

  it('migrates a v1 database in place, backfilling chain keys without losing events', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'signal-db-migration-'));
    const file = path.join(dir, 'signals.db');
    try {
      const old = new DatabaseSync(file);
      old.exec(`
        CREATE TABLE events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          metal TEXT NOT NULL,
          paging_token TEXT NOT NULL,
          operation_id TEXT NOT NULL,
          ledger INTEGER NOT NULL,
          timestamp TEXT NOT NULL,
          day TEXT NOT NULL,
          kind TEXT NOT NULL,
          operation_type TEXT NOT NULL,
          amount_stroops TEXT NOT NULL,
          amount TEXT NOT NULL,
          minted_after TEXT NOT NULL,
          redeemed_after TEXT NOT NULL,
          circulation_after TEXT NOT NULL,
          source_account TEXT NOT NULL,
          destination_account TEXT NOT NULL,
          transaction_hash TEXT NOT NULL,
          indexed_at TEXT NOT NULL,
          UNIQUE (metal, paging_token)
        );
        PRAGMA user_version = 1;
      `);
      const insert = old.prepare(`INSERT INTO events (metal, paging_token, operation_id, ledger, timestamp, day, kind, operation_type, amount_stroops, amount, minted_after, redeemed_after, circulation_after, source_account, destination_account, transaction_hash, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      insert.run('KAU', '201353822092660737', '201353822092660737', 46881340, '2026-12-09T15:07:41Z', '2026-12-09', 'redemption', 'payment', '50000000000', '5000.0000000', '134016699.8726000', '131315214.0572000', '2701485.8154000', 'GSRC', 'GDST', 'hash', '2026-12-24T00:00:00Z');
      insert.run('KAG', '1', '1', 1001, '2025-01-01T00:00:00Z', '2025-01-01', 'mint', 'create_account', '10000000', '1.0000000', '100.0000000', '0.0000000', '100.0000000', 'GSRC', 'GDST', 'hash2', '2026-12-24T00:00:00Z');
      old.close();

      const db = openSignalDb(file);
      const rows = db.prepare('SELECT metal, timestamp, paging_token, chain_key FROM events ORDER BY seq').all() as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.chain_key).toBe(
          chainKeyOf({
            timestamp: String(row.timestamp),
            pagingToken: String(row.paging_token),
            metal: String(row.metal) as 'KAU' | 'KAG',
          }),
        );
      }
      const version = db.prepare('PRAGMA user_version').get() as { user_version?: number };
      expect(version.user_version).toBe(2);
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events'").all() as Array<{ name?: string }>;
      expect(indexes.map((entry) => entry.name)).toContain('events_chain_key');
      // Re-opening an already migrated database is a no-op and keeps the rows.
      db.close();
      const again = openSignalDb(file);
      expect((again.prepare('SELECT COUNT(*) AS count FROM events').get() as { count?: number }).count).toBe(2);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
