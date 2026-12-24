import type { Metal } from '../domain/accounts';
import { METAL_CONFIG } from '../domain/accounts';
import type { EvidenceSnapshot, MetalEvidence } from '../data/evidence';
import type { EvidenceBundleStatus } from '../hooks/useEvidenceBundle';
import {
  formatAmount,
  formatLedger,
  formatUtcTimestamp,
} from '../domain/money';
import { downloadJsonFile } from '../lib/download';
import { IconAlert, IconCheckCircle, IconDownload, IconInfo } from './Icons';

interface EventsPanelProps {
  metal: Metal;
  evidence: MetalEvidence | undefined;
  evidenceSnapshot: EvidenceSnapshot | null;
  bundleStatus: EvidenceBundleStatus;
  bundleError: string | null;
  officialLastLedger: number;
  onShowMethod: () => void;
}

function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="loading-block" role="status">
      <span className="loading-pulse" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

function EmptyProof({
  metal,
  bundleStatus,
  bundleError,
  officialLastLedger,
  onShowMethod,
}: {
  metal: Metal;
  bundleStatus: EvidenceBundleStatus;
  bundleError: string | null;
  officialLastLedger: number;
  onShowMethod: () => void;
}) {
  if (bundleStatus === 'loading') return <LoadingBlock label="Loading the bundled independent proof…" />;
  const command = `npm run verify -- --metal ${metal} --evidence-out public/evidence --extra-ledger ${officialLastLedger}`;
  return (
    <div className="empty-proof">
      <div className="empty-proof-icon">
        {bundleStatus === 'error' ? <IconAlert size={20} /> : <IconInfo size={20} />}
      </div>
      <div>
        <h4>Independent proof is not bundled for this snapshot</h4>
        {bundleStatus === 'error' ? (
          <p>{bundleError ?? 'The proof bundle could not be loaded.'} Horizon's official figures above are unaffected.</p>
        ) : (
          <p>
            The totals above are still the unmodified official Horizon response. A bundled proof exists for the October 2026 audit
            snapshot and the latest snapshot when the bundle was generated. To reproduce this ledger from raw operations, run:
          </p>
        )}
        <pre className="cli-command">
          <code>{command}</code>
        </pre>
        <p className="empty-proof-small">
          Every run checks the current official latest snapshot as well. See{' '}
          <button type="button" className="link-button" onClick={onShowMethod}>
            how this is calculated
          </button>{' '}
          for the exact accounting rule.
        </p>
      </div>
    </div>
  );
}

export function EventsPanel({
  metal,
  evidence,
  evidenceSnapshot,
  bundleStatus,
  bundleError,
  officialLastLedger,
  onShowMethod,
}: EventsPanelProps) {
  if (!evidenceSnapshot || !evidence) {
    return (
      <EmptyProof
        metal={metal}
        bundleStatus={bundleStatus}
        bundleError={bundleError}
        officialLastLedger={officialLastLedger}
        onShowMethod={onShowMethod}
      />
    );
  }

  const { counts, events, eventWindow } = evidenceSnapshot;
  const mismatched = !evidenceSnapshot.comparison.matches;

  function downloadProof(): void {
    downloadJsonFile(`${metal.toLowerCase()}-circulation-proof-${evidenceSnapshot!.ledger}.json`, {
      schemaVersion: 1,
      kind: 'kinesis-circulation-proof',
      generatedAt: evidence!.generatedAt,
      generator: evidence!.generator,
      metal,
      network: evidence!.network,
      accounts: evidence!.accounts,
      scan: evidence!.scan,
      snapshot: evidenceSnapshot,
    });
  }

  return (
    <div role="tabpanel" id="panel-events" aria-labelledby="tab-events">
      <div className="section-heading-row">
        <div>
          <p className="section-eyebrow">Independent audit trail</p>
          <h3 className="section-title">Reconciliation events</h3>
          <p className="section-desc">
            The latest {eventWindow.returned} of {eventWindow.totalEventsAtLedger.toLocaleString('en-US')} qualifying events at or before ledger{' '}
            {formatLedger(evidenceSnapshot.ledger)}. Each row is one operation, with the cumulative totals immediately after it.
          </p>
        </div>
        <button type="button" className="button is-small proof-download" onClick={downloadProof}>
          <IconDownload size={15} />
          <span>Download proof JSON</span>
        </button>
      </div>

      {mismatched ? (
        <div className="inline-alert is-danger" role="alert">
          <IconAlert size={18} />
          <div>
            <strong>This proof does not match Horizon.</strong> Review the differences below before relying on the snapshot.
          </div>
        </div>
      ) : null}

      <div className="evidence-facts" aria-label="Reconstruction counts at this snapshot">
        <span className="fact-pill">
          {mismatched ? <IconAlert size={14} /> : <IconCheckCircle size={14} />}
          {mismatched ? 'Mismatch recorded' : 'Reconstruction matches Horizon'}
        </span>
        <span>
          <strong>{counts.mintEvents.toLocaleString('en-US')}</strong> mint events{' '}
          <span className="fact-detail">
            ({counts.mintCreateAccountEvents.toLocaleString('en-US')} create account ·{' '}
            {counts.mintPaymentEvents.toLocaleString('en-US')} payment)
          </span>
        </span>
        <span className="fact-separator" aria-hidden="true">
          ·
        </span>
        <span>
          <strong>{counts.redemptionEvents.toLocaleString('en-US')}</strong> redemption events
        </span>
      </div>

      <p className="mobile-scroll-hint">Swipe the table sideways to see all running totals →</p>
      <div className="table-scroll events-scroll">
        <table className="table is-fullwidth is-narrow events-table">
          <caption className="sr-only">
            Most recent qualifying Kinesis {metal} mint and redemption operations with exact running totals.
          </caption>
          <thead>
            <tr>
              <th scope="col">Ledger</th>
              <th scope="col">UTC time</th>
              <th scope="col">Event</th>
              <th scope="col">Operation</th>
              <th scope="col" className="num">
                Amount ({metal})
              </th>
              <th scope="col" className="num">
                Minted after
              </th>
              <th scope="col" className="num">
                Redeemed after
              </th>
              <th scope="col" className="num">
                Circulation after
              </th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => {
              const anchor = event.index === eventWindow.totalEventsAtLedger;
              return (
                <tr key={`${event.pagingToken}-${event.index}`} className={anchor ? 'is-anchor-event' : undefined}>
                  <td className="mono ledger-cell">{formatLedger(event.ledger)}</td>
                  <td className="timestamp-cell">{formatUtcTimestamp(event.timestamp).replace(/ UTC$/, '')}</td>
                  <td>
                    <span
                      className={`event-tag ${event.kind === 'mint' ? 'is-mint' : 'is-redeem'}`}
                      title={`${event.sourceAccount} → ${event.destinationAccount}`}
                    >
                      {event.kind === 'mint' ? 'Mint' : 'Redeem'}
                    </span>
                  </td>
                  <td className="operation-cell">
                    {event.operationType === 'create_account' ? 'Create account' : 'Payment'}
                  </td>
                  <td className={`num amount-event ${event.kind === 'mint' ? 'is-mint' : 'is-redeem'}`}>
                    {event.kind === 'mint' ? '+' : '−'}
                    {formatAmount(event.amount, 7)}
                  </td>
                  <td className="num">{formatAmount(event.mintedAfter, 7)}</td>
                  <td className="num">{formatAmount(event.redeemedAfter, 7)}</td>
                  <td className="num strong-number">{formatAmount(event.circulationAfter, 7)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="table-note">
        Showing a recent window for this snapshot. The full scan read{' '}
        <strong>{evidence.scan.successfulOperationsScanned.toLocaleString('en-US')}</strong> successful{' '}
        {METAL_CONFIG[metal].name} operations over {evidence.scan.pages.toLocaleString('en-US')} Horizon pages. Use the CLI's{' '}
        <code>--events-out</code> option for the complete event-by-event CSV.
      </p>
    </div>
  );
}
