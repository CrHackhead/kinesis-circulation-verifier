import type { ReactNode } from 'react';
import type { Metal } from '../domain/accounts';
import type { EvidenceSnapshot, MetalEvidence, EvidenceComparison } from '../data/evidence';
import type { HorizonSnapshot } from '../data/horizon';
import {
  formatLedger,
  formatStroops,
  formatUtcTimestamp,
} from '../domain/money';
import {
  IconAlert,
  IconCheckCircle,
  IconClock,
  IconInfo,
  IconShield,
} from './Icons';

export type ProofCheck =
  | { state: 'checking' }
  | {
      state: 'matched' | 'mismatched';
      evidence: MetalEvidence;
      snapshot: EvidenceSnapshot;
      comparison: EvidenceComparison;
    }
  | { state: 'unverified'; message: string };

interface SummaryPanelProps {
  metal: Metal;
  snapshot: HorizonSnapshot;
  contextLabel: string;
  fullPrecision: boolean;
  onTogglePrecision: (full: boolean) => void;
  proofCheck: ProofCheck;
}

function differenceValue(field: string, value: string): string {
  if (['Minted', 'Redeemed', 'Circulation'].includes(field) && /^\d+$/.test(value)) {
    return formatStroops(BigInt(value), 7);
  }
  if (field === 'Last qualifying ledger' && /^\d+$/.test(value)) return `#${formatLedger(Number(value))}`;
  return value;
}

function proofSummary(proof: ProofCheck): { tone: string; icon: ReactNode; title: string; text: string } {
  if (proof.state === 'checking') {
    return {
      tone: 'is-checking',
      icon: <span className="loading-pulse" aria-hidden="true" />,
      title: 'Checking the bundled independent reconstruction…',
      text: 'The official Horizon totals above are already loaded.',
    };
  }
  if (proof.state === 'unverified') {
    return {
      tone: 'is-unverified',
      icon: <IconInfo size={18} />,
      title: 'Official Horizon snapshot',
      text: proof.message,
    };
  }
  const generated = formatUtcTimestamp(proof.evidence.generatedAt);
  const scan = proof.evidence.scan;
  if (proof.state === 'mismatched') {
    return {
      tone: 'is-mismatched',
      icon: <IconAlert size={18} />,
      title: 'Independent reconstruction differs from Horizon',
      text: `Generated ${generated} from ${scan.successfulOperationsScanned.toLocaleString('en-US')} successful operations. Both results are shown above instead of choosing one.`,
    };
  }
  return {
    tone: 'is-matched',
    icon: <IconShield size={18} />,
    title: 'Recomputed from raw operations — matches Horizon',
    text: `${scan.successfulOperationsScanned.toLocaleString('en-US')} successful operations scanned across ${scan.pages.toLocaleString('en-US')} pages · proof generated ${generated}.`,
  };
}

export function SummaryPanel({
  metal,
  snapshot,
  contextLabel,
  fullPrecision,
  onTogglePrecision,
  proofCheck,
}: SummaryPanelProps) {
  const decimals = fullPrecision ? 7 : 4;
  const arithmeticOk = snapshot.circulationStroops === snapshot.mintedStroops - snapshot.redeemedStroops;
  const proof = proofSummary(proofCheck);

  return (
    <section className="box summary-panel" id="snapshot-summary" aria-labelledby="summary-title">
      <div className="summary-head">
        <div>
          <p className="panel-eyebrow">
            {metal} · {contextLabel}
          </p>
          <h2 id="summary-title" className="panel-title">
            Circulation snapshot
          </h2>
        </div>
        {proofCheck.state === 'matched' ? (
          <span className="status-badge is-match">
            <IconCheckCircle size={15} />
            Independent check matches
          </span>
        ) : null}
        {proofCheck.state === 'mismatched' ? (
          <span className="status-badge is-mismatch">
            <IconAlert size={15} />
            Independent check differs
          </span>
        ) : null}
        {proofCheck.state === 'checking' ? (
          <span className="status-badge is-neutral">
            <span className="loading-dot" aria-hidden="true" />
            Checking proof
          </span>
        ) : null}
        {proofCheck.state === 'unverified' ? (
          <span className="status-badge is-neutral">
            <IconInfo size={15} />
            Official snapshot only
          </span>
        ) : null}
      </div>

      {!arithmeticOk ? (
        <div className="inline-alert is-danger" role="alert">
          <IconAlert size={18} />
          <div>
            <strong>Horizon's snapshot does not add up at full precision.</strong> Minted minus redeemed is{' '}
            {formatStroops(snapshot.mintedStroops - snapshot.redeemedStroops, 7)} {metal}, but the response reports{' '}
            {formatStroops(snapshot.circulationStroops, 7)} {metal}.
          </div>
        </div>
      ) : null}

      {proofCheck.state === 'mismatched' ? (
        <div className="discrepancy-box" role="alert">
          <div className="discrepancy-title">
            <IconAlert size={17} />
            <span>What disagrees — both values are shown at full precision</span>
          </div>
          <div className="table-scroll">
            <table className="table is-fullwidth is-narrow discrepancy-table">
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col" className="num">
                    Horizon
                  </th>
                  <th scope="col" className="num">
                    Independent reconstruction
                  </th>
                </tr>
              </thead>
              <tbody>
                {proofCheck.comparison.differences.map((difference) => (
                  <tr key={`${difference.field}-${difference.horizon}`}>
                    <th scope="row">{difference.field}</th>
                    <td className="num">{differenceValue(difference.field, difference.horizon)}</td>
                    <td className="num">{differenceValue(difference.field, difference.independent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="table-container">
        <table className="table is-fullwidth circulation-table">
          <caption className="sr-only">
            Official Kinesis {metal} circulation at ledger {snapshot.lastLedger}: minted minus redeemed equals circulation.
          </caption>
          <tbody>
            <tr className="term-row is-mint">
              <th scope="row" className="term-cell">
                <div className="term">
                  <span className="term-sign" aria-hidden="true">
                    +
                  </span>
                  <div>
                    <div className="term-title">Minted</div>
                    <div className="term-desc">
                      Emission → any account except Root · native <code>create_account</code> or <code>payment</code>
                    </div>
                  </div>
                </div>
              </th>
              <td className="amount-cell" title={formatStroops(snapshot.mintedStroops, 7)}>
                {formatStroops(snapshot.mintedStroops, decimals)}
              </td>
              <td className="unit-cell">{metal}</td>
            </tr>
            <tr className="term-row is-redeem">
              <th scope="row" className="term-cell">
                <div className="term">
                  <span className="term-sign" aria-hidden="true">
                    −
                  </span>
                  <div>
                    <div className="term-title">Redeemed</div>
                    <div className="term-desc">
                      Hot Wallet → Emission or Root · native <code>payment</code> only
                    </div>
                  </div>
                </div>
              </th>
              <td className="amount-cell" title={formatStroops(snapshot.redeemedStroops, 7)}>
                {formatStroops(snapshot.redeemedStroops, decimals)}
              </td>
              <td className="unit-cell">{metal}</td>
            </tr>
            <tr className="term-row result-row">
              <th scope="row" className="term-cell">
                <div className="term">
                  <span className="term-sign" aria-hidden="true">
                    =
                  </span>
                  <div>
                    <div className="term-title">Circulation</div>
                    <div className="term-desc">Minted − Redeemed · cumulative on this network</div>
                  </div>
                </div>
              </th>
              <td className="amount-cell" title={formatStroops(snapshot.circulationStroops, 7)}>
                {formatStroops(snapshot.circulationStroops, decimals)}
              </td>
              <td className="unit-cell">{metal}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="summary-meta">
        <div className="snapshot-reference">
          <span className="reference-item">
            <span className="meta-key">Last qualifying event</span>
            <strong className="mono">#{formatLedger(snapshot.lastLedger)}</strong>
          </span>
          <span className="reference-item">
            <IconClock size={14} />
            <span className="mono">{formatUtcTimestamp(snapshot.lastLedgerTimestamp)}</span>
          </span>
          {snapshot.requestedLedger !== snapshot.lastLedger ? (
            <span className="reference-note">
              Ledger {formatLedger(snapshot.requestedLedger)} requested · Horizon returned the last mint or redemption at or
              before it (ledger {formatLedger(snapshot.lastLedger)}). No qualifying event occurred in between.
            </span>
          ) : null}
        </div>
        <label className="precision-toggle" htmlFor="full-precision">
          <input
            id="full-precision"
            type="checkbox"
            checked={fullPrecision}
            onChange={(event) => onTogglePrecision(event.target.checked)}
          />
          <span>Full precision (7 decimals)</span>
        </label>
      </div>

      <div className={`proof-strip ${proof.tone}`} role="status" aria-live="polite">
        <span className="proof-strip-icon">{proof.icon}</span>
        <div className="proof-strip-copy">
          <strong>{proof.title}</strong>
          <span>{proof.text}</span>
        </div>
      </div>
    </section>
  );
}
