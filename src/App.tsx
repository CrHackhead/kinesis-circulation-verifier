import { useEffect, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  isMetal,
  METAL_CONFIG,
  METALS,
  type Metal,
} from './domain/accounts';
import {
  formatLedger,
  parseLedger,
} from './domain/money';
import { compareIndependent } from './data/evidence';
import { isDemoProxy } from './data/runtime';
import {
  useCirculation,
  type SnapshotMode,
} from './hooks/useCirculation';
import {
  useEvidenceBundle,
} from './hooks/useEvidenceBundle';
import { SummaryPanel, type ProofCheck } from './components/SummaryPanel';
import { EventsPanel } from './components/EventsPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { MethodPanel } from './components/MethodPanel';
import {
  BrandMark,
  IconAlert,
  IconRefresh,
  IconShield,
} from './components/Icons';

type DetailTab = 'events' | 'history' | 'method';

const DETAIL_TABS: Array<{ id: DetailTab; label: string; shortLabel: string }> = [
  { id: 'events', label: 'Reconciliation events', shortLabel: 'Events' },
  { id: 'history', label: 'Snapshot history', shortLabel: 'History' },
  { id: 'method', label: 'How this is calculated', shortLabel: 'Method' },
];

interface InitialState {
  metal: Metal;
  mode: SnapshotMode;
  customLedger: number | null;
  customText: string;
  tab: DetailTab;
  fullPrecision: boolean;
}

function readInitialState(): InitialState {
  const params = new URLSearchParams(window.location.search);
  const metalParam = params.get('metal')?.toUpperCase();
  const metal: Metal = isMetal(metalParam) ? metalParam : 'KAU';
  const tabParam = params.get('tab');
  const tab: DetailTab = DETAIL_TABS.some((entry) => entry.id === tabParam) ? (tabParam as DetailTab) : 'events';
  const snapshot = params.get('snapshot');
  let mode: SnapshotMode = 'latest';
  let customLedger: number | null = null;
  if (snapshot === 'audit') {
    mode = 'audit';
  } else if (snapshot && /^\d+$/.test(snapshot)) {
    try {
      customLedger = parseLedger(snapshot);
      mode = 'custom';
    } catch {
      mode = 'latest';
    }
  }
  const customText =
    mode === 'custom' && customLedger !== null
      ? String(customLedger)
      : mode === 'audit'
        ? String(METAL_CONFIG[metal].auditLedger)
        : '';
  return { metal, mode, customLedger, customText, tab, fullPrecision: params.get('precision') === 'full' };
}

function metalCoinClass(metal: Metal): string {
  return metal === 'KAU' ? 'is-gold' : 'is-silver';
}

function scrollToId(id: string, behavior: ScrollBehavior = 'smooth'): void {
  window.setTimeout(() => {
    document.getElementById(id)?.scrollIntoView({ behavior, block: 'start' });
  }, 40);
}

function SnapshotLoading({ metal, mode }: { metal: Metal; mode: SnapshotMode }) {
  const label = mode === 'audit' ? 'October 2026 audit' : mode === 'custom' ? 'historical ledger' : 'latest Horizon';
  return (
    <section className="box summary-panel summary-loading" aria-busy="true" role="status">
      <div className="summary-head">
        <div>
          <p className="panel-eyebrow">
            {metal} · {label}
          </p>
          <h2 className="panel-title">Reading the official snapshot</h2>
        </div>
        <span className="status-badge is-neutral">
          <span className="loading-dot" aria-hidden="true" />
          Loading
        </span>
      </div>
      <div className="skeleton-rows" aria-hidden="true">
        <div className="skeleton-line is-wide" />
        <div className="skeleton-line is-wide" />
        <div className="skeleton-line is-result" />
      </div>
      <span className="sr-only">Loading official circulation totals from Horizon.</span>
    </section>
  );
}

function SnapshotError({
  metal,
  error,
  onRetry,
}: {
  metal: Metal;
  error: string;
  onRetry: () => void;
}) {
  return (
    <section className="box summary-panel" role="alert">
      <div className="summary-head">
        <div>
          <p className="panel-eyebrow">{metal} · Horizon lookup</p>
          <h2 className="panel-title">Snapshot unavailable</h2>
        </div>
        <span className="status-badge is-mismatch">
          <IconAlert size={15} />
          Request failed
        </span>
      </div>
      <div className="error-body">
        <p>{error}</p>
        <button type="button" className="button is-small is-ink" onClick={onRetry}>
          <IconRefresh size={15} />
          Try again
        </button>
      </div>
      <p className="error-help">No zero or stale totals are shown when Horizon cannot be read.</p>
    </section>
  );
}

function SnapshotEmpty({
  metal,
  message,
  onLatest,
}: {
  metal: Metal;
  message: string;
  onLatest: () => void;
}) {
  return (
    <section className="box summary-panel" role="status">
      <div className="summary-head">
        <div>
          <p className="panel-eyebrow">{metal} · Horizon lookup</p>
          <h2 className="panel-title">No qualifying events yet</h2>
        </div>
        <span className="status-badge is-neutral">
          No snapshot
        </span>
      </div>
      <p className="empty-state-copy">{message}</p>
      <button type="button" className="button is-small is-ink" onClick={onLatest}>
        Check the latest snapshot
      </button>
    </section>
  );
}

export default function App() {
  const [initial] = useState(readInitialState);
  const [metal, setMetal] = useState<Metal>(initial.metal);
  const [mode, setMode] = useState<SnapshotMode>(initial.mode);
  const [customLedger, setCustomLedger] = useState<number | null>(initial.customLedger);
  const [customText, setCustomText] = useState(initial.customText);
  const [ledgerInputError, setLedgerInputError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [fullPrecision, setFullPrecision] = useState(initial.fullPrecision);
  const [tab, setTab] = useState<DetailTab>(initial.tab);

  const circulation = useCirculation(metal, mode, customLedger, reloadKey);
  const bundle = useEvidenceBundle();
  const snapshot = circulation.snapshot;
  const evidence = bundle.evidence[metal];
  const evidenceSnapshot =
    snapshot && evidence ? (evidence.snapshots.find((entry) => entry.ledger === snapshot.lastLedger) ?? null) : null;

  useEffect(() => {
    if (mode === 'latest' && circulation.snapshot) {
      setCustomText(String(circulation.snapshot.lastLedger));
    }
  }, [mode, metal, circulation.snapshot]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (metal !== 'KAU') params.set('metal', metal);
    if (mode === 'audit') params.set('snapshot', 'audit');
    else if (mode === 'custom' && customLedger !== null) params.set('snapshot', String(customLedger));
    if (tab !== 'events') params.set('tab', tab);
    if (fullPrecision) params.set('precision', 'full');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [metal, mode, customLedger, tab, fullPrecision]);

  function chooseMetal(next: Metal): void {
    setMetal(next);
    setLedgerInputError(null);
    if (mode === 'audit') setCustomText(String(METAL_CONFIG[next].auditLedger));
  }

  function chooseLatest(): void {
    setLedgerInputError(null);
    if (mode === 'latest') setReloadKey((value) => value + 1);
    else setMode('latest');
  }

  function chooseAudit(): void {
    setLedgerInputError(null);
    const ledger = String(METAL_CONFIG[metal].auditLedger);
    setCustomText(ledger);
    if (mode === 'audit') setReloadKey((value) => value + 1);
    else setMode('audit');
  }

  function submitLedger(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      const ledger = parseLedger(customText);
      setLedgerInputError(null);
      setCustomText(String(ledger));
      setCustomLedger(ledger);
      if (mode === 'custom' && customLedger === ledger) setReloadKey((value) => value + 1);
      else setMode('custom');
    } catch {
      setLedgerInputError('Enter a whole ledger number between 1 and 4,294,967,295.');
    }
  }

  function handleHistorySelection(ledger: number): void {
    setLedgerInputError(null);
    setCustomText(String(ledger));
    setCustomLedger(ledger);
    setMode('custom');
    setReloadKey((value) => value + 1);
    setTab('events');
    scrollToId('snapshot-summary');
  }

  function retry(): void {
    setReloadKey((value) => value + 1);
  }

  function showMethod(): void {
    setTab('method');
    scrollToId('details');
  }

  function resetHome(): void {
    setMetal('KAU');
    setMode('latest');
    setCustomLedger(null);
    setCustomText('');
    setLedgerInputError(null);
    setFullPrecision(false);
    setTab('events');
    setReloadKey((value) => value + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % DETAIL_TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + DETAIL_TABS.length) % DETAIL_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = DETAIL_TABS.length - 1;
    else return;
    event.preventDefault();
    const nextTab = DETAIL_TABS[next]!;
    setTab(nextTab.id);
    window.setTimeout(() => document.getElementById(`tab-${nextTab.id}`)?.focus(), 0);
  }

  let proofCheck: ProofCheck = { state: 'checking' };
  if (snapshot && bundle.status !== 'loading') {
    if (evidence && evidenceSnapshot) {
      const comparison = compareIndependent(snapshot, evidenceSnapshot);
      proofCheck = {
        state: comparison.status === 'match' ? 'matched' : 'mismatched',
        evidence,
        snapshot: evidenceSnapshot,
        comparison,
      };
    } else {
      let message: string;
      if (bundle.status === 'error') {
        message = `The independent proof bundle could not be loaded${bundle.error ? ` (${bundle.error})` : ''}. The figures above remain unmodified official Horizon data.`;
      } else if (bundle.status === 'unavailable') {
        message = 'No independent proof bundle is deployed. The figures above remain unmodified official Horizon data.';
      } else if (!evidence) {
        message = `The deployed proof bundle does not include ${metal}. The figures above remain unmodified official Horizon data.`;
      } else {
        message =
          'No independent reconstruction is bundled for this ledger. Bundled proofs cover the October 2026 audit ledger and the latest verified ledger; official lookups work for any ledger.';
      }
      proofCheck = { state: 'unverified', message };
    }
  }

  const contextLabel =
    snapshot && snapshot.lastLedger === METAL_CONFIG[metal].auditLedger
      ? 'October 2026 audit snapshot'
      : mode === 'latest'
        ? 'Latest Horizon snapshot'
        : 'Historical ledger snapshot';

  return (
    <div className="site-shell">
      <header className="site-header">
        <div className="container header-inner">
          <button type="button" className="brand-button" onClick={resetHome} aria-label="Circulation Verifier home">
            <BrandMark size={34} />
            <span className="brand-wordmark">
              <span className="brand-primary">CIRCULATION</span>
              <span className="brand-rule" aria-hidden="true" />
              <span className="brand-secondary">VERIFIER</span>
            </span>
          </button>
          <div className="header-meta">
            <span className="network-pill">
              <span className="network-dot" aria-hidden="true" />
              Kinesis mainnet
            </span>
            <span className="read-only-pill">
              <IconShield size={14} />
              Read-only
            </span>
            <a className="signals-link" href="/signals.html">
              <span className="signals-link-long">Supply Signals</span>
              <span className="signals-link-short">Signals</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </header>

      <main className="container main-content">
        <section className="box page-head" aria-labelledby="page-title">
          <p className="page-kicker">Kinesis mainnet · KAU &amp; KAG</p>
          <h1 id="page-title" className="title page-title">
            Circulation — Verify
          </h1>
          <p className="page-subtitle">
            Check the official supply snapshot, inspect the accounting behind it, and compare it with an independent replay of
            every raw mint and redemption.
          </p>
        </section>

        <section className="box controls-panel" aria-label="Snapshot controls">
          <div className="controls-row">
            <div className="metal-switch" role="group" aria-label="Choose metal">
              {METALS.map((option) => {
                const active = metal === option;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`metal-tab ${active ? 'is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => chooseMetal(option)}
                  >
                    <span className={`coin-badge ${metalCoinClass(option)}`} aria-hidden="true">
                      {option === 'KAU' ? 'Au' : 'Ag'}
                    </span>
                    <span>{option}</span>
                  </button>
                );
              })}
            </div>

            <div className="quick-actions">
              <span className="control-label">Snapshot</span>
              <div className="buttons has-addons">
                <button
                  type="button"
                  className={`button is-small ${mode === 'latest' ? 'is-ink' : 'is-soft'}`}
                  aria-pressed={mode === 'latest'}
                  onClick={chooseLatest}
                >
                  Latest
                </button>
                <button
                  type="button"
                  className={`button is-small ${mode === 'audit' ? 'is-ink' : 'is-soft'}`}
                  aria-pressed={mode === 'audit'}
                  onClick={chooseAudit}
                >
                  Oct 2026 audit
                </button>
              </div>
            </div>
          </div>

          <div className="controls-lower">
            <form className="ledger-form" onSubmit={submitLedger} noValidate>
              <label className="ledger-label" htmlFor="ledger-input">
                Check a historical ledger
              </label>
              <div className="field has-addons">
                <div className="control">
                  <input
                    id="ledger-input"
                    className={`input is-small mono ${ledgerInputError ? 'is-danger' : ''}`}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={`e.g. ${METAL_CONFIG[metal].auditLedger}`}
                    value={customText}
                    onChange={(event) => {
                      setCustomText(event.target.value);
                      if (ledgerInputError) setLedgerInputError(null);
                    }}
                    aria-invalid={ledgerInputError ? 'true' : 'false'}
                    aria-describedby={ledgerInputError ? 'ledger-error ledger-hint' : 'ledger-hint'}
                  />
                </div>
                <div className="control">
                  <button type="submit" className="button is-small ledger-submit">
                    Check ledger
                  </button>
                </div>
              </div>
              <span id="ledger-hint" className="ledger-hint">
                uint32 · {formatLedger(METAL_CONFIG[metal].auditLedger)} was the {metal} audit ledger
              </span>
              {ledgerInputError ? (
                <span id="ledger-error" className="field-error" role="alert">
                  {ledgerInputError}
                </span>
              ) : null}
            </form>
          </div>
        </section>

        {circulation.loading ? <SnapshotLoading metal={metal} mode={mode} /> : null}

        {!circulation.loading && circulation.error ? (
          <SnapshotError metal={metal} error={circulation.error} onRetry={retry} />
        ) : null}

        {!circulation.loading && !circulation.error && !snapshot ? (
          <SnapshotEmpty metal={metal} message={circulation.emptyMessage ?? 'No snapshot is available for this ledger.'} onLatest={chooseLatest} />
        ) : null}

        {!circulation.loading && !circulation.error && snapshot ? (
          <SummaryPanel
            metal={metal}
            snapshot={snapshot}
            contextLabel={contextLabel}
            fullPrecision={fullPrecision}
            onTogglePrecision={setFullPrecision}
            proofCheck={proofCheck}
          />
        ) : null}

        {!circulation.loading && !circulation.error && snapshot ? (
          <section className="box detail-panel" id="details" aria-label="Snapshot details">
            <div className="detail-tabs" role="tablist" aria-label="Snapshot details">
              {DETAIL_TABS.map((entry, index) => {
                const active = tab === entry.id;
                return (
                  <button
                    key={entry.id}
                    id={`tab-${entry.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`panel-${entry.id}`}
                    aria-label={entry.label}
                    tabIndex={active ? 0 : -1}
                    className={`detail-tab ${active ? 'is-active' : ''}`}
                    onClick={() => setTab(entry.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    <span className="tab-label-full">{entry.label}</span>
                    <span className="tab-label-short">{entry.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <div className="detail-content">
              {tab === 'events' ? (
                <EventsPanel
                  metal={metal}
                  evidence={evidence}
                  evidenceSnapshot={evidenceSnapshot}
                  bundleStatus={bundle.status}
                  bundleError={bundle.error}
                  officialLastLedger={snapshot.lastLedger}
                  onShowMethod={showMethod}
                />
              ) : null}
              {tab === 'history' ? (
                <HistoryPanel metal={metal} currentLedger={snapshot.lastLedger} onSelectLedger={handleHistorySelection} />
              ) : null}
              {tab === 'method' ? <MethodPanel metal={metal} /> : null}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p>
            <strong>Circulation Verifier</strong> is an independent, read-only project and is not affiliated with or endorsed by
            Kinesis. No wallet connection, cookies or analytics.
          </p>
          <p>
            Data comes from the official Kinesis Horizon nodes
            {isDemoProxy() ? ' through this demo’s read-only same-origin proxy' : ' directly'}.{' '}
            <button type="button" className="link-button" onClick={showMethod}>
              Method &amp; sources
            </button>
          </p>
        </div>
      </footer>
    </div>
  );
}
