import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MetalEvidence } from '../src/data/evidence';

interface AuditFixtureEntry {
  ledger: number;
  timestamp: string;
  minted: string;
  redeemed: string;
  circulation: string;
}

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/audit-2026-10.json', import.meta.url), 'utf8'),
) as { KAU: AuditFixtureEntry; KAG: AuditFixtureEntry };

function loadEvidence(metal: 'KAU' | 'KAG'): MetalEvidence {
  return JSON.parse(
    readFileSync(new URL(`../public/evidence/${metal.toLowerCase()}.json`, import.meta.url), 'utf8'),
  ) as MetalEvidence;
}

describe.each([
  ['KAU', fixture.KAU],
  ['KAG', fixture.KAG],
] as const)('%s golden audit proof', (metal, expected) => {
  const evidence = loadEvidence(metal);

  it('reproduces the October 2026 audit ledger exactly from raw operations', () => {
    const audit = evidence.snapshots.find((snapshot) => snapshot.id === 'audit-2026-10');
    expect(audit).toBeDefined();
    expect(audit!.ledger).toBe(expected.ledger);
    expect(audit!.timestamp).toBe(expected.timestamp);
    expect(audit!.independent).toEqual({
      minted: expected.minted,
      redeemed: expected.redeemed,
      circulation: expected.circulation,
    });
    expect(audit!.horizon).toMatchObject({
      minted: expected.minted,
      redeemed: expected.redeemed,
      circulation: expected.circulation,
      lastLedger: expected.ledger,
      timestamp: expected.timestamp,
    });
    expect(audit!.comparison).toEqual({ matches: true, differences: [] });
  });

  it('ends the audit event window on the exact snapshot event and exposes consistent counts', () => {
    const audit = evidence.snapshots.find((snapshot) => snapshot.id === 'audit-2026-10')!;
    const lastEvent = audit.events.at(-1);
    expect(lastEvent).toBeDefined();
    expect(lastEvent!.ledger).toBe(expected.ledger);
    expect(lastEvent!.circulationAfter).toBe(expected.circulation);
    expect(lastEvent!.mintedAfter).toBe(expected.minted);
    expect(lastEvent!.redeemedAfter).toBe(expected.redeemed);
    expect(audit.eventWindow.totalEventsAtLedger).toBe(audit.counts.mintEvents + audit.counts.redemptionEvents);
    expect(audit.eventWindow.returned).toBe(Math.min(audit.eventWindow.limit, audit.eventWindow.totalEventsAtLedger));
  });

  it('contains a matching latest proof and no unresolved diagnostics', () => {
    const latest = evidence.snapshots.find((snapshot) => snapshot.id === 'latest');
    expect(latest).toBeDefined();
    expect(latest!.comparison.matches).toBe(true);
    expect(latest!.comparison.differences).toEqual([]);
    expect(evidence.scan.diagnostics).toEqual([]);
    expect(evidence.metal).toBe(metal);
    expect(evidence.scan.successfulOperationsScanned).toBeGreaterThan(10_000);
    expect(evidence.scan.pages).toBeGreaterThan(100);
    expect(latest!.events.length).toBeGreaterThan(0);
  });

  it('has exact audit event counts matching Kinesis Horizon', () => {
    const audit = evidence.snapshots.find((snapshot) => snapshot.id === 'audit-2026-10')!;
    if (metal === 'KAU') {
      // Observed at ledger 46,115,280; exact values catch a silently changed counting rule.
      expect(audit.counts).toEqual({
        mintEvents: 163802,
        redemptionEvents: 14866,
        mintCreateAccountEvents: 159345,
        mintPaymentEvents: 4457,
      });
    } else {
      expect(audit.counts).toEqual({
        mintEvents: 9747,
        redemptionEvents: 837,
        mintCreateAccountEvents: 8286,
        mintPaymentEvents: 1461,
      });
    }
  });
});
