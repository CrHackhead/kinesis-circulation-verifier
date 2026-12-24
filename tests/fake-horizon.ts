/**
 * In-memory stand-in for the official KAU/KAG Horizon endpoints used by the
 * incremental indexer tests. It derives official snapshots with the real
 * classifier so tests can exercise paging, resume and mismatch detection
 * without touching the network.
 */
import { METAL_CONFIG, METALS, type Metal } from '../src/domain/accounts';
import type { HorizonOperation } from '../src/domain/classify';
import { CirculationAccumulator, ledgerFromPagingToken } from '../src/domain/ledger';
import { parseAmountToStroops, stroopsToDecimal } from '../src/domain/money';

export function makeToken(ledger: number, tx = 0, op = 0): string {
  return ((BigInt(ledger) << 32n) | (BigInt(tx) << 12n) | BigInt(op)).toString();
}

export function makeTimestamp(ledger: number): string {
  return new Date(Date.UTC(2025, 0, 1, 0, 0, 0) + ledger * 60_000).toISOString().replace('.000Z', 'Z');
}

export interface Tamper {
  mintedDeltaStroops?: bigint;
  redeemedDeltaStroops?: bigint;
  circulationDeltaStroops?: bigint;
  timestampSkewMs?: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export class FakeHorizon {
  readonly operations: Record<Metal, HorizonOperation[]> = { KAU: [], KAG: [] };
  private readonly anchors: Record<Metal, number | null> = { KAU: null, KAG: null };
  readonly tamper: Partial<Record<Metal, Tamper>> = {};
  /** Operation-page requests whose cursor should fail with HTTP 503. */
  readonly failingCursors = new Set<string>();
  /** Every /operations URL requested, in order. */
  readonly operationUrls: string[] = [];
  snapshotsRequested = 0;

  private accounts(metal: Metal) {
    return METAL_CONFIG[metal].accounts;
  }

  addMint(metal: Metal, ledger: number, amount: string, destination?: string, tx = 0): HorizonOperation {
    const accounts = this.accounts(metal);
    const token = makeToken(ledger, tx);
    const operation: HorizonOperation = {
      id: token,
      paging_token: token,
      transaction_successful: true,
      transaction_hash: `tx-${token}`,
      created_at: makeTimestamp(ledger),
      source_account: accounts.emission,
      type: 'create_account',
      funder: accounts.emission,
      account: destination ?? `GMINT${metal}${ledger}${tx}`,
      starting_balance: amount,
    };
    this.addOperation(metal, operation);
    return operation;
  }

  addRedemption(metal: Metal, ledger: number, amount: string, destination?: string, tx = 0): HorizonOperation {
    const accounts = this.accounts(metal);
    const token = makeToken(ledger, tx);
    const operation: HorizonOperation = {
      id: token,
      paging_token: token,
      transaction_successful: true,
      transaction_hash: `tx-${token}`,
      created_at: makeTimestamp(ledger),
      source_account: accounts.hotWallet,
      type: 'payment',
      to: destination ?? accounts.emission,
      asset_type: 'native',
      amount,
    };
    this.addOperation(metal, operation);
    return operation;
  }

  /** Any operation that the rule ignores; useful as paging filler. */
  addIgnoredPayment(metal: Metal, ledger: number, tx = 0, options: { failed?: boolean; assetType?: string } = {}): HorizonOperation {
    const token = makeToken(ledger, tx);
    const operation: HorizonOperation = {
      id: token,
      paging_token: token,
      transaction_successful: options.failed !== true,
      transaction_hash: `tx-${token}`,
      created_at: makeTimestamp(ledger),
      source_account: `GSRC${metal}${ledger}${tx}`,
      type: 'payment',
      to: `GDST${metal}${ledger}${tx}`,
      asset_type: options.assetType ?? 'native',
      amount: '7.0000000',
    };
    this.addOperation(metal, operation);
    return operation;
  }

  addOperation(metal: Metal, operation: HorizonOperation): void {
    this.operations[metal].push(operation);
  }

  /** Set the latest qualifying-event ledger that official snapshots report. */
  setAnchor(metal: Metal, ledger: number): void {
    this.anchors[metal] = ledger;
  }

  private snapshotAt(metal: Metal, ledger: number): Record<string, unknown> | null {
    const accounts = this.accounts(metal);
    const accumulator = new CirculationAccumulator(accounts, { collectEvents: true });
    for (const operation of this.sorted(metal)) {
      if (ledgerFromPagingToken(String(operation.paging_token)) > ledger) break;
      accumulator.apply(operation);
    }
    const snapshot = accumulator.snapshot;
    if (snapshot.lastEventLedger === null) return null;
    const tamper = this.tamper[metal] ?? {};
    const minted = snapshot.mintedStroops + (tamper.mintedDeltaStroops ?? 0n);
    const redeemed = snapshot.redeemedStroops + (tamper.redeemedDeltaStroops ?? 0n);
    const circulation = snapshot.circulationStroops + (tamper.circulationDeltaStroops ?? 0n);
    const timestamp = new Date(Date.parse(snapshot.lastEventTimestamp ?? '') + (tamper.timestampSkewMs ?? 0)).toISOString().replace('.000Z', 'Z');
    return {
      mint: stroopsToDecimal(minted),
      redemption: stroopsToDecimal(redeemed),
      circulation: stroopsToDecimal(circulation),
      last_ledger: snapshot.lastEventLedger,
      last_ledger_timestamp: timestamp,
    };
  }

  private sorted(metal: Metal): HorizonOperation[] {
    return [...this.operations[metal]].sort((a, b) => {
      const left = BigInt(String(a.paging_token));
      const right = BigInt(String(b.paging_token));
      return left < right ? -1 : left > right ? 1 : 0;
    });
  }

  readonly fetchImpl: typeof fetch = async (input, init): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const metal = METALS.find((candidate) => new URL(METAL_CONFIG[candidate].horizonUrl).origin === url.origin);
    if (!metal) return jsonResponse({ detail: `Unexpected origin ${url.origin}` }, 404);
    void init;

    if (url.pathname === '/coin_in_circulation') {
      this.snapshotsRequested += 1;
      const anchor = this.anchors[metal];
      if (anchor === null) return jsonResponse({ records: [], history_latest_ledger: 1 });
      const snap = this.snapshotAt(metal, anchor);
      if (!snap) return jsonResponse({ records: [], history_latest_ledger: 1 });
      return jsonResponse({
        records: [
          {
            date: `${new Date(makeTimestamp(anchor)).toISOString().slice(0, 10)}T00:00:00Z`,
            ledger: anchor,
            mint: snap.mint,
            redemption: snap.redemption,
            circulation: snap.circulation,
          },
        ],
        history_latest_ledger: anchor + 1,
        history_latest_ledger_closed_at: makeTimestamp(anchor + 1),
      });
    }

    const ledgerMatch = /^\/coin_in_circulation\/ledger\/(\d+)$/.exec(url.pathname);
    if (ledgerMatch) {
      this.snapshotsRequested += 1;
      const requested = Number(ledgerMatch[1]);
      const snap = this.snapshotAt(metal, requested);
      if (!snap) {
        return jsonResponse({ mint: '', redemption: '', circulation: '', last_ledger: 0, last_ledger_timestamp: '' });
      }
      return jsonResponse(snap);
    }

    if (url.pathname === '/operations') {
      this.operationUrls.push(url.toString());
      const cursor = url.searchParams.get('cursor');
      if (cursor !== null && this.failingCursors.has(cursor)) {
        return jsonResponse({ detail: 'Simulated Horizon outage for this cursor.' }, 503);
      }
      const limit = Number(url.searchParams.get('limit') ?? '200');
      const all = this.sorted(metal);
      const after = cursor === null ? null : BigInt(cursor);
      const filtered = after === null ? all : all.filter((operation) => BigInt(String(operation.paging_token)) > after);
      const records = filtered.slice(0, limit);
      const last = records[records.length - 1];
      const next =
        filtered.length > limit && last
          ? `${url.origin}/operations?order=asc&limit=${limit}&include_failed=false&cursor=${String(last.paging_token)}`
          : null;
      return jsonResponse({
        _embedded: { records },
        _links: { next: next ? { href: next } : undefined, self: { href: url.toString() } },
      });
    }

    return jsonResponse({ detail: `Unexpected fake Horizon path ${url.pathname}` }, 404);
  };
}

/** Deterministic test chain: mixed mints, redemptions and ignored operations. */
export function buildScenario(fake: FakeHorizon, metal: Metal, options: { blocks?: number; anchorOnLastQualifying?: boolean } = {}): { minted: bigint; redeemed: bigint; lastQualifying: number; qualifying: number } {
  const blocks = options.blocks ?? 120;
  let minted = 0n;
  let redeemed = 0n;
  let qualifying = 0;
  let lastQualifying = 0;
  for (let block = 0; block < blocks; block++) {
    const ledger = 1000 + block * 3;
    if (block % 5 === 0) {
      fake.addIgnoredPayment(metal, ledger, 0);
    }
    const mintAmount = `100.${String(block).padStart(3, '0')}0000`;
    fake.addMint(metal, ledger + 1, mintAmount);
    minted += parseAmountToStroops(mintAmount);
    qualifying += 1;
    lastQualifying = ledger + 1;
    if (block % 4 === 0) {
      const redeemAmount = '40.0000000';
      fake.addRedemption(metal, ledger + 2, redeemAmount);
      redeemed += parseAmountToStroops(redeemAmount);
      qualifying += 1;
      lastQualifying = ledger + 2;
    }
    if (block % 7 === 0) {
      fake.addIgnoredPayment(metal, ledger + 2, 1, { failed: true });
      fake.addIgnoredPayment(metal, ledger + 2, 2, { assetType: 'credit_alphanum4' });
    }
  }
  fake.setAnchor(metal, lastQualifying);
  return { minted, redeemed, lastQualifying, qualifying };
}
