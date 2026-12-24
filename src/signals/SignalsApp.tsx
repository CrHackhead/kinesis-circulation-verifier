import { useEffect, useRef, useState } from 'react';
import { METALS, type Metal } from '../domain/accounts';
import { formatAmount, formatLedger } from '../domain/money';
import {
  BrandMark,
  IconAlert,
  IconCheckCircle,
  IconInfo,
  IconShield,
} from '../components/Icons';
import type {
  ApiErrorBody,
  EventsPage,
  EventKind,
  SignalEvent,
  SupplyMetal,
  SupplyResponse,
} from './types';
import {
  counterpartyLabel,
  formatClock,
  formatEventFull,
  formatEventTimestamp,
  indexPercent,
  signedAmount,
  stateLabel,
} from './display';
import { chainKeyOf, compareChainKeys } from './ordering';

const PAGE_SIZE = 12;
const REFRESH_MS = 12_000;
type MetalFilter = 'ALL' | Metal;
type KindFilter = 'all' | EventKind;
interface FeedFilter {
  metal: MetalFilter;
  kind: KindFilter;
}

const METAL_FILTERS: MetalFilter[] = ['ALL', ...METALS];
const KIND_FILTERS: Array<{ value: KindFilter; label: string }> = [
  { value: 'all', label: 'All events' },
  { value: 'mint', label: 'Mints' },
  { value: 'redemption', label: 'Redemptions' },
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    let message = `The Signals API returned HTTP ${response.status}.`;
    try {
      const body = (await response.json()) as Partial<ApiErrorBody>;
      if (body.error && typeof body.error.message === 'string') message = body.error.message;
    } catch {
      // Non-JSON error body: keep the HTTP status message.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

/** Newest first in the same chronological order the API uses across both metals. */
function sortNewestFirst(events: SignalEvent[]): SignalEvent[] {
  return [...events].sort((left, right) => compareChainKeys(chainKeyOf(right), chainKeyOf(left)));
}

function feedUrl(filter: FeedFilter, limit = PAGE_SIZE): string {
  const params = new URLSearchParams();
  if (filter.metal !== 'ALL') params.set('metal', filter.metal);
  if (filter.kind !== 'all') params.set('kind', filter.kind);
  params.set('order', 'desc');
  params.set('limit', String(limit));
  return `/api/v1/events?${params.toString()}`;
}

/** Deep links from Payment Trace: /signals.html?metal=KAU&kind=mint preselects the feed filters. */
function initialFilterFromUrl(): FeedFilter {
  if (typeof window === 'undefined') return { metal: 'ALL', kind: 'all' };
  const params = new URLSearchParams(window.location.search);
  const metal = params.get('metal');
  const kind = params.get('kind');
  return {
    metal: metal === 'KAU' || metal === 'KAG' ? metal : 'ALL',
    kind: kind === 'mint' || kind === 'redemption' ? kind : 'all',
  };
}

function useSupplySignals() {
  const [filter, setFilter] = useState<FeedFilter>(initialFilterFromUrl);
  const [supply, setSupply] = useState<SupplyResponse | null>(null);
  const [supplyError, setSupplyError] = useState<string | null>(null);
  const [events, setEvents] = useState<SignalEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [olderUrl, setOlderUrl] = useState<string | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const epochRef = useRef(0);
  const olderLoadedRef = useRef(false);
  const eventsRef = useRef<SignalEvent[]>([]);
  const listVersionRef = useRef(0);

  useEffect(() => {
    const epoch = ++epochRef.current;
    const controller = new AbortController();
    olderLoadedRef.current = false;
    listVersionRef.current += 1;
    eventsRef.current = [];
    setInitialLoading(true);
    setEvents([]);
    setOlderUrl(null);
    setEventsError(null);
    setLoadingOlder(false);

    async function refresh(first: boolean): Promise<void> {
      const [supplyResult, eventsResult] = await Promise.allSettled([
        fetchJson<SupplyResponse>('/api/v1/supply', controller.signal),
        fetchJson<EventsPage>(feedUrl(filter), controller.signal),
      ]);
      if (epochRef.current !== epoch) return;
      if (supplyResult.status === 'fulfilled') {
        setSupply(supplyResult.value);
        setSupplyError(null);
      } else if (!controller.signal.aborted) {
        setSupplyError(errorText(supplyResult.reason));
      }
      if (eventsResult.status === 'fulfilled') {
        const page = eventsResult.value;
        const previous = first ? [] : eventsRef.current;
        // If the newest page does not overlap what is already displayed, more
        // than a page of matching events arrived since the last refresh (for
        // example during the first backfill). Rebuild from the newest page
        // instead of silently leaving a gap; "Load older" restarts from there.
        const oldestFresh = page.events.at(-1);
        const newestDisplayed = previous[0];
        const disjoint =
          previous.length > 0 &&
          page.events.length > 0 &&
          oldestFresh !== undefined &&
          newestDisplayed !== undefined &&
          compareChainKeys(chainKeyOf(oldestFresh), chainKeyOf(newestDisplayed)) > 0;
        const base = disjoint ? [] : previous;
        const seen = new Set(base.map((event) => event.id));
        const incoming = page.events.filter((event) => !seen.has(event.id));
        const merged = incoming.length === 0 ? base : sortNewestFirst([...base, ...incoming]);
        eventsRef.current = merged;
        setEvents(merged);
        if (disjoint) {
          listVersionRef.current += 1;
          olderLoadedRef.current = false;
          setLoadingOlder(false);
          setOlderUrl(page.page.next);
        } else if (!olderLoadedRef.current) {
          // Until the reader pages back, keep the "older" pointer at the newest page.
          setOlderUrl(page.page.next);
        }
        setEventsError(null);
      } else if (!controller.signal.aborted) {
        setEventsError(errorText(eventsResult.reason));
      }
      if (!controller.signal.aborted) {
        setLastUpdated(new Date());
        if (first) setInitialLoading(false);
      }
    }

    void refresh(true);
    const timer = window.setInterval(() => {
      void refresh(false);
    }, REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [filter, reloadKey]);

  async function loadOlder(): Promise<void> {
    if (!olderUrl || loadingOlder) return;
    const epoch = epochRef.current;
    const listVersion = listVersionRef.current;
    setLoadingOlder(true);
    try {
      const page = await fetchJson<EventsPage>(olderUrl);
      if (epochRef.current !== epoch || listVersionRef.current !== listVersion) return;
      olderLoadedRef.current = true;
      const previous = eventsRef.current;
      const seen = new Set(previous.map((event) => event.id));
      const incoming = page.events.filter((event) => !seen.has(event.id));
      const merged = incoming.length === 0 ? previous : sortNewestFirst([...previous, ...incoming]);
      eventsRef.current = merged;
      setEvents(merged);
      setOlderUrl(page.page.next);
      setEventsError(null);
    } catch (error) {
      if (epochRef.current === epoch && listVersionRef.current === listVersion) setEventsError(errorText(error));
    } finally {
      if (epochRef.current === epoch && listVersionRef.current === listVersion) setLoadingOlder(false);
    }
  }

  return {
    filter,
    setFilter,
    supply,
    supplyError,
    events,
    eventsError,
    olderUrl,
    initialLoading,
    loadingOlder,
    lastUpdated,
    loadOlder,
    retry: () => setReloadKey((key) => key + 1),
  };
}

function StatePill({ metal }: { metal: SupplyMetal }) {
  const tone =
    metal.state === 'live' ? 'is-live' : metal.state === 'degraded' ? 'is-degraded' : 'is-progress';
  return (
    <span className={`signal-state ${tone}`}>
      <span className="signal-state-dot" aria-hidden="true" />
      {stateLabel(metal)}
    </span>
  );
}

function VerificationBadge({ metal }: { metal: SupplyMetal }) {
  const { verification } = metal;
  if (verification.status === 'matched') {
    return (
      <span className="signal-verify is-match" title={verification.checkedAt ?? undefined}>
        <IconCheckCircle size={14} />
        Matches official Horizon at ledger {formatLedger(verification.checkedLedger ?? 0)}
      </span>
    );
  }
  if (verification.status === 'mismatch') {
    return (
      <span className="signal-verify is-mismatch" title={metal.lastError ?? undefined}>
        <IconAlert size={14} />
        Does not match the official Horizon snapshot
      </span>
    );
  }
  if (verification.status === 'stale') {
    return (
      <span className="signal-verify is-stale">
        <IconInfo size={14} />
        Last verified at ledger {formatLedger(verification.checkedLedger ?? 0)}; catching up
      </span>
    );
  }
  return (
    <span className="signal-verify is-pending">
      <IconInfo size={14} />
      Verification pending
    </span>
  );
}

function SupplyCard({ metal }: { metal: SupplyMetal }) {
  const inProgress = metal.state === 'backfilling' || metal.state === 'catching_up';
  const progress = indexPercent(metal);
  const eventCount = metal.mintEvents + metal.redemptionEvents;
  const empty = metal.asOfLedger === null && eventCount === 0;
  return (
    <article
      className={`box signal-card ${metal.metal === 'KAU' ? 'is-gold' : 'is-silver'}`}
      aria-labelledby={`supply-${metal.metal}-title`}
    >
      <div className="signal-card-top">
        <div className="signal-card-id">
          <span className={`coin-badge ${metal.metal === 'KAU' ? 'is-gold' : 'is-silver'}`} aria-hidden="true">
            {metal.metal === 'KAU' ? 'Au' : 'Ag'}
          </span>
          <div>
            <p className="panel-eyebrow">
              {metal.metal === 'KAU' ? 'Kinesis Gold' : 'Kinesis Silver'} · circulation
            </p>
            <h2 className="panel-title" id={`supply-${metal.metal}-title`}>
              {metal.metal}
            </h2>
          </div>
        </div>
        <StatePill metal={metal} />
      </div>

      <p className="signal-circulation" aria-label={`Circulating ${metal.metal}`}>
        <span className="signal-circulation-value">{empty ? '—' : formatAmount(metal.circulation, 4)}</span>
        <span className="signal-circulation-unit">{metal.metal}</span>
      </p>
      <p className="signal-exact">
        Exact: <span className="mono">{metal.circulation}</span>
      </p>

      <dl className="signal-stats">
        <div>
          <dt>Minted</dt>
          <dd>{formatAmount(metal.minted, 4)}</dd>
        </div>
        <div>
          <dt>Redeemed</dt>
          <dd>{formatAmount(metal.redeemed, 4)}</dd>
        </div>
        <div>
          <dt>Indexed events</dt>
          <dd>{eventCount.toLocaleString('en-US')}</dd>
        </div>
      </dl>

      <div className="signal-card-meta">
        <p className="signal-asof">
          {metal.asOfLedger !== null && metal.asOfTimestamp ? (
            <>
              As of ledger <strong>{formatLedger(metal.asOfLedger)}</strong> · {formatEventFull(metal.asOfTimestamp)}
            </>
          ) : (
            'No qualifying events indexed yet'
          )}
        </p>
        <VerificationBadge metal={metal} />
        {metal.verification.status === 'matched' && metal.verification.checkedAt ? (
          <p className="signal-checked">Checked {formatClock(new Date(metal.verification.checkedAt))}</p>
        ) : null}
      </div>

      {inProgress ? (
        <div className="signal-progress">
          <div className="signal-progress-line">
            <span>{metal.state === 'backfilling' ? 'Backfilling from genesis' : 'Catching up to official Horizon'}</span>
            <span>{progress}% of ledger progress</span>
          </div>
          <div
            className="signal-progress-track"
            role="progressbar"
            aria-label={`${metal.metal} index progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
          <p className="signal-progress-note">
            {metal.progress.pagesProcessed.toLocaleString('en-US')} pages · {metal.progress.operationsProcessed.toLocaleString('en-US')}{' '}
            operations scanned · target ledger {metal.targetLedger ? formatLedger(metal.targetLedger) : 'pending'}
          </p>
        </div>
      ) : null}

      {metal.lastError ? (
        <p className="signal-alert" role="status">
          <IconAlert size={15} />
          <span>
            {metal.state === 'live' ? 'Index warning: ' : 'Latest sync issue: '}
            {metal.lastError}
          </span>
        </p>
      ) : null}
    </article>
  );
}

function EventRow({ event }: { event: SignalEvent }) {
  const stamp = formatEventTimestamp(event.timestamp);
  return (
    <tr>
      <td className="signal-col-time" title={event.timestamp}>
        <span className="signal-time">{stamp?.date ?? event.timestamp}</span>
        {stamp ? <span className="signal-clock">{stamp.time}</span> : null}
      </td>
      <td>
        <span className={`signal-kind is-${event.kind}`}>{event.kind === 'mint' ? 'Mint' : 'Redemption'}</span>
      </td>
      <td className="signal-num" title={`${event.amount} ${event.metal} · ${event.operationType}`}>
        <span className={`signal-amount is-${event.kind}`}>{signedAmount(event)}</span>
        <span className="signal-unit">{event.metal}</span>
      </td>
      <td className="signal-num signal-mono signal-col-ledger">{formatLedger(event.ledger)}</td>
      <td className="signal-col-counterparty" title={event.destinationAccount}>
        <span className="signal-counterparty">{counterpartyLabel(event)}</span>
      </td>
      <td className="signal-num signal-mono signal-col-after" title={`${event.supplyAfter.circulation} ${event.metal}`}>
        {formatAmount(event.supplyAfter.circulation, 4)}
      </td>
    </tr>
  );
}

type Feed = ReturnType<typeof useSupplySignals>;

function FeedSection({ feed }: { feed: Feed }) {
  const {
    filter,
    setFilter,
    events,
    eventsError,
    olderUrl,
    initialLoading,
    loadingOlder,
    lastUpdated,
    loadOlder,
  } = feed;
  const hasEvents = events.length > 0;

  return (
    <section className="box signals-panel" id="feed" aria-labelledby="feed-title">
      <div className="signals-section-head">
        <div>
          <p className="panel-eyebrow">Indexed events</p>
          <h2 id="feed-title" className="panel-title">
            Mint &amp; redemption feed
          </h2>
        </div>
        <p className="signals-updated" aria-live="polite">
          {eventsError ? (
            <span className="signals-updated-error">Refresh issue: {eventsError} Retrying…</span>
          ) : lastUpdated ? (
            <>Updated {formatClock(lastUpdated)} · auto-refresh {REFRESH_MS / 1000}s</>
          ) : (
            'Connecting…'
          )}
        </p>
      </div>
      <p className="signals-lede">
        Newest first. Each row is a qualifying on-chain mint or redemption, with the replayed circulation after it.
        Amounts are shown to four decimals; the API carries all seven.
      </p>

      <div className="signals-filters">
        <div className="signal-filter-group" role="group" aria-label="Filter by metal">
          {METAL_FILTERS.map((metal) => (
            <button
              key={metal}
              type="button"
              className={`signal-filter ${filter.metal === metal ? 'is-active' : ''}`}
              aria-pressed={filter.metal === metal}
              onClick={() => setFilter({ ...filter, metal })}
            >
              {metal === 'ALL' ? 'All metals' : metal}
            </button>
          ))}
        </div>
        <div className="signal-filter-group" role="group" aria-label="Filter by event type">
          {KIND_FILTERS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              className={`signal-filter ${filter.kind === entry.value ? 'is-active' : ''}`}
              aria-pressed={filter.kind === entry.value}
              onClick={() => setFilter({ ...filter, kind: entry.value })}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>

      {hasEvents ? (
        <div className="signal-table-container">
          <table className="signals-table">
            <thead>
              <tr>
                <th scope="col">Time (UTC)</th>
                <th scope="col">Event</th>
                <th scope="col" className="signal-num">
                  Amount
                </th>
                <th scope="col" className="signal-num signal-col-ledger">
                  Ledger
                </th>
                <th scope="col" className="signal-col-counterparty">
                  Counterparty
                </th>
                <th scope="col" className="signal-num signal-col-after">
                  Circulation after
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <EventRow key={event.id} event={event} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="signals-empty" role="status">
          {initialLoading
            ? 'Loading indexed events…'
            : eventsError
              ? `Events could not be loaded: ${eventsError} The page will retry automatically.`
              : 'No indexed events match this filter yet. The first backfill writes events as it scans, and this view refreshes automatically.'}
        </div>
      )}

      <div className="signals-feed-foot">
        <span className="signals-count">
          {hasEvents ? `${events.length.toLocaleString('en-US')} event${events.length === 1 ? '' : 's'} loaded` : ''}
        </span>
        {olderUrl ? (
          <button type="button" className="button is-small signal-more" onClick={() => void loadOlder()} disabled={loadingOlder}>
            {loadingOlder ? 'Loading…' : 'Load older events'}
          </button>
        ) : hasEvents ? (
          <span className="signals-end">Reached the oldest indexed event for this filter.</span>
        ) : null}
      </div>
    </section>
  );
}

function ApiSection() {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const curl = `curl "${origin}/api/v1/events?metal=KAU&kind=redemption&order=desc&limit=5"`;
  return (
    <section className="box signals-api" id="api" aria-labelledby="api-title">
      <div className="signals-section-head">
        <div>
          <p className="panel-eyebrow">API &amp; webhooks</p>
          <h2 id="api-title" className="panel-title">
            Use the feed in your app
          </h2>
        </div>
        <span className="status-badge is-neutral">Public read · CORS enabled</span>
      </div>
      <p className="signals-api-lede">
        The index behind this page is a JSON API. Read endpoints need no key. Webhook subscriptions are created with
        the server&apos;s admin token and deliver signed, retried POSTs whenever a new mint or redemption matches your
        filters.
      </p>

      <div className="signal-endpoints">
        <div className="signal-endpoint">
          <span className="signal-method is-get">GET</span>
          <code className="signal-path">/api/v1/supply</code>
          <span className="signal-desc">Latest totals, index state and verification for KAU and KAG</span>
        </div>
        <div className="signal-endpoint">
          <span className="signal-method is-get">GET</span>
          <code className="signal-path">/api/v1/events</code>
          <span className="signal-desc">
            Filter by <code>metal</code>, <code>kind</code>, <code>after</code>/<code>before</code> cursor · limit ≤ 200
          </span>
        </div>
        <div className="signal-endpoint">
          <span className="signal-method is-get">GET</span>
          <code className="signal-path">/api/v1/supply/daily</code>
          <span className="signal-desc">UTC day flows, net issuance and cumulative supply for one metal</span>
        </div>
        <div className="signal-endpoint">
          <span className="signal-method is-post">POST</span>
          <code className="signal-path">/api/v1/webhooks</code>
          <span className="signal-desc">
            Create a signed webhook · admin bearer token · filters for metal, kind and minimum amount
          </span>
        </div>
      </div>

      <div className="signal-curl">
        <div className="signal-curl-head">
          <span>Try it</span>
          <span>JSON · no key required</span>
        </div>
        <pre>
          <code>{curl}</code>
        </pre>
      </div>

      <p className="signals-api-note">
        <strong>Webhook deliveries</strong> carry an <code>X-Kinesis-Signal-Signature</code> of{' '}
        <code>sha256=&lt;HMAC-SHA256(secret, &quot;timestamp.body&quot;)&gt;</code>. They are retried with backoff and
        are at-least-once, so dedupe on <code>X-Kinesis-Signal-Delivery</code>.{' '}
        <a href="/api/v1" target="_blank" rel="noreferrer">
          Endpoint discovery
        </a>{' '}
        · full contract in <code>docs/SIGNAL_API.md</code>.
      </p>
      <p className="signals-api-note signals-api-foot">
        Indexing rule: the same published Kinesis definition used by the Circulation Verifier — native mints from
        Emission and redemptions to Emission/Root, excluding the Fee Pool, failed operations and non-native payments.
        This is an independent prototype, not affiliated with or endorsed by Kinesis.
      </p>
    </section>
  );
}

function UnavailablePanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="box signals-unavailable" role="alert">
      <h2>Supply Signals API is not reachable</h2>
      <p>
        This page reads <code>/api/v1</code> from the same origin. Run <code>npm run demo</code> to build the UI and
        start the full server, or <code>npm run signal</code> if the UI is already built. The minimal{' '}
        <code>npm run preview</code> server does not host the Signals API.
      </p>
      <p>Last error: {message}</p>
      <div className="signals-unavailable-actions">
        <button type="button" className="button is-small is-ink" onClick={onRetry}>
          Try again
        </button>
        <a href="/" className="button is-small is-white">
          Back to Circulation Verifier
        </a>
      </div>
    </section>
  );
}

export default function SignalsApp() {
  const feed = useSupplySignals();
  const { supply, supplyError, initialLoading, retry } = feed;
  const showUnavailable = supply === null && supplyError !== null && !initialLoading;

  return (
    <div className="site-shell signals-shell">
      <header className="site-header">
        <div className="container header-inner">
          <a className="brand-button signals-brand" href="/" aria-label="Back to Circulation Verifier">
            <BrandMark size={34} />
            <span className="brand-wordmark">
              <span className="brand-primary">SUPPLY</span>
              <span className="brand-rule" aria-hidden="true" />
              <span className="brand-secondary">SIGNALS</span>
            </span>
          </a>
          <div className="header-meta">
            <span className="network-pill">
              <span className="network-dot" aria-hidden="true" />
              Kinesis mainnet
            </span>
            <span className="read-only-pill">
              <IconShield size={14} />
              Read-only
            </span>
            <a className="signals-link" href="/">
              <span className="signals-link-long">Circulation verifier</span>
              <span className="signals-link-short">Verifier</span>
              <span aria-hidden="true">←</span>
            </a>
          </div>
        </div>
      </header>

      <main className="container main-content signals-main">
        <section className="box page-head signals-head" aria-labelledby="page-title">
          <p className="page-kicker">Kinesis mainnet · KAU &amp; KAG</p>
          <h1 id="page-title" className="title page-title">
            Supply Signals
          </h1>
          <p className="page-subtitle">
            Every Kinesis gold and silver mint and redemption, indexed incrementally from official Horizon — readable by
            any app through an open API, and pushed to yours with signed webhooks.
          </p>
        </section>

        {supply === null && supplyError === null && initialLoading ? (
          <section className="box signals-placeholder" role="status" aria-busy="true">
            <span className="signals-spinner" aria-hidden="true" />
            Reading the supply index from the Signals API…
          </section>
        ) : null}

        {showUnavailable ? <UnavailablePanel message={supplyError ?? 'Unknown error'} onRetry={retry} /> : null}

        {supply !== null ? (
          <section className="signals-status-grid" aria-label="Supply index status">
            {supply.metals.map((metal) => (
              <SupplyCard key={metal.metal} metal={metal} />
            ))}
          </section>
        ) : null}

        {supply !== null ? <FeedSection feed={feed} /> : null}
        <ApiSection />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p>
            <strong>Supply Signals</strong> is part of Circulation Verifier, an independent, read-only project that is
            not affiliated with or endorsed by Kinesis. No wallet connection, cookies or analytics.
          </p>
          <p>
            Figures are replayed from official Horizon operations and checked against the official circulation snapshot.
            They are an accounting view, not investment advice. More independent tools:{' '}
            <a href="/tools.html">All tools</a> · <a href="/address-check.html">Address Check</a> ·{' '}
            <a href="/statements.html">Yield Receipts</a> · <a href="/backing.html">Backing — Verify</a>.
          </p>
        </div>
      </footer>
    </div>
  );
}
