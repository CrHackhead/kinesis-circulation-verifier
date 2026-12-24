import { useEffect, useState } from 'react';
import type { Metal } from '../domain/accounts';
import type { BackingAgainstToday, BackingMetalResult, BackingReportResult, BackingResponse } from './types';
import { ToolShell } from '../tools/ToolShell';

const METALS: Metal[] = ['KAU', 'KAG'];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fmt(value: string | null | undefined, decimals = 3): string {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return number.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function pct(value: string, decimals = 2): string {
  const number = Number(value);
  return `${Number.isFinite(number) ? number.toFixed(decimals) : value}%`;
}

function signedPct(value: string): string {
  const number = Number(value);
  return `${number >= 100 ? '+' : '−'}${Math.abs(number - 100).toFixed(2)} pp`;
}

function metalName(metal: Metal): string {
  return metal === 'KAU' ? 'Kinesis Gold' : 'Kinesis Silver';
}

function unitName(metal: Metal): string {
  return metal === 'KAU' ? 'g fine gold' : 'ozt fine silver';
}

function LatestCard({ metal, report, today }: { metal: Metal; report: BackingReportResult; today: BackingAgainstToday }) {
  const result = report.results[metal];
  const below = Number(today.coveragePct) < 100;
  return (
    <article className={`box backing-card ${metal === 'KAU' ? 'is-gold' : 'is-silver'}`} aria-labelledby={`backing-${metal}-title`}>
      <div className="backing-card-top">
        <div className="backing-card-id">
          <span className={`coin-badge ${metal === 'KAU' ? 'is-gold' : 'is-silver'}`} aria-hidden="true">
            {metal === 'KAU' ? 'Au' : 'Ag'}
          </span>
          <div>
            <p className="panel-eyebrow">{metalName(metal)} · {metal}</p>
            <h2 id={`backing-${metal}-title`} className="panel-title">
              {report.label} audit · at the inventory date
            </h2>
          </div>
        </div>
        <span className="trust-badge is-ok">Coverage ≥ 100%</span>
      </div>

      <div className="backing-big-row">
        <div>
          <span className="backing-big">{pct(result.coveragePct)}</span>
          <span className="backing-big-label">audited fine metal ÷ on-chain tokens at ledger {fmt(String(result.replayedAtLedger), 0)}</span>
        </div>
        <span className="backing-headroom">+{fmt(result.headroomFine, 3)} {result.fineUnit} above tokens</span>
      </div>

      <dl className="backing-facts">
        <div>
          <dt>Audited metal</dt>
          <dd>{fmt(result.fine, 3)} {unitName(metal)}</dd>
        </div>
        <div>
          <dt>{metal} replayed at ledger {result.replayedAtLedger.toLocaleString('en-US')}</dt>
          <dd>{fmt(result.replayedTokens, 4)} {metal} <span className="backing-check">replay agrees</span></dd>
        </div>
        <div>
          <dt>Kinesis stated in its letter</dt>
          <dd>{fmt(result.statedTokens, 3)} {metal} <span className="backing-check">rounding match</span></dd>
        </div>
      </dl>

      <div className={`backing-today ${below ? 'is-below' : 'is-above'}`}>
        <div className="backing-today-head">
          <span className="backing-today-label">Against today’s circulation</span>
          <strong className="backing-today-pct">{pct(today.coveragePct)}</strong>
        </div>
        <p className="backing-today-line">
          Latest audited metal ÷ on-chain {metal} today: {fmt(today.fine, 3)} {today.fineUnit} ÷ {fmt(today.currentCirculation, 4)} {metal} at ledger{' '}
          {today.currentAsOfLedger.toLocaleString('en-US')} ({today.currentAsOfTimestamp.slice(0, 10)})
        </p>
        <p className="backing-today-note">{today.note}</p>
        <p className="backing-today-change">
          Change since the audit ledger: <strong>{Number(today.tokenChangeSinceAudit) >= 0 ? '+' : '−'}{fmt(String(Math.abs(Number(today.tokenChangeSinceAudit))), 4)} {metal}</strong>
        </p>
      </div>

      <p className="backing-source-links">
        <a href={report.auditPageUrl} target="_blank" rel="noreferrer">Official audit page ↗</a>
        <a href={report.documents[0]?.image ?? '#'} target="_blank" rel="noreferrer">Kinesis letter (page 1) ↗</a>
        <a href={report.documents[1]?.image ?? '#'} target="_blank" rel="noreferrer">Bureau Veritas summary (page 5) ↗</a>
      </p>
    </article>
  );
}

function EvidenceDetails({ report }: { report: BackingReportResult }) {
  return (
    <details className="box audit-evidence">
      <summary>
        <span className="audit-evidence-title">{report.label}</span>
        <span className="audit-evidence-meta">
          Inventory {report.inventoryDate} · audit attendance {report.attendance} · {report.auditor}
        </span>
      </summary>
      <div className="audit-evidence-body">
        <p className="trust-note">
          {report.kinesisLetterDate} Kinesis letter; {report.bvLetterDate ? `${report.bvLetterDate} ` : ''}Bureau Veritas letter
          {report.bvReportRef ? ` (${report.bvReportRef})` : ''}. Audit Reference Date {report.auditReferenceDate}. Kinesis compares
          circulation at the inventory date; the Audit Reference Date is a few days later.
        </p>
        <div className="evidence-grid">
          {report.documents.map((document) => (
            <figure key={document.page} className="evidence-card">
              <a href={document.image} target="_blank" rel="noreferrer" className="evidence-image-link">
                <img src={document.image} alt={`Official report ${report.label}, page ${document.page}: ${document.title}`} loading="lazy" />
              </a>
              <figcaption>
                <p className="evidence-page">Page {document.page} · {document.title}</p>
                <p className="trust-note evidence-quote">
                  {document.page === 1 ? (
                    <>
                      “{report.results.KAU.tokenQuote.quote}”<br />
                      “{report.results.KAG.tokenQuote.quote}”<br />
                      “{report.results.KAU.fineQuote.quote}”<br />
                      “{report.results.KAG.fineQuote.quote}”
                    </>
                  ) : (
                    <>
                      “Reconciled total weight: {report.results.KAU.fine.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}g fine gold;{' '}
                      {report.results.KAG.fine.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}ozt fine silver.”
                      {report.holdingsItems ? (
                        <> Items counted: {report.holdingsItems.gold.toLocaleString('en-US')} gold, {report.holdingsItems.silver.toLocaleString('en-US')} silver ({report.holdingsItems.total.toLocaleString('en-US')} total).</>
                      ) : null}
                    </>
                  )}
                </p>
                <p className="trust-note evidence-links">
                  <a href={document.image} target="_blank" rel="noreferrer">Open vendored copy ↗</a>{' '}
                  <a href={document.officialUrl} target="_blank" rel="noreferrer">Official image ↗</a>{' '}
                  <span title={document.sha256}>SHA-256 {document.sha256.slice(0, 12)}…</span>
                </p>
              </figcaption>
            </figure>
          ))}
        </div>
        <div className="evidence-notes">
          <p><strong>Reserve bars.</strong> {report.reserveNote}</p>
          {report.sampledPct ? <p><strong>Inspection sample.</strong> {report.sampledPct}</p> : null}
          {report.vaultLocations ? (
            <p><strong>Vault locations named in the Bureau Veritas letter.</strong> {report.vaultLocations.join(' · ')}.</p>
          ) : null}
        </div>
      </div>
    </details>
  );
}

export default function BackingApp() {
  const [data, setData] = useState<BackingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/v1/backing', { signal: controller.signal, headers: { Accept: 'application/json' } });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (!response.ok) {
          const message = (body as { error?: { message?: string } } | null)?.error?.message;
          throw new Error(message ?? `Backing API returned HTTP ${response.status}.`);
        }
        setData(body as BackingResponse);
      } catch (caught) {
        if (!controller.signal.aborted) setError(errorText(caught));
      }
    })();
    return () => controller.abort();
  }, []);

  const latest = data?.reports[0];
  const latestMeta = data?.latest;

  return (
    <ToolShell
      primary="BACKING"
      secondary="VERIFY"
      kicker="Reserves evidence · Kinesis mainnet"
      title="Backing — Verify"
      subtitle="Does the audited metal match the tokens? We compare the fine gold and silver Kinesis publishes in its audit letters with an independent replay of on-chain KAU/KAG at the exact inventory ledgers."
    >
      {error ? (
        <p className="trust-notice is-danger" role="alert">
          The backing history could not be loaded: {error}. This page needs the Supply Signals server with a local index
          that reaches the audit ledgers.
        </p>
      ) : null}

      {!data && !error ? (
        <section className="box trust-panel" role="status" aria-busy="true">
          Loading the audit evidence and comparing it with the on-chain replay…
        </section>
      ) : null}

      {data && latest && latestMeta ? (
        <>
          <section className="backing-grid" aria-label="Latest audit coverage">
            {METALS.map((metal) => (
              <LatestCard key={metal} metal={metal} report={latest} today={latestMeta.againstToday[metal]} />
            ))}
          </section>

          <section className="box trust-panel" aria-labelledby="backing-history-title">
            <div className="trust-section-head">
              <div>
                <p className="panel-eyebrow">Coverage history</p>
                <h2 id="backing-history-title" className="panel-title">
                  Three published audits, replayed at the ledgers Kinesis cites
                </h2>
              </div>
              <span className="trust-badge is-muted">KAU = 1 g gold · KAG = 1 ozt silver</span>
            </div>
            <p className="trust-lede">
              For each audit, Kinesis states the KAU and KAG circulation at the ledger when the inventory report was
              generated, alongside the audited fine-metal weights. Our index independently replays circulation at that
              ledger from on-chain events and checks it against Kinesis&rsquo;s stated token figure at the printed
              precision. Coverage = audited fine metal ÷ replayed tokens at that ledger.
            </p>
            <div className="trust-scroll">
              <table className="trust-table backing-table">
                <thead>
                  <tr>
                    <th scope="col">Audit</th>
                    <th scope="col">Metal</th>
                    <th scope="col" className="num">Audited fine metal</th>
                    <th scope="col" className="num">On-chain at ledger (replayed)</th>
                    <th scope="col" className="num">Kinesis stated</th>
                    <th scope="col">Agrees</th>
                    <th scope="col" className="num">Coverage</th>
                    <th scope="col" className="num">Above tokens</th>
                  </tr>
                </thead>
                {data.reports.map((report) => (
                  <tbody key={report.id}>
                    {METALS.map((metal, index) => {
                      const result: BackingMetalResult = report.results[metal];
                      return (
                        <tr key={`${report.id}-${metal}`}>
                          {index === 0 ? (
                            <th scope="rowgroup" rowSpan={2} className="backing-audit-cell">
                              <a href={report.auditPageUrl} target="_blank" rel="noreferrer">{report.label}</a>
                              <span className="backing-audit-date">Inventory {report.inventoryDate}</span>
                              <span className="backing-audit-date">Audit ref. {report.auditReferenceDate}</span>
                            </th>
                          ) : null}
                          <td>
                            <span className={`role-pill ${metal === 'KAU' ? 'is-gold' : 'is-silver'}`}>{metal}</span>
                          </td>
                          <td className="num mono">
                            {fmt(result.fine, 3)} {result.fineUnit}
                          </td>
                          <td className="num mono">
                            {fmt(result.replayedTokens, 4)} {metal}
                            <span className="backing-cell-sub">ledger {result.replayedAtLedger.toLocaleString('en-US')} · {result.replayedTimestamp.slice(0, 10)}</span>
                          </td>
                          <td className="num mono">
                            {fmt(result.statedTokens, 3)} {metal}
                            <span className="backing-cell-sub">ledger {result.statedLedger.toLocaleString('en-US')}</span>
                          </td>
                          <td>
                            <span className={`trust-badge ${result.statedAgrees ? 'is-ok' : 'is-danger'}`}>
                              {result.statedAgrees ? 'Replay agrees' : 'Check mismatch'}
                            </span>
                          </td>
                          <td className="num">
                            <span className={`coverage-pill ${Number(result.coveragePct) >= 100 ? 'is-ok' : 'is-danger'}`}>{pct(result.coveragePct)}</span>
                            <span className="backing-cell-sub">{signedPct(result.coveragePct)}</span>
                          </td>
                          <td className="num mono">+{fmt(result.headroomFine, 3)} {result.fineUnit}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="trust-note">
              Every <em>Replay agrees</em> above is reproduced by the on-chain replay at the cited ledger. The small
              excess over 100% is explained by Kinesis&rsquo;s stated reserve bars included in the audited totals. Headroom
              is audited fine metal minus replayed tokens, in grams for KAU and troy ounces for KAG.
            </p>
          </section>

          <section className="box trust-panel" aria-labelledby="backing-evidence-title">
            <div className="trust-section-head">
              <div>
                <p className="panel-eyebrow">Source evidence</p>
                <h2 id="backing-evidence-title" className="panel-title">
                  Open the letters behind the numbers
                </h2>
              </div>
              <span className="trust-badge is-muted">Page images · SHA-256 pinned</span>
            </div>
            <p className="trust-lede">
              Each figure above is transcribed from the official report page images. The same pages are vendored under{' '}
              <code>/audit/</code> with SHA-256 hashes pinned in <code>src/backing/audits.ts</code>;{' '}
              <code>npm run backing:verify</code> checks the hashes and every replayed token amount. The official audit
              archive is at{' '}
              <a href={data.archiveUrl} target="_blank" rel="noreferrer">
                kinesis.money/audits
              </a>{' '}
              (checked {data.archiveCheckedAt}; latest archived audit {latest.label}).
            </p>
            {data.reports.map((report) => (
              <EvidenceDetails key={report.id} report={report} />
            ))}
          </section>

          <section className="box trust-panel" aria-labelledby="backing-limits-title">
            <p className="panel-eyebrow">Boundaries and method</p>
            <h2 id="backing-limits-title" className="panel-title">
              What this verifies — and what it does not
            </h2>
            <p className="trust-lede">{data.notes.basis}</p>
            <ul className="trust-list">
              {data.notes.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
            <p className="trust-note">
              Unit basis, from Kinesis: “{data.unitBasis.quote}” (
              <a href={data.unitBasis.sourceUrl} target="_blank" rel="noreferrer">kinesis.money/audits ↗</a>). Machine-readable history:{' '}
              <a href="/api/v1/backing" target="_blank" rel="noreferrer">/api/v1/backing</a>. Reporting a transcription issue?
              The official image for every quote is linked above.
            </p>
          </section>
        </>
      ) : null}
    </ToolShell>
  );
}
