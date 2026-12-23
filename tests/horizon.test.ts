import { describe, expect, it, vi } from 'vitest';
import {
  fetchOperationsPage,
  HorizonClient,
  HorizonRequestError,
  parseSnapshotPayload,
} from '../src/data/horizon';

const AUDIT_SNAPSHOT = {
  circulation: '2738630.0924000',
  mint: '134016199.8726000',
  redemption: '131277569.7802000',
  last_ledger_timestamp: '2026-10-23T02:57:41Z',
  last_ledger: 46115280,
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('snapshot payload validation', () => {
  it('parses the official audit snapshot as exact stroops', () => {
    expect(parseSnapshotPayload('KAU', 46115280, AUDIT_SNAPSHOT)).toEqual({
      available: true,
      metal: 'KAU',
      requestedLedger: 46115280,
      lastLedger: 46115280,
      lastLedgerTimestamp: '2026-10-23T02:57:41Z',
      mintedStroops: 1340161998726000n,
      redeemedStroops: 1312775697802000n,
      circulationStroops: 27386300924000n,
    });
  });

  it('keeps an empty pre-history response distinct from zero', () => {
    expect(
      parseSnapshotPayload('KAU', 1, {
        circulation: '',
        mint: '',
        redemption: '',
        last_ledger_timestamp: '',
        last_ledger: 0,
      }),
    ).toEqual({
      available: false,
      metal: 'KAU',
      requestedLedger: 1,
      message: 'No qualifying Kinesis mint or redemption event exists at or before ledger 1.',
    });
  });

  it('rejects malformed fields instead of interpreting them as zero', () => {
    for (const payload of [
      null,
      { ...AUDIT_SNAPSHOT, last_ledger: 0, mint: '1.0000000' },
      { ...AUDIT_SNAPSHOT, last_ledger: '46115280' },
      { ...AUDIT_SNAPSHOT, mint: 'not-an-amount' },
      { ...AUDIT_SNAPSHOT, last_ledger_timestamp: '' },
      { ...AUDIT_SNAPSHOT, last_ledger: 46115281 },
    ]) {
      let caught: unknown;
      try {
        parseSnapshotPayload('KAU', 46115280, payload);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HorizonRequestError);
      expect(caught).toMatchObject({ kind: 'malformed' });
    }
  });
});

describe('HorizonClient', () => {
  it('uses direct official endpoints by default and the allow-listed proxy prefix in proxy mode', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return json(AUDIT_SNAPSHOT);
    });
    const direct = new HorizonClient({ fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    const proxied = new HorizonClient({ mode: 'proxy', fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 0 });

    await direct.snapshotAtLedger('KAU', 46115280);
    await proxied.snapshotAtLedger('KAG', 46138190);

    expect(calls).toEqual([
      'https://kau-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46115280',
      '/api/horizon/kag/coin_in_circulation/ledger/46138190',
    ]);
  });

  it('loads the latest event ledger and then resolves its real timestamp', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/coin_in_circulation')) {
        return json({
          ingest_latest_ledger: 47105224,
          history_latest_ledger: 47105224,
          history_latest_ledger_closed_at: '2026-12-23T11:26:20Z',
          records: [
            {
              circulation: '2701485.8154000',
              mint: '134016699.8726000',
              redemption: '131315214.0572000',
              date: '2026-12-09T00:00:00Z',
              ledger: 46881340,
            },
          ],
        });
      }
      if (url.endsWith('/coin_in_circulation/ledger/46881340')) {
        return json({
          circulation: '2701485.8154000',
          mint: '134016699.8726000',
          redemption: '131315214.0572000',
          last_ledger_timestamp: '2026-12-09T15:07:41Z',
          last_ledger: 46881340,
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const client = new HorizonClient({ fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    const latest = await client.latest('KAU');

    expect(calls).toEqual([
      'https://kau-mainnet.kinesisgroup.io/coin_in_circulation',
      'https://kau-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46881340',
    ]);
    expect(latest.snapshot).toMatchObject({
      lastLedger: 46881340,
      lastLedgerTimestamp: '2026-12-09T15:07:41Z',
      circulationStroops: 27014858154000n,
    });
    expect(latest.indexedThroughLedger).toBe(47105224);
    expect(latest.indexedThroughClosedAt).toBe('2026-12-23T11:26:20Z');
  });

  it('parses and orders daily history records, retaining the query start date', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        records: [
          {
            circulation: '2.0000000',
            mint: '3.0000000',
            redemption: '1.0000000',
            date: '2019-03-19T00:00:00Z',
            ledger: 200,
          },
          {
            circulation: '1.0000000',
            mint: '1.0000000',
            redemption: '0.0000000',
            date: '2019-03-18T00:00:00Z',
            ledger: 100,
          },
        ],
        history_latest_ledger: 300,
        history_latest_ledger_closed_at: '2026-12-23T11:26:20Z',
      }),
    );
    const client = new HorizonClient({ fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    const history = await client.historyFrom('KAG');

    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      'https://kag-mainnet.kinesisgroup.io/coin_in_circulation?from=2019-01-01T00%3A00%3A00Z',
    );
    expect(history.records.map((record) => record.ledger)).toEqual([100, 200]);
    expect(history.records[1]).toMatchObject({
      mintedStroops: 30000000n,
      redeemedStroops: 10000000n,
      circulationStroops: 20000000n,
    });
    expect(history.indexedThroughLedger).toBe(300);
  });

  it('retries a transient HTTP failure and then returns the snapshot', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(json(AUDIT_SNAPSHOT));
    const client = new HorizonClient({ fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 1 });
    const result = await client.snapshotAtLedger('KAU', 46115280);
    expect(result.available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 4xx and reports the upstream detail without throwing floating-point values around', async () => {
    const fetchMock = vi.fn(async () => json({ detail: 'bad request detail' }, 400));
    const client = new HorizonClient({ fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 3 });
    await expect(client.snapshotAtLedger('KAU', 46115280)).rejects.toMatchObject({
      kind: 'http',
      status: 400,
      message: expect.stringContaining('bad request detail'),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('raw operation paging', () => {
  const op = {
    id: '1954210123777',
    paging_token: '1954210123777',
    transaction_successful: true,
    source_account: 'GSOURCE',
    type: 'set_options',
    created_at: '2019-03-12T01:28:08Z',
  };

  it('requests ascending successful operations and preserves a same-origin next link', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        _links: {
          next: {
            href: 'https://example.test/operations?cursor=1954210123777&limit=200&order=asc',
          },
        },
        _embedded: { records: [op] },
      }),
    );
    const page = await fetchOperationsPage('https://example.test', null, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      maxRetries: 0,
    });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      'https://example.test/operations?limit=200&order=asc&include_failed=false',
    );
    expect(page.records).toEqual([op]);
    expect(page.next).toBe('https://example.test/operations?cursor=1954210123777&limit=200&order=asc');
  });

  it('rejects a pagination link that tries to leave the configured Horizon origin', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        _links: { next: { href: 'https://not-the-node.test/operations?cursor=1' } },
        _embedded: { records: [op] },
      }),
    );
    await expect(
      fetchOperationsPage('https://example.test', null, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ kind: 'malformed' });
  });
});
