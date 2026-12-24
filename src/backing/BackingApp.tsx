import { useEffect, useState } from 'react';
import type { Metal } from '../domain/accounts';
import { formatLedger } from '../domain/money';
import type {
  BackingAgainstToday,
  BackingMetalResult,
  BackingReportResult,
  BackingResponse,
  BackingWatchView,
} from './types';
import { ToolShell } from '../tools/ToolShell';

const METALS: Metal[] = ['KAU', 'KAG'];
const STATIC_MODE = import.meta.env.VITE_STATIC_TRUST === 'true';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  const body = await readJson(response);
  if (!response.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request to ${url} returned HTTP ${response.status}.`);
  }
  return body;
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

function signedQuantity(value: string | number, decimals = 4): string {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return '—';
  const absolute = Math.abs(number).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${number < 0 ? '−' : number > 0 ? '+' : ''}${absolute}`;
}

function decimalsIn(value: string): number {
  const dot = value.indexOf('.');
  return dot < 0 ? 0 : value.length - dot - 1;
}

function formatSpan(ms: number): string {
  if (ms > 0 && ms % 86_400_000 === 0) return `${ms / 86_400_000} day${ms === 86_400_000 ? '' : 's'}`;
  if (ms > 0 && ms % 3_600_000 === 0) return `${ms / 3_600_000} hour${ms === 3_600_000 ? '' : 's'}`;
  if (ms > 0 && ms % 60_000 === 0) return `${ms / 60_000} min${ms === 60_000 ? '' : 's'}`;
  return `${Math.max(1, Math.round(ms / 1000))} s`;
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
        <span className={`backing-headroom ${Number(result.headroomFine) < 0 ? 'is-short' : ''}`}>
          {signedQuantity(result.headroomFine, 3)} {result.fineUnit} {Number(result.headroomFine) >= 0 ? 'above' : 'below'} tokens
        </span>
      </div>

      <dl className="backing-facts">
        <div>
          <dt>Audited metal</dt>
          <dd>{fmt(result.fine, 3)} {unitName(metal)}</dd>
        </div>
        <div>
          <dt>{metal} replayed at ledger {formatLedger(result.replayedAtLedger)}</dt>
          <dd>{fmt(result.replayedTokens, 4)} {metal} <span className="backing-check">replayed from chain</span></dd>
        </div>
        <div>
          <dt>Kinesis stated in its letter</dt>
          <dd>
            {fmt(result.statedTokens, 3)} {metal}{' '}
            <span
              className={`backing-check ${result.statedPrecision === 'truncated' ? 'is-precision' : result.statedAgrees ? '' : 'is-mismatch'}`}
              title={
                result.statedPrecision === 'truncated'
                  ? 'The letter prints the replay truncated at this precision. Informational only: counted as agreement; coverage uses the replay.'
                  : undefined
              }
            >
              {result.statedPrecision === 'truncated'
                ? `truncated at ${decimalsIn(result.statedTokens)} dp`
                : result.statedAgrees
                  ? 'rounding match'
                  : `differs by ${signedQuantity(result.statedDelta, 4)}`}
            </span>
          </dd>
        </div>
      </dl>

      <div className={`backing-today ${below ? 'is-below' : 'is-above'}`}>
        <div className="backing-today-head">
          <span className="backing-today-label">Against today’s circulation</span>
          <strong className="backing-today-pct">{pct(today.coveragePct)}</strong>
        </div>
        <p className="backing-today-line">
          Latest audited metal ÷ on-chain {metal} today: {fmt(today.fine, 3)} {today.fineUnit} ÷ {fmt(today.currentCirculation, 4)} {metal} at ledger{' '}
          {formatLedger(today.currentAsOfLedger)} ({today.currentAsOfTimestamp.slice(0, 10)})
        </p>
        <p className="backing-today-note">{today.note}</p>
        <p className="backing-today-change">
          Change since the audit ledger: <strong>{signedQuantity(today.tokenChangeSinceAudit, 4)} {metal}</strong>
        </p>
      </div>

      <p className="backing-source-links">
        <a href={report.auditPageUrl} target="_blank" rel="noreferrer">Official audit page ↗</a>
        <a href={report.documents[0]?.image ?? '#'} target="_blank" rel="noreferrer">Kinesis letter (page 1) ↗</a>
        <a href={report.documents[1]?.image ?? '#'} target="_blank" rel="noreferrer">Bureau Veritas letter (page 5) ↗</a>
      </p>
    </article>
  );
}

function EvidenceDetails({ report, focus }: { report: BackingReportResult; focus: boolean }) {
  const [open, setOpen] = useState(focus);
  return (
    <details className="box audit-evidence" id={`audit-${report.id}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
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
          circulation at the inventory date; the Audit Reference Date can be a few days later.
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
                      {document.quote ? <><br />“{document.quote}”</> : null}
                    </>
                  ) : document.quote ? (
                    <>“{document.quote}”</>
                  ) : (
                    <>
                      “Reconciled total weight: {report.results.KAU.fine.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}g fine gold;{' '}
                      {report.results.KAG.fine.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}ozt fine silver.”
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
          {report.holdingsItems ? (
            <p>
              <strong>Inventory item counts.</strong> {report.holdingsItems.gold.toLocaleString('en-US')} gold items,{' '}
              {report.holdingsItems.silver.toLocaleString('en-US')} silver items ({report.holdingsItems.total.toLocaleString('en-US')} total), as listed in the Bureau Veritas inventory tables.
            </p>
          ) : null}
          {report.vaultLocations ? (
            <p><strong>Vault locations named in the Bureau Veritas letter.</strong> {report.vaultLocations.join(' · ')}.</p>
          ) : null}
        </div>
      </div>
    </details>
  );
}

interface TrendPoint {
  date: string;
  value: number;
}

function TrendChart({
  title,
  kind,
  series,
  reference,
  includeZero = false,
}: {
  title: string;
  kind: 'coverage' | 'tokens';
  series: Array<{ metal: Metal; points: TrendPoint[] }>;
  reference?: number;
  includeZero?: boolean;
}) {
  const points = series.flatMap((entry) => entry.points);
  if (points.length === 0) {
    return (
      <div className="trend-chart is-empty">
        <p className="trend-chart-title">{title}</p>
        <p className="trust-note">No daily observations yet. The watchdog records one coverage point per day when it runs.</p>
      </div>
    );
  }
  const values = points.map((point) => point.value);
  if (reference !== undefined) values.push(reference);
  if (includeZero) values.push(0);
  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  if (minimum === maximum) {
    minimum -= Math.abs(minimum) > 2 ? Math.abs(minimum) * 0.05 : 1;
    maximum += Math.abs(maximum) > 2 ? Math.abs(maximum) * 0.05 : 1;
  } else {
    const pad = (maximum - minimum) * 0.12;
    minimum -= pad;
    maximum += pad;
  }
  const width = 680;
  const height = 190;
  const padLeft = 62;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const timestamps = [...new Set(points.map((point) => Date.parse(`${point.date}T00:00:00Z`)))];
  const start = Math.min(...timestamps);
  const end = Math.max(...timestamps);
  const x = (date: string): number => {
    if (end === start) return (padLeft + width - padRight) / 2;
    return padLeft + ((Date.parse(`${date}T00:00:00Z`) - start) / (end - start)) * (width - padLeft - padRight);
  };
  const y = (value: number): number => padTop + (1 - (value - minimum) / (maximum - minimum)) * (height - padTop - padBottom);
  const ticks = [maximum, (maximum + minimum) / 2, minimum];
  const formatTick = (value: number): string =>
    kind === 'coverage' ? `${value.toFixed(1)}%` : `${value >= 0 ? '+' : '−'}${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const allDates = [...new Set(points.map((point) => point.date))].sort();
  const formatLatest = (value: number): string =>
    kind === 'coverage'
      ? `${value.toFixed(2)}%`
      : `${value >= 0 ? '+' : '−'}${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const single = allDates.length <= 1;
  return (
    <figure className="trend-chart">
      <figcaption className="trend-chart-title">{title}</figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${title}. ${series
          .map((entry) => `${entry.metal}: ${entry.points.length} observation${entry.points.length === 1 ? '' : 's'}, latest ${entry.points.length > 0 ? formatLatest(entry.points[entry.points.length - 1]!.value) : 'n/a'}`)
          .join('; ')}.`}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padLeft} x2={width - padRight} y1={y(tick)} y2={y(tick)} className="trend-gridline" />
            <text x={padLeft - 8} y={y(tick) + 3.5} textAnchor="end" className="trend-axis-text">{formatTick(tick)}</text>
          </g>
        ))}
        {reference !== undefined ? (
          <g>
            <line x1={padLeft} x2={width - padRight} y1={y(reference)} y2={y(reference)} className="trend-ref" />
            <text x={width - padRight - 2} y={y(reference) - 5} textAnchor="end" className="trend-ref-text">{kind === 'coverage' ? `${reference}%` : formatTick(reference)}</text>
          </g>
        ) : null}
        {includeZero && minimum < 0 && maximum > 0 ? (
          <line x1={padLeft} x2={width - padRight} y1={y(0)} y2={y(0)} className="trend-zero" />
        ) : null}
        {series.map((entry) => {
          if (entry.points.length === 0) return null;
          const sorted = [...entry.points].sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
          const line = sorted.map((point) => `${x(point.date).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
          const last = sorted[sorted.length - 1]!;
          return (
            <g key={entry.metal} className={`trend-series is-${entry.metal === 'KAU' ? 'gold' : 'silver'}`}>
              {sorted.length > 1 ? <polyline points={line} className="trend-line" /> : null}
              {sorted.map((point) => (
                <circle key={point.date} cx={x(point.date)} cy={y(point.value)} r={sorted.length === 1 ? 4.5 : 2.4} className="trend-point" />
              ))}
              <circle cx={x(last.date)} cy={y(last.value)} r={4.6} className="trend-point-last" />
            </g>
          );
        })}
        <text x={padLeft} y={height - 6} className="trend-axis-text" textAnchor="start">{allDates[0]}</text>
        <text x={width - padRight} y={height - 6} className="trend-axis-text" textAnchor="end">
          {single ? 'first observation' : allDates[allDates.length - 1]}
        </text>
      </svg>
      <div className="trend-legend">
        {series.map((entry) => {
          const last = entry.points.length > 0 ? entry.points.reduce((latest, point) => (point.date > latest.date ? point : latest)) : null;
          return (
            <span key={entry.metal} className={`trend-legend-item is-${entry.metal === 'KAU' ? 'gold' : 'silver'}`}>
              <span className="trend-swatch" aria-hidden="true" />
              <strong>{entry.metal}</strong> {last ? `latest ${formatLatest(last.value)}` : 'no observations'}
            </span>
          );
        })}
        <span className="trend-legend-note">
          {allDates.length} daily observation{allDates.length === 1 ? '' : 's'} · {single ? 'the chart fills in as the watchdog runs' : `${allDates[0]} → ${allDates[allDates.length - 1]}`}
        </span>
      </div>
    </figure>
  );
}

function WatchdogSection({ view, error }: { view: BackingWatchView | null; error: string | null }) {
  if (!view) {
    return (
      <section className="box trust-panel" id="watchdog" aria-labelledby="watchdog-title">
        <p className="panel-eyebrow">Archive watchdog</p>
        <h2 id="watchdog-title" className="panel-title">Watching the official archive for changes</h2>
        {error ? (
          <p className="trust-notice is-warning" role="status">
            The watchdog view is unavailable right now: {error}. The audit figures above are unaffected; run <code>npm run backing:watch</code> or start the server with the watchdog enabled.
          </p>
        ) : (
          <p className="trust-note" role="status">Loading the watchdog state…</p>
        )}
      </section>
    );
  }
  const state = view.state;
  const coveragePoints = state?.coverageHistory ?? [];
  const latestSnapshot = state?.snapshots[0];
  const warningCount = view.alerts.filter((alert) => alert.severity !== 'info').length;
  const noteCount = view.alerts.length - warningCount;
  return (
    <section className="box trust-panel" id="watchdog" aria-labelledby="watchdog-title">
      <div className="trust-section-head">
        <div>
          <p className="panel-eyebrow">Archive watchdog</p>
          <h2 id="watchdog-title" className="panel-title">
            Watch the archive — not just the last audit
          </h2>
        </div>
        <span className={`trust-badge ${warningCount > 0 ? 'is-warning' : state?.lastSuccessAt ? (noteCount > 0 ? 'is-muted' : 'is-ok') : 'is-muted'}`}>
          {warningCount > 0
            ? `${warningCount} active alert${warningCount === 1 ? '' : 's'}`
            : state?.lastSuccessAt
              ? noteCount > 0
                ? `No warnings · ${noteCount} note${noteCount === 1 ? '' : 's'}`
                : 'No active alerts'
              : 'Not run yet'}
        </span>
      </div>
      <p className="trust-lede">
        Kinesis publishes audits roughly twice a year, so the watchdog checks the official{' '}
        <a href={view.archiveUrl} target="_blank" rel="noreferrer">audit archive</a> every {formatSpan(view.thresholds.archiveIntervalMs)} by default and records
        a dated snapshot only when its list of audit links changes. Separately, every loop tick ({formatSpan(view.thresholds.tickMs)}) it stores today’s
        coverage observation from this local index — that part makes no external request. It never reads or transcribes new audit figures automatically:
        a new archive link is a prompt to verify the report by hand and add it to <code>src/backing/audits.ts</code>.
      </p>

      {view.alerts.length > 0 ? (
        <ul className="watch-alerts" aria-label="Watchdog alerts">
          {view.alerts.map((alert) => (
            <li key={alert.id} className={`watch-alert is-${alert.severity}`}>
              <strong>{alert.title}</strong>
              <span>{alert.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="trust-notice is-success">No active watchdog warnings or notes at the configured thresholds.</p>
      )}
      {warningCount === 0 && noteCount > 0 ? (
        <p className="trust-note">Informational notes only — these do not indicate a failed check or a backing shortfall.</p>
      ) : null}

      <div className="watch-status">
        <span>
          <strong>Last checked</strong> {state?.lastSuccessAt ? `${state.lastSuccessAt.slice(0, 16).replace('T', ' ')} UTC` : 'never'}
          {state?.lastError ? ` · last attempt failed: ${state.lastError}` : ''}
        </span>
        <span>
          <strong>Archive latest</strong>{' '}
          {state?.archive?.latest ? (
            <a href={state.archive.latest.url} target="_blank" rel="noreferrer">{state.archive.latest.label} ↗</a>
          ) : (
            'not recorded'
          )}
          {view.archiveMatchesTranscribed === true ? ' · matches the newest transcribed audit' : view.archiveMatchesTranscribed === false ? ' · NOT yet transcribed here' : ''}
        </span>
        <span>
          <strong>Archive checks</strong> {state?.checks ?? 0} · failures {state?.failures ?? 0}
          {latestSnapshot ? ` · ${state?.snapshots.length ?? 0} snapshot${state?.snapshots.length === 1 ? '' : 's'} · last change ${latestSnapshot.observedAt.slice(0, 10)} (${latestSnapshot.change})` : ''}
        </span>
        <span>
          <strong>Schedule</strong> archive every {formatSpan(view.thresholds.archiveIntervalMs)} · next archive check{' '}
          {view.archiveDue ? 'due now' : view.nextArchiveCheckAt ? `${view.nextArchiveCheckAt.slice(0, 16).replace('T', ' ')} UTC` : 'not scheduled'} · loop tick every{' '}
          {formatSpan(view.thresholds.tickMs)} (daily local coverage; archive fetched only when due)
        </span>
        <span>
          <strong>Coverage observations</strong> {state?.coverageUpdates ?? 0} recorded from the local index · last{' '}
          {state?.lastCoverageAt ? `${state.lastCoverageAt.slice(0, 16).replace('T', ' ')} UTC` : 'never'} · {coveragePoints.length} daily point{coveragePoints.length === 1 ? '' : 's'} stored
        </span>
        <span>
          <strong>Alert thresholds</strong> stale after {view.thresholds.staleAfterDays} days from the latest inventory date · alert below {view.thresholds.coverageFloorPct}% against today’s tokens
        </span>
        <span>
          <strong>Transcribed latest</strong> {view.latestTranscribed ? `${view.latestTranscribed.label} · inventory ${view.latestTranscribed.inventoryDate}` : 'none'}
        </span>
      </div>

      {coveragePoints.length > 0 ? (
        <div className="trend-grid">
          <TrendChart
            title="Coverage against today’s circulation (daily observations)"
            kind="coverage"
            series={METALS.map((metal) => ({
              metal,
              points: coveragePoints.map((point) => ({ date: point.date, value: Number(point[metal].coveragePct) })),
            }))}
            reference={100}
          />
          <TrendChart
            title="Tokens issued since the latest audit ledger (daily observations)"
            kind="tokens"
            series={METALS.map((metal) => ({
              metal,
              points: coveragePoints.map((point) => ({ date: point.date, value: Number(point[metal].tokenChangeSinceAudit) })),
            }))}
            reference={0}
            includeZero
          />
        </div>
      ) : (
        <p className="trust-note">
          No coverage observations have been recorded yet. Each loop tick records today’s point from the local index when it can build the backing response;
          the archive is fetched separately, only when due.
        </p>
      )}

      {state && state.snapshots.length > 0 ? (
        <details className="trust-details">
          <summary>Archive snapshot history ({state.snapshots.length})</summary>
          <div className="trust-scroll">
            <table className="trust-table">
              <thead>
                <tr>
                  <th scope="col">Observed (UTC)</th>
                  <th scope="col">Change</th>
                  <th scope="col" className="num">Links</th>
                  <th scope="col">Added / removed</th>
                  <th scope="col">Latest link</th>
                  <th scope="col">Fingerprint (SHA-256)</th>
                </tr>
              </thead>
              <tbody>
                {state.snapshots.map((snapshot) => (
                  <tr key={`${snapshot.observedAt}-${snapshot.fingerprint.slice(0, 8)}`}>
                    <td className="mono">{snapshot.observedAt.slice(0, 19).replace('T', ' ')}</td>
                    <td>{snapshot.change}</td>
                    <td className="num mono">{snapshot.entries.length}</td>
                    <td>
                      +{snapshot.added.length} / −{snapshot.removed.length}
                      {snapshot.added.length > 0 ? <span className="backing-cell-sub">{snapshot.added.map((entry) => entry.label).join(', ')}</span> : null}
                    </td>
                    <td>{snapshot.entries[0] ? <a href={snapshot.entries[0].url} target="_blank" rel="noreferrer">{snapshot.entries[0].label} ↗</a> : '—'}</td>
                    <td className="mono" title={snapshot.fingerprint}>{snapshot.fingerprint.slice(0, 16)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
      <p className="trust-note">
        Machine-readable: <a href="/api/v1/backing/watch" target="_blank" rel="noreferrer">/api/v1/backing/watch</a>. Configure with{' '}
        <code>BACKING_WATCH_INTERVAL_MS</code> (archive checks; default 7 days), <code>BACKING_WATCH_TICK_MS</code> (loop tick for local coverage and
        due-ness; default 6 hours), <code>BACKING_WATCH_STALE_DAYS</code> and <code>BACKING_WATCH_COVERAGE_FLOOR</code>. The CLI{' '}
        <code>npm run backing:watch</code> records coverage and checks the archive only when due; add <code>-- --force-archive</code> to check it
        immediately. Snapshot timestamps are when a change was observed, not when Kinesis published it. This watchdog detects change; it does not certify
        any new report.
      </p>
    </section>
  );
}

export default function BackingApp() {
  const [data, setData] = useState<BackingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [watch, setWatch] = useState<BackingWatchView | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [focusAudit] = useState<string | null>(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('audit')));

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const source = STATIC_MODE ? new URL('./data/backing.json', window.location.href).toString() : '/api/v1/backing';
        const body = await fetchJson(source, controller.signal);
        setData(body as BackingResponse);
        setError(null);
      } catch (caught) {
        if (!controller.signal.aborted) setError(errorText(caught));
      }
    })();
    if (!STATIC_MODE) {
      void (async () => {
        try {
          const body = await fetchJson('/api/v1/backing/watch', controller.signal);
          setWatch(body as BackingWatchView);
          setWatchError(null);
        } catch (caught) {
          if (!controller.signal.aborted) setWatchError(errorText(caught));
        }
      })();
    }
    return () => controller.abort();
  }, []);

  const latest = data?.reports[0];
  const latestMeta = data?.latest;
  const mismatches = data
    ? data.reports.flatMap((report) =>
        METALS.filter((metal) => !report.results[metal].statedAgrees).map((metal) => ({ report, metal, result: report.results[metal] })),
      )
    : [];
  const precisionNotes = data
    ? data.reports.flatMap((report) =>
        METALS.filter((metal) => report.results[metal].statedPrecision === 'truncated').map((metal) => ({ report, metal, result: report.results[metal] })),
      )
    : [];
  const totalFigures = data ? data.reports.length * 2 : 0;
  const snapshotMs = data ? Date.parse(data.generatedAt) : Number.NaN;
  const snapshotAgeDays = Number.isFinite(snapshotMs) ? Math.max(0, Math.floor((Date.now() - snapshotMs) / 86_400_000)) : null;
  const snapshotAgeText = snapshotAgeDays === null ? '' : snapshotAgeDays === 0 ? 'today' : `${snapshotAgeDays} day${snapshotAgeDays === 1 ? '' : 's'} ago`;

  const topWarnings = watch ? watch.alerts.filter((alert) => alert.severity !== 'info').length : 0;
  const topNotes = watch ? watch.alerts.length - topWarnings : 0;
  let watchHeadline = 'Loading…';
  let watchDetail = 'Live archive watchdog';
  if (watchError) {
    watchHeadline = 'Unavailable';
    watchDetail = 'The watchdog API could not be loaded';
  } else if (watch) {
    if (!watch.state || !watch.state.lastAttemptAt) {
      watchHeadline = 'Not run yet';
      watchDetail = 'No archive baseline has been recorded';
    } else if (watch.state.lastError) {
      watchHeadline = 'Last archive check failed';
      watchDetail = `Previous snapshot retained · next attempt ${watch.nextArchiveCheckAt?.slice(0, 10) ?? 'when due'}`;
    } else {
      const checked = watch.state.lastSuccessAt?.slice(0, 10) ?? 'never';
      const next = watch.nextArchiveCheckAt?.slice(0, 10) ?? 'when due';
      if (topWarnings > 0) {
        watchHeadline = `${topWarnings} warning${topWarnings === 1 ? '' : 's'}`;
        watchDetail = `Checked ${checked} · ${topNotes} informational note${topNotes === 1 ? '' : 's'}`;
      } else if (topNotes > 0) {
        watchHeadline = `No warnings · ${topNotes} note${topNotes === 1 ? '' : 's'}`;
        watchDetail = `Checked ${checked} · next archive check ${next}`;
      } else {
        watchHeadline = watch.archiveDue ? 'Archive check due' : 'No warnings';
        watchDetail = `Checked ${checked} · next archive check ${next}`;
      }
    }
  }

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <ToolShell
      primary="BACKING"
      secondary="VERIFY"
      kicker="Reserves evidence · Kinesis mainnet"
      title="Backing — Verify"
      subtitle="Does the audited metal match the tokens? We compare the fine gold and silver Kinesis publishes in its audit letters with an independent replay of on-chain KAU/KAG at the exact inventory ledgers."
    >
      {STATIC_MODE ? (
        <p className="trust-notice is-warning" role="note">
          <strong>Static snapshot.</strong> These figures were generated on {data?.generatedAt?.slice(0, 10) ?? 'an earlier run'} from this project’s on-chain index
          {snapshotAgeText ? ` (${snapshotAgeText})` : ''}. This page did not re-run the replay in your browser; run <code>npm run backing:verify</code> or use the live API to re-verify.
          The archive watchdog is not included in this static copy.
          {snapshotAgeDays !== null && snapshotAgeDays > 7 ? ' This snapshot is over a week old; rebuild it before relying on it.' : ''}
        </p>
      ) : null}

      {error ? (
        <p className="trust-notice is-danger" role="alert">
          The backing history could not be loaded: {error}. This page needs the Supply Signals server with a local index that reaches the audit ledgers
          (or a generated static copy with its data snapshot).
        </p>
      ) : null}

      {!data && !error ? (
        <section className="box trust-panel" role="status" aria-busy="true">
          Loading the audit evidence and comparing it with the on-chain replay…
        </section>
      ) : null}

      {data && latest && latestMeta ? (
        <>
          <nav className="trust-anchors" aria-label="On this page">
            <a href="#latest">Latest audit</a>
            {!STATIC_MODE ? <a href="#watchdog">Watchdog</a> : null}
            <a href="#history">History</a>
            <a href="#evidence">Evidence</a>
            <a href="#limits">Limits</a>
            <button type="button" className="trust-anchor-button" onClick={() => void copyLink()}>
              {copied ? 'Link copied' : 'Copy page link'}
            </button>
          </nav>

          <div className="backing-glance" role="group" aria-label="Backing summary">
            <div className="backing-glance-item">
              <span className="backing-glance-label">Printed token figures</span>
              <strong>{mismatches.length === 0 ? `All ${totalFigures} agree` : `${totalFigures - mismatches.length} of ${totalFigures} agree`}</strong>
              <span>
                {precisionNotes.length > 0 ? `${precisionNotes.length} precision note${precisionNotes.length === 1 ? '' : 's'} · counted as agreement` : 'At the precision Kinesis printed'}
              </span>
            </div>
            <div className="backing-glance-item">
              <span className="backing-glance-label">{latest.label} audit ledger</span>
              <strong>{METALS.map((metal) => `${metal} ${pct(latest.results[metal].coveragePct)}`).join(' · ')}</strong>
              <span>Audited fine metal ÷ replayed tokens · inventory {latest.inventoryDate}</span>
            </div>
            <div className="backing-glance-item">
              <span className="backing-glance-label">Against today’s circulation</span>
              <strong>{METALS.map((metal) => `${metal} ${pct(latestMeta.againstToday[metal].coveragePct)}`).join(' · ')}</strong>
              <span>Audit-date metal ÷ current tokens · not a new audit</span>
            </div>
            {!STATIC_MODE ? (
              <div className="backing-glance-item">
                <span className="backing-glance-label">Archive watchdog</span>
                <strong>{watchHeadline}</strong>
                <span>{watchDetail}</span>
              </div>
            ) : null}
          </div>

          {mismatches.length > 0 ? (
            <p className="trust-notice is-warning" role="status">
              <strong>{mismatches.length} of {data.reports.length * 2} stated token figures disagree with the on-chain replay beyond printed precision:</strong>{' '}
              {mismatches
                .map(({ report, metal, result }) => `${report.label} ${metal} — letter says ${result.statedTokens}, replay reads ${result.replayedTokens} (stated − replay ${result.statedDelta} ${metal}).`)
                .join(' ')}{' '}
              The replay is this index’s on-chain reading at the cited ledger and is shown unchanged; the printed figure is not adjusted. Coverage uses the replay.
            </p>
          ) : null}
          {precisionNotes.length > 0 ? (
            <p className="trust-notice is-info" role="note">
              <strong>Precision note{precisionNotes.length === 1 ? '' : 's'} — last-digit truncation, counted as agreement at printed precision.</strong>{' '}
              {precisionNotes
                .map(
                  ({ report, metal, result }) =>
                    `${report.label} ${metal}: the letter prints ${result.statedTokens} ${metal}; the replay reads ${result.replayedTokens} ${metal}. The printed figure is the replay truncated at ${decimalsIn(result.statedTokens)} decimals (${signedQuantity(result.statedDelta, 4)} ${metal} below the 7-decimal replay).`,
                )
                .join(' ')}{' '}
              This is a rounding/precision difference only — not a backing shortfall or a mismatch. No stated figure was changed; coverage uses the replay.
            </p>
          ) : null}

          <section className="backing-grid" id="latest" aria-label="Latest audit coverage">
            {METALS.map((metal) => (
              <LatestCard key={metal} metal={metal} report={latest} today={latestMeta.againstToday[metal]} />
            ))}
          </section>

          {!STATIC_MODE ? <WatchdogSection view={watch} error={watchError} /> : null}

          <section className="box trust-panel" id="history" aria-labelledby="backing-history-title">
            <div className="trust-section-head">
              <div>
                <p className="panel-eyebrow">Coverage history</p>
                <h2 id="backing-history-title" className="panel-title">
                  {data.reports.length} published audits, replayed at the ledgers Kinesis cites
                </h2>
              </div>
              <span className="trust-badge is-muted">KAU = 1 g gold · KAG = 1 ozt silver</span>
            </div>
            <p className="trust-lede">
              For each audit, Kinesis states the KAU and KAG circulation at the ledger when the inventory report was generated, alongside the audited
              fine-metal weights. Our index independently replays circulation at that ledger from on-chain events and checks it against Kinesis&rsquo;s
              stated token figure at the printed precision. Coverage = audited fine metal ÷ replayed tokens at that ledger. A letter figure that truncates
              the replay at its last printed digit is shown as a precision note and counts as agreement; a difference beyond that would be flagged as a
              disagreement. No stated number has been changed to force agreement.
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
                    <th scope="col" className="num">Above / below tokens</th>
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
                            <span className="backing-cell-sub">ledger {formatLedger(result.replayedAtLedger)} · {result.replayedTimestamp.slice(0, 10)}</span>
                          </td>
                          <td className="num mono">
                            {fmt(result.statedTokens, 3)} {metal}
                            <span className="backing-cell-sub">ledger {formatLedger(result.statedLedger)}</span>
                          </td>
                          <td>
                            <span className={`trust-badge ${result.statedPrecision === 'truncated' ? 'is-muted' : result.statedAgrees ? 'is-ok' : 'is-danger'}`}>
                              {result.statedPrecision === 'truncated'
                                ? 'Agrees · truncated'
                                : result.statedAgrees
                                  ? 'Replay agrees'
                                  : 'Check mismatch'}
                            </span>
                            {result.statedPrecision === 'truncated' ? (
                              <span className="backing-cell-sub">precision note · Δ {signedQuantity(result.statedDelta, 4)} {metal}</span>
                            ) : null}
                            {!result.statedAgrees ? (
                              <span className="backing-cell-sub is-warn">Δ {signedQuantity(result.statedDelta, 4)} {metal}</span>
                            ) : null}
                          </td>
                          <td className="num">
                            <span className={`coverage-pill ${Number(result.coveragePct) >= 100 ? 'is-ok' : 'is-danger'}`}>{pct(result.coveragePct)}</span>
                            <span className="backing-cell-sub">{signedPct(result.coveragePct)}</span>
                          </td>
                          <td className="num mono">{signedQuantity(result.headroomFine, 3)} {result.fineUnit}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="trust-note">
              Coverage is audited fine metal ÷ the on-chain tokens replayed at the cited ledger. A small excess over 100% is consistent with Kinesis&rsquo;s
              stated reserve bars being included in the audited totals. The October 2026 audit is the first to state <strong>3 × 1 kg</strong> gold bars as
              reserve (earlier reports said 2). Headroom is audited fine metal minus replayed tokens, in grams for KAU and troy ounces for KAG.
            </p>
          </section>

          <section className="box trust-panel" id="evidence" aria-labelledby="backing-evidence-title">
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
              Each figure above is transcribed from the official report page images. The same pages are vendored under <code>/audit/</code> with SHA-256
              hashes pinned in <code>src/backing/audits.ts</code>; <code>npm run backing:verify</code> checks the hashes and every replayed token amount —
              passing when all figures agree at printed precision (with last-digit truncation shown as an informational precision note) and exiting non-zero
              only for a disagreement beyond that. The official audit archive is at{' '}
              <a href={data.archiveUrl} target="_blank" rel="noreferrer">kinesis.money/audits</a> (checked {data.archiveCheckedAt}; latest archived audit{' '}
              {latest.label}). Add <code>?audit=2026-10</code> to a link with <code>#evidence</code> to open a specific report.
            </p>
            {data.reports.map((report) => (
              <EvidenceDetails key={report.id} report={report} focus={focusAudit === report.id} />
            ))}
          </section>

          <section className="box trust-panel" id="limits" aria-labelledby="backing-limits-title">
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
              <a href="/api/v1/backing" target="_blank" rel="noreferrer">/api/v1/backing</a>. Reporting a transcription issue? The official image for
              every quote is linked above.
            </p>
          </section>
        </>
      ) : null}
    </ToolShell>
  );
}
