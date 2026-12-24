import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SummaryPanel, type ProofCheck } from '../src/components/SummaryPanel';
import { compareIndependent, type EvidenceSnapshot, type MetalEvidence } from '../src/data/evidence';
import type { HorizonSnapshot } from '../src/data/horizon';

const official: HorizonSnapshot = {
  available: true,
  metal: 'KAU',
  requestedLedger: 46115280,
  lastLedger: 46115280,
  lastLedgerTimestamp: '2026-10-23T02:57:41Z',
  mintedStroops: 1340161998726000n,
  redeemedStroops: 1312775697802000n,
  circulationStroops: 27386300924000n,
};

const snapshot: EvidenceSnapshot = {
  id: 'audit-2026-10',
  label: 'October 2026 audit',
  ledger: 46115280,
  timestamp: '2026-10-23T02:57:41Z',
  independent: { minted: '134016199.8726000', redeemed: '131277569.7802000', circulation: '2738630.0924000' },
  horizon: {
    minted: '134016199.8726000',
    redeemed: '131277569.7802000',
    circulation: '2738630.0924000',
    lastLedger: 46115280,
    timestamp: '2026-10-23T02:57:41Z',
  },
  comparison: { matches: true, differences: [] },
  counts: { mintEvents: 163802, redemptionEvents: 14866, mintCreateAccountEvents: 159345, mintPaymentEvents: 4457 },
  eventWindow: { limit: 10, returned: 0, totalEventsAtLedger: 178668 },
  events: [],
};

const evidence: MetalEvidence = {
  schemaVersion: 1,
  generatedAt: '2026-12-23T12:01:53.891Z',
  generator: 'kinesis-circulation-verifier/0.1.0',
  metal: 'KAU',
  network: {
    name: 'Kinesis Gold',
    horizonUrl: 'https://kau-mainnet.kinesisgroup.io',
    networkPassphrase: 'Kinesis Live',
    horizonVersion: 'v2.16.1-kinesis.5',
    coreVersion: 'v18.5.0-kinesis.2',
  },
  accounts: {
    root: 'GDTYNME5HX3FCFDS4D3R3LTVH3DFLSB5HWVTV3VVL4PBGQ6SCKC7J3PD',
    emission: 'GDIENNQ3BXCTB74ZYCQAGXCY7KTGFBZGHRMUVF3ZLIW6SMAZIGX2JCCS',
    hotWallet: 'GBUBOKEFUNF4ZZQA7QJCGYF54U4N2T5VV2QAN7RWQCVS75OOI5KSVCZS',
    feePool: 'GCO75U2EVO3HKGYO2PUO2ZO7CEL52JPQL5WYUHHKPEORQSASSKT4MA3B',
  },
  scan: {
    startedAt: '2026-12-23T11:33:31.095Z',
    finishedAt: '2026-12-23T12:01:53.891Z',
    pages: 1846,
    operationsReturned: 369176,
    successfulOperationsScanned: 369176,
    lastLedgerObserved: 46881340,
    fromPagingToken: '1954210123777',
    toPagingToken: '201353822092660737',
    diagnostics: [],
  },
  snapshots: [snapshot],
};

function render(proofCheck: ProofCheck, horizon: HorizonSnapshot = official, fullPrecision = false): string {
  return renderToStaticMarkup(
    <SummaryPanel
      metal="KAU"
      snapshot={horizon}
      contextLabel="October 2026 audit snapshot"
      fullPrecision={fullPrecision}
      onTogglePrecision={() => undefined}
      proofCheck={proofCheck}
    />,
  );
}

const matched: ProofCheck = {
  state: 'matched',
  evidence,
  snapshot,
  comparison: compareIndependent(official, snapshot),
};

describe('SummaryPanel visible states', () => {
  it('renders the matched state at four decimals with full precision in the title attribute', () => {
    const html = render(matched);
    expect(html).toContain('Independent check matches');
    expect(html).toContain('Recomputed from raw operations — matches Horizon');
    expect(html).toContain('2,738,630.0924');
    expect(html).toContain('title="2,738,630.0924000"');
    expect(html).toContain('#46115280');
    expect(html).toContain('2026-10-23 02:57:41 UTC');
    expect(html).not.toContain('MISMATCH');
  });

  it('renders all seven decimals when full precision is enabled', () => {
    const html = render(matched, official, true);
    expect(html).toContain('>2,738,630.0924000<');
    expect(html).toContain('>134,016,199.8726000<');
    expect(html).toContain('>131,277,569.7802000<');
  });

  it('prominently shows both values when the independent reconstruction differs', () => {
    const altered: EvidenceSnapshot = {
      ...snapshot,
      independent: { ...snapshot.independent, circulation: '2738630.0923000' },
    };
    const comparison = compareIndependent(official, altered);
    expect(comparison.status).toBe('mismatch');
    const html = render({ state: 'mismatched', evidence, snapshot: altered, comparison });
    expect(html).toContain('Independent check differs');
    expect(html).toContain('What disagrees');
    expect(html).toContain('2,738,630.0924000');
    expect(html).toContain('2,738,630.0923000');
    expect(html).toContain('both values are shown');
  });

  it('does not hide an official arithmetic inconsistency', () => {
    const broken: HorizonSnapshot = { ...official, circulationStroops: official.circulationStroops + 1n };
    const comparison = compareIndependent(broken, snapshot);
    const html = render({ state: 'mismatched', evidence, snapshot, comparison }, broken);
    expect(html).toContain('snapshot does not add up at full precision');
    expect(html).toContain('2,738,630.0924001');
  });

  it('labels an unproved snapshot as official-only rather than claiming a match', () => {
    const html = render({
      state: 'unverified',
      message: 'No independent reconstruction is bundled for this ledger.',
    });
    expect(html).toContain('Official snapshot only');
    expect(html).toContain('No independent reconstruction is bundled for this ledger.');
    expect(html).not.toContain('Independent check matches');
    expect(html).not.toContain('Independent check differs');
  });

  it('shows the latest ledger lookup as the last qualifying event when a custom ledger falls between events', () => {
    const lookup: HorizonSnapshot = { ...official, requestedLedger: 46110000, lastLedger: 46102369 };
    const html = render({ state: 'unverified', message: 'Not bundled.' }, lookup);
    expect(html).toContain('Ledger 46110000 requested');
    expect(html).toContain('ledger 46102369');
    expect(html).toContain('#46102369');
    expect(html).not.toContain('Ledger 46,110,000 requested');
    expect(html).toContain('No qualifying event occurred in between');
  });
});
