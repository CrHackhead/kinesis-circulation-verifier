import { useEffect, useMemo, useState } from 'react';
import type { Metal } from '../domain/accounts';
import {
  HorizonClient,
  type CirculationHistory,
} from '../data/horizon';
import { browserHorizonMode } from '../data/runtime';
import {
  formatLedger,
  formatStroops,
  formatUtcDay,
  formatUtcTimestamp,
} from '../domain/money';
import { IconRefresh } from './Icons';

const historyCache = new Map<Metal, CirculationHistory>();
const historyInFlight = new Map<Metal, Promise<CirculationHistory>>();

function loadHistory(metal: Metal): Promise<CirculationHistory> {
  const cached = historyCache.get(metal);
  if (cached) return Promise.resolve(cached);
  const pending = historyInFlight.get(metal);
  if (pending) return pending;
  const request = new HorizonClient({ mode: browserHorizonMode() })
    .historyFrom(metal)
    .then((history) => {
      historyCache.set(metal, history);
      historyInFlight.delete(metal);
      return history;
    })
    .catch((error: unknown) => {
      historyInFlight.delete(metal);
      throw error;
    });
  historyInFlight.set(metal, request);
  return request;
}

interface HistoryPanelProps {
  metal: Metal;
  currentLedger: number | null;
  onSelectLedger: (ledger: number) => void;
}

interface HistoryState {
  status: 'loading' | 'ready' | 'error';
  history: CirculationHistory | null;
  error: string | null;
}

export function HistoryPanel({ metal, currentLedger, onSelectLedger }: HistoryPanelProps) {
  const [state, setState] = useState<HistoryState>({ status: 'loading', history: null, error: null });
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading', history: null, error: null });
    loadHistory(metal)
      .then((history) => {
        if (active) setState({ status: 'ready', history, error: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({
          status: 'error',
          history: null,
          error: error instanceof Error ? error.message : 'The official daily history could not be loaded.',
        });
      });
    return () => {
      active = false;
    };
  }, [metal, retryKey]);

  const rows = useMemo(() => (state.history ? [...state.history.records].reverse() : []), [state.history]);

  return (
    <div role="tabpanel" id="panel-history" aria-labelledby="tab-history">
      <div className="section-heading-row">
        <div>
          <p className="section-eyebrow">Official Horizon history</p>
          <h3 className="section-title">Daily circulation snapshots</h3>
          <p className="section-desc">
            Every cumulative record Horizon returns for {metal}. The date is the UTC day bucket; the ledger is the last qualifying
            event in that bucket. Choose any row to load its official snapshot above.
          </p>
        </div>
        {state.status === 'ready' && state.history ? (
          <div className="history-meta">
            <span>
              <strong>{state.history.records.length.toLocaleString('en-US')}</strong> snapshots
            </span>
            {state.history.indexedThroughLedger ? (
              <span>
                node indexed through ledger <strong>{formatLedger(state.history.indexedThroughLedger)}</strong>
                {state.history.indexedThroughClosedAt
                  ? ` · ${formatUtcTimestamp(state.history.indexedThroughClosedAt)}`
                  : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {state.status === 'loading' ? (
        <div className="loading-block" role="status">
          <span className="loading-pulse" aria-hidden="true" />
          <span>Reading the full daily history from Horizon…</span>
        </div>
      ) : null}

      {state.status === 'error' ? (
        <div className="inline-alert is-danger" role="alert">
          <div>
            <strong>History could not be loaded.</strong> {state.error}
          </div>
          <button type="button" className="button is-small" onClick={() => setRetryKey((value) => value + 1)}>
            <IconRefresh size={14} />
            Try again
          </button>
        </div>
      ) : null}

      {state.status === 'ready' && state.history ? (
        <>
          <p className="mobile-scroll-hint">Swipe the table sideways to see all amounts →</p>
          <div className="table-scroll history-scroll">
            <table className="table is-fullwidth is-narrow history-table">
              <caption className="sr-only">Official cumulative Kinesis {metal} circulation records by UTC day.</caption>
              <thead>
                <tr>
                  <th scope="col">Day (UTC)</th>
                  <th scope="col" className="num">
                    Last ledger
                  </th>
                  <th scope="col" className="num">
                    Minted
                  </th>
                  <th scope="col" className="num">
                    Redeemed
                  </th>
                  <th scope="col" className="num">
                    Circulation
                  </th>
                  <th scope="col">
                    <span className="sr-only">Check snapshot</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((point) => {
                  const isCurrent = currentLedger === point.ledger;
                  return (
                    <tr key={`${point.date}-${point.ledger}`} className={isCurrent ? 'is-current-row' : undefined}>
                      <td className="history-day">{formatUtcDay(point.date)}</td>
                      <td className="num mono">{formatLedger(point.ledger)}</td>
                      <td className="num">{formatStroops(point.mintedStroops, 7)}</td>
                      <td className="num">{formatStroops(point.redeemedStroops, 7)}</td>
                      <td className="num strong-number">{formatStroops(point.circulationStroops, 7)}</td>
                      <td className="history-action-cell">
                        <button
                          type="button"
                          className="button is-small is-white history-check-button"
                          onClick={() => onSelectLedger(point.ledger)}
                          aria-label={`Load official ${metal} snapshot at ledger ${point.ledger}`}
                        >
                          {isCurrent ? 'Viewing' : 'Check'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="table-note">
            Source: <code>GET /coin_in_circulation?from=2019-01-01T00:00:00Z</code>. Horizon groups by UTC date, so this history
            is useful for choosing a day and ledger; use the ledger endpoint above for the exact event timestamp.
          </p>
        </>
      ) : null}
    </div>
  );
}
