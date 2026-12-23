import { describe, expect, it } from 'vitest';
import {
  compareIndependent,
  isEvidenceManifest,
  isMetalEvidence,
  sameSnapshotEvent,
  type EvidenceSnapshot,
} from '../src/data/evidence';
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

const evidenceSnapshot: EvidenceSnapshot = {
  id: 'audit-2026-10',
  label: 'October 2026 audit',
  ledger: 46115280,
  timestamp: '2026-10-23T02:57:41Z',
  independent: {
    minted: '134016199.8726000',
    redeemed: '131277569.7802000',
    circulation: '2738630.0924000',
  },
  horizon: {
    minted: '134016199.8726000',
    redeemed: '131277569.7802000',
    circulation: '2738630.0924000',
    lastLedger: 46115280,
    timestamp: '2026-10-23T02:57:41Z',
  },
  comparison: { matches: true, differences: [] },
  counts: { mintEvents: 1, redemptionEvents: 1, mintCreateAccountEvents: 1, mintPaymentEvents: 0 },
  eventWindow: { limit: 10, returned: 0, totalEventsAtLedger: 2 },
  events: [],
};

describe('independent proof comparison', () => {
  it('declares a match at full precision when amounts, ledger and timestamp agree', () => {
    expect(compareIndependent(official, evidenceSnapshot)).toEqual({ status: 'match', differences: [] });
    expect(sameSnapshotEvent(official, evidenceSnapshot)).toBe(true);
  });

  it('flags a deliberately altered circulation by one stroop and shows both values', () => {
    const altered: EvidenceSnapshot = {
      ...evidenceSnapshot,
      independent: { ...evidenceSnapshot.independent, circulation: '2738630.0923000' },
    };
    const result = compareIndependent(official, altered);
    expect(result.status).toBe('mismatch');
    expect(result.differences).toEqual([
      {
        field: 'Circulation',
        horizon: '27386300924000',
        independent: '27386300923000',
      },
    ]);
  });

  it('does not hide mismatches in minted, redeemed, timestamp or last ledger', () => {
    const altered: EvidenceSnapshot = {
      ...evidenceSnapshot,
      timestamp: '2026-10-23T02:57:42Z',
      independent: {
        minted: '134016199.8726001',
        redeemed: '131277569.7801999',
        circulation: '2738630.0924010',
      },
    };
    const result = compareIndependent(official, altered);
    expect(result.status).toBe('mismatch');
    expect(result.differences.map((difference) => difference.field)).toEqual([
      'Timestamp',
      'Minted',
      'Redeemed',
      'Circulation',
    ]);
  });

  it('treats a different last event ledger as a mismatch, not a formatting difference', () => {
    const altered: EvidenceSnapshot = { ...evidenceSnapshot, ledger: 46115279 };
    const result = compareIndependent(official, altered);
    expect(result.status).toBe('mismatch');
    expect(result.differences[0]).toMatchObject({ field: 'Last qualifying ledger' });
    expect(sameSnapshotEvent(official, altered)).toBe(false);
  });

  it('does not crash on a malformed bundled proof amount; it reports the mismatch', () => {
    const altered: EvidenceSnapshot = {
      ...evidenceSnapshot,
      independent: { ...evidenceSnapshot.independent, minted: 'not-a-number' },
    };
    const result = compareIndependent(official, altered);
    expect(result.status).toBe('mismatch');
    expect(result.differences.find((difference) => difference.field === 'Minted')?.independent).toContain('invalid proof value');
  });
});

describe('evidence bundle guards', () => {
  it('accepts the shape written by the CLI', () => {
    const manifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-23T00:00:00Z',
      generator: 'test',
      metals: { KAU: { file: 'kau.json', snapshots: [{ id: 'audit-2026-10', label: 'audit', ledger: 46115280 }] } },
    };
    expect(isEvidenceManifest(manifest)).toBe(true);
    expect(
      isMetalEvidence({
        schemaVersion: 1,
        generatedAt: '2026-12-23T00:00:00Z',
        metal: 'KAU',
        snapshots: [],
      }),
    ).toBe(true);
  });

  it('rejects obviously unrelated JSON so a bad deploy degrades gracefully', () => {
    expect(isEvidenceManifest(null)).toBe(false);
    expect(isEvidenceManifest({ schemaVersion: 2 })).toBe(false);
    expect(isMetalEvidence({ schemaVersion: 1, metal: 'KAU' })).toBe(false);
  });
});
