import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { METALS } from '../src/domain/accounts';
import { BACKING_AUDITS } from '../src/backing/audits';
import {
  buildBackingResponse,
  coveragePercent,
  headroomFine,
  statedAgreesWithReplay,
  statedPrecisionOf,
  verifyBackingEvidence,
} from '../server/backing';
import { openSignalDb } from '../server/signal/db';
import { REPLAYED_AT_AUDIT, syntheticBackingDb } from './backing-fixture';
import { startSignalApi } from './api-test-server';
import { loadRegistry } from '../server/registry';
import { decimalToStroops, formatStroops } from '../server/statements/compute';
import { fileURLToPath as toPath } from 'node:url';

const REGISTRY_DOCUMENT = toPath(new URL('../registry/kinesis-addresses.signed.json', import.meta.url));
const REGISTRY_PUBLIC_KEY = toPath(new URL('../registry/registry-public-key.pem', import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

describe('Backing Verifier — pure comparisons', () => {
  it('classifies standard rounding at printed precision as rounded and anything beyond it as a mismatch', () => {
    expect(statedPrecisionOf('2,565,133.465', '2565133.4648000')).toBe('rounded');
    expect(statedPrecisionOf('1,508,101.495', '1508101.4952000')).toBe('rounded');
    expect(statedPrecisionOf('3,724,726.860', '3724726.8596000')).toBe('rounded');
    expect(statedPrecisionOf('1.2345', '1.2345000')).toBe('rounded');
    expect(statedPrecisionOf('1.235', '1.2345')).toBe('rounded'); // half-up at stated precision
    expect(statedPrecisionOf('1.234', '1.2344')).toBe('rounded');
    expect(statedPrecisionOf('2,565,133.466', '2565133.4648000')).toBe('mismatch');
    expect(statedPrecisionOf('1.233', '1.2345')).toBe('mismatch');
    expect(statedAgreesWithReplay('2,565,133.466', '2565133.4648000')).toBe(false);
    expect(statedAgreesWithReplay('1.235', '1.2345')).toBe(true);
  });

  it('classifies last-digit downward rounding as truncation, counts it as agreement, and keeps the exact delta', () => {
    expect(statedPrecisionOf('1.234', '1.2345')).toBe('truncated');
    expect(statedPrecisionOf('3672140.447', '3672140.4476000')).toBe('truncated');
    expect(statedAgreesWithReplay('1.234', '1.2345')).toBe(true); // precision note, not a mismatch
    expect(statedAgreesWithReplay('3672140.447', '3672140.4476000')).toBe(true);
    expect(statedPrecisionOf('1.232', '1.2345')).toBe('mismatch');
  });

  it('computes exact coverage percentages and headroom without floating point', () => {
    expect(coveragePercent('2567133.466', '2565133.4648000')).toBe('100.0780');
    expect(coveragePercent('2567133.466', '2701485.8154000')).toBe('95.0267');
    expect(coveragePercent('3688827.985', '3662175.0396000')).toBe('100.7278');
    expect(headroomFine('2567133.466', '2565133.4648000')).toBe('2000.0012000');
    expect(headroomFine('1.0000000', '2.0000000')).toBe('-1.0000000');
    expect(coveragePercent('1.0', '0.0')).toBe('0.0000');
  });
});

describe('Backing Verifier — evidence and history', () => {
  it('pins four audits to vendored page images whose SHA-256 hashes verify', () => {
    expect(BACKING_AUDITS.map((audit) => audit.id)).toEqual(['2026-10', '2026-04', '2025-10', '2025-04']);
    for (const audit of BACKING_AUDITS) {
      expect(audit.documents.map((document) => document.page)).toEqual([1, 5]);
      for (const metal of METALS) {
        const spec = audit.metals[metal];
        expect(spec.fineQuote.quote).toContain(spec.fine.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
        expect(spec.tokenQuote.quote).toContain(spec.statedTokens.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
        expect(spec.statedLedger).toBeGreaterThan(1);
      }
    }
    const result = verifyBackingEvidence(PUBLIC_DIR);
    expect(result).toEqual({ ok: true, checkedFiles: 8, issues: [] });
  });

  it('builds the audit history and today comparison from the index', () => {
    const db = syntheticBackingDb();
    const report = buildBackingResponse(db, new Date('2026-12-24T12:00:00.000Z'));
    expect(report.generatedAt).toBe('2026-12-24T12:00:00.000Z');
    expect(report.archiveCheckedAt).toBe('2026-12-24');
    expect(report.reports).toHaveLength(4);
    expect(report.reports.map((entry) => entry.id)).toEqual(['2026-10', '2026-04', '2025-10', '2025-04']);
    expect(report.latest).toMatchObject({ id: '2026-10', label: 'October 2026', inventoryDate: '2026-10-26' });

    for (const audit of report.reports) {
      for (const metal of METALS) {
        const result = audit.results[metal];
        // All eight printed figures agree at printed precision: seven by ordinary
        // round-half-up; October 2026 KAG prints .447 vs replay .4476000, a last-digit
        // truncation reported as an informational precision note rather than a mismatch.
        expect(result.statedAgrees, `${audit.id} ${metal}`).toBe(true);
        expect(result.statedPrecision, `${audit.id} ${metal}`).toBe(audit.id === '2026-10' && metal === 'KAG' ? 'truncated' : 'rounded');
        expect(result.replayedTokens).toBe(REPLAYED_AT_AUDIT.find((entry) => entry.id === audit.id)?.ledgerByMetal[metal].replayed);
        expect(result.replayedAtLedger).toBe(audit.metals[metal].statedLedger);
        expect(result.coveragePct).toBe(coveragePercent(result.fine, result.replayedTokens));
        expect(result.statedDelta).toBe(formatStroops(decimalToStroops(result.statedTokens) - decimalToStroops(result.replayedTokens)));
        expect(result.fineQuote.page).toBe(1);
        expect(result.tokenQuote.page).toBe(1);
      }
    }

    const october = report.reports[0]!;
    expect(october).toMatchObject({
      id: '2026-10',
      label: 'October 2026',
      inventoryDate: '2026-10-26',
      auditReferenceDate: '2026-10-28',
      attendance: '28 October – 3 November 2026',
      kinesisLetterDate: '2026-12-07',
      bvLetterDate: '2026-12-03',
      bvReportRef: 'UKWPM-26-006820',
    });
    expect(october.holdingsItems).toEqual({ gold: 5209, silver: 30291, total: 35500 });
    expect(october.documents.map((document) => document.page)).toEqual([1, 5]);
    expect(october.documents[0]?.sha256).toBe('5f723a91227fd79a3b78a156c6cd4d58baa12afa7b6b7d5aeba5c37241f0d645');
    expect(october.documents[1]?.sha256).toBe('6234ae4e4c70bec1376557ddbd842ec03c97ba92feb03e5b64f9870f0fe0630d');
    expect(october.results.KAU).toMatchObject({
      fine: '2741630.092',
      fineUnit: 'g',
      statedTokens: '2738630.092',
      statedLedger: 46115280,
      replayedTokens: '2738630.0924000',
      statedPrecision: 'rounded',
      statedAgrees: true,
      statedDelta: '-0.0004000',
      coveragePct: '100.1095',
      headroomFine: '2999.9996000',
    });
    expect(october.results.KAG).toMatchObject({
      fine: '3677235.278',
      fineUnit: 'ozt',
      statedTokens: '3672140.447',
      statedLedger: 46138190,
      replayedTokens: '3672140.4476000',
      statedPrecision: 'truncated',
      statedAgrees: true,
      statedDelta: '-0.0006000',
      coveragePct: '100.1387',
      headroomFine: '5094.8304000',
    });
    expect(october.reserveNote).toContain('3 × 1 kg 9999 gold bars');

    const april = report.reports[1]!;
    expect(april.results.KAU).toMatchObject({
      fine: '2567133.466',
      fineUnit: 'g',
      statedTokens: '2565133.465',
      statedLedger: 43137668,
      coveragePct: '100.0780',
      headroomFine: '2000.0012000',
      statedAgrees: true,
    });
    expect(april.results.KAG).toMatchObject({ fine: '3688827.985', fineUnit: 'ozt', statedLedger: 43174022, statedAgrees: true });
    expect(april.holdingsItems).toEqual({ gold: 6051, silver: 34263, total: 40314 });

    expect(report.latest.againstToday.KAU).toMatchObject({
      latestAuditId: '2026-10',
      currentCirculation: '2701485.8154000',
      currentAsOfLedger: 99999999,
      coveragePct: '101.4860',
      tokenChangeSinceAudit: '-37144.2770000',
    });
    expect(report.latest.againstToday.KAU.note).toMatch(/net redemptions/);
    expect(report.latest.againstToday.KAG).toMatchObject({
      latestAuditId: '2026-10',
      currentCirculation: '3662175.0396000',
      coveragePct: '100.4112',
      tokenChangeSinceAudit: '-9965.4080000',
    });
    expect(report.latest.againstToday.KAG.note).toMatch(/net redemptions/);
    expect(report.notes.limitations.join(' ')).toMatch(/Point-in-time metal/);
    expect(report.notes.limitations.join(' ')).toMatch(/Reserve bars are included/);
    expect(report.notes.limitations.join(' ')).toMatch(/3 × 1 kg 9999 gold bars/);
    expect(report.notes.limitations.join(' ')).toMatch(/October 2026 \(inventory 2026-10-26\)/);
  });

  it('refuses to claim coverage when the index does not reach the cited ledger', () => {
    const db = openSignalDb(':memory:');
    expect(() => buildBackingResponse(db)).toThrow(/no event at or before ledger/);
  });

  it('serves the history over the public, CORS-enabled API and keeps the address registry signed', async () => {
    const db = syntheticBackingDb();
    const registry = loadRegistry(REGISTRY_DOCUMENT, REGISTRY_PUBLIC_KEY);
    const api = await startSignalApi({ db, registry, now: () => new Date('2026-12-24T12:00:00.000Z') });
    try {
      const backlog = await fetch(`${api.base}/api/v1/backing`);
      expect(backlog.status).toBe(200);
      expect(backlog.headers.get('access-control-allow-origin')).toBe('*');
      const body = (await backlog.json()) as { latest: { id: string }; reports: Array<{ results: { KAU: { coveragePct: string } } }> };
      expect(body.latest.id).toBe('2026-10');
      expect(body.reports[0]?.results.KAU.coveragePct).toBe('100.1095');

      const registryResponse = await fetch(`${api.base}/api/v1/addresses`);
      expect(registryResponse.status).toBe(200);
      expect(registryResponse.headers.get('access-control-allow-origin')).toBe('*');
      const registryBody = (await registryResponse.json()) as { counts: { entries: number }; keyId: string; document: { payload: { entries: unknown[] } } };
      expect(registryBody.counts.entries).toBe(8);
      expect(registryBody.document.payload.entries).toHaveLength(8);
      expect(registryBody.keyId).toBe(registry.keyId);

      const known = registry.payload.entries.find((entry) => entry.metal === 'KAU' && entry.role === 'emission')!;
      const knownResponse = await fetch(`${api.base}/api/v1/addresses/${known.address.toLowerCase()}`);
      expect(knownResponse.status).toBe(200);
      expect(knownResponse.headers.get('access-control-allow-origin')).toBe('*');
      const knownBody = (await knownResponse.json()) as { verdict: string; entries: Array<{ role: string }> };
      expect(knownBody.verdict).toBe('known-core-account');
      expect(knownBody.entries[0]?.role).toBe('emission');

      const unknownAddress = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
      const unknownResponse = await fetch(`${api.base}/api/v1/addresses/${unknownAddress}`);
      expect(unknownResponse.status).toBe(200);
      const unknownBody = (await unknownResponse.json()) as { verdict: string; notice: string };
      expect(unknownBody.verdict).toBe('not-in-registry');
      expect(unknownBody.notice).toContain('does not mean it is unsafe');

      const secretShaped = `S${'A'.repeat(55)}`;
      const secretResponse = await fetch(`${api.base}/api/v1/addresses/${secretShaped}`);
      expect(secretResponse.status).toBe(400);
      expect(secretResponse.headers.get('access-control-allow-origin')).toBe('*');
      const secretText = await secretResponse.text();
      expect(secretText).toMatch(/secret key/i);
      expect(secretText).not.toContain(secretShaped);

      const invalid = await fetch(`${api.base}/api/v1/addresses/not-an-address`);
      expect(invalid.status).toBe(400);
      expect(((await invalid.json()) as { error: { message: string } }).error.message).toMatch(/valid Kinesis public address/i);

      const preflight = await fetch(`${api.base}/api/v1/addresses/${known.address}`, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      await api.close();
    }
  });

  it('address lookup returns 503 when no registry is loaded', async () => {
    const db = openSignalDb(':memory:');
    const api = await startSignalApi({ db });
    try {
      const response = await fetch(`${api.base}/api/v1/addresses`);
      expect(response.status).toBe(503);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('registry_unavailable');
    } finally {
      await api.close();
    }
  });
});
