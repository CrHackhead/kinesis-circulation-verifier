import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Metal } from '../domain/accounts';
import { classifyAddressInput, normalizePublicKey } from '../domain/strkey';
import type {
  PaymentTraceAddressResponse,
  PaymentTraceResponse,
  PaymentTraceTransactionResponse,
  TraceAddressNetwork,
  TraceOperation,
  TraceTransactionNetwork,
} from './types';
import { ToolShell } from '../tools/ToolShell';

interface LocalProblem {
  tone: 'warning' | 'danger';
  message: string;
  secret?: boolean;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function interpretInput(raw: string): { kind: 'tx' | 'address'; value: string } | { problem: LocalProblem } {
  const text = raw.trim();
  if (text.length === 0) {
    return { problem: { tone: 'warning', message: 'Paste a transaction hash or a Kinesis public address (starting with G).' } };
  }
  if (/^[0-9a-fA-F]{64}$/.test(text)) return { kind: 'tx', value: text.toLowerCase() };
  const shape = classifyAddressInput(text);
  if (shape === 'secret-key') {
    return {
      problem: {
        tone: 'danger',
        secret: true,
        message:
          'That looks like a secret key (it starts with S). Never share a secret key or paste it into a website. It was NOT sent anywhere. If you have exposed it, revoke it in KMS.',
      },
    };
  }
  const address = normalizePublicKey(text);
  if (shape === 'public-key' && address) return { kind: 'address', value: address };
  return {
    problem: {
      tone: 'warning',
      message:
        'That does not look like a transaction hash or a valid public address. A transaction hash is 64 hexadecimal characters; a Kinesis public address is 56 characters starting with G. (A ledger number is not a transaction hash.) Secret keys and recovery phrases never belong here.',
    },
  };
}

function shortAccount(account: string | null | undefined): string {
  if (!account) return '—';
  return account.length > 20 ? `${account.slice(0, 6)}…${account.slice(-6)}` : account;
}

function fmtAmount(value: string | null): string {
  if (value === null) return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return number.toLocaleString('en-US', { maximumFractionDigits: 7 });
}

function fmtTime(timestamp: string | null): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function qualificationTone(operation: TraceOperation): string {
  if (operation.qualification.qualifying) return 'is-ok';
  if (operation.qualification.diagnostic) return 'is-warning';
  if (!operation.successful) return 'is-danger';
  return 'is-muted';
}

function directionLabel(direction: TraceOperation['direction']): string {
  if (direction === 'in') return 'Received';
  if (direction === 'out') return 'Sent';
  if (direction === 'self') return 'Self';
  return 'Movement';
}

function movementAmount(operation: TraceOperation, metal: Metal, withSign: boolean): string {
  if (operation.amount === null) return 'Amount not carried in the operation';
  const sign = withSign ? (operation.direction === 'in' ? '+' : operation.direction === 'out' ? '−' : '') : '';
  return `${sign}${fmtAmount(operation.amount)} ${metal}`;
}

function AccountLine({ label, account }: { label: string; account: string | null }) {
  if (!account) return null;
  return (
    <span className="trace-flow-line">
      <span className="trace-flow-label">{label}</span>
      <code title={account}>{shortAccount(account)}</code>
    </span>
  );
}

function OperationQualification({ operation }: { operation: TraceOperation }) {
  return (
    <span className="trace-qual">
      <span className={`trust-badge ${qualificationTone(operation)}`}>{operation.qualification.label}</span>
      {operation.qualification.diagnostic ? <span className="trace-qual-note">{operation.qualification.diagnostic}</span> : null}
    </span>
  );
}

function TransactionNetworkCard({ network }: { network: TraceTransactionNetwork }) {
  if (network.status === 'not-found') {
    return (
      <p className="trace-network-miss">
        <span className={`role-pill ${network.metal === 'KAU' ? 'is-gold' : 'is-silver'}`}>{network.metal}</span>{' '}
        No transaction with this hash was found on the Kinesis {network.metal} network.
      </p>
    );
  }
  if (network.status === 'error' || !network.transaction) {
    return (
      <p className="trust-notice is-warning">
        {network.metal}: this network could not be queried right now{network.error ? ` — ${network.error}` : '.'} The other network is shown independently; try again later.
      </p>
    );
  }
  const transaction = network.transaction;
  const metal = network.metal;
  return (
    <section className="box trust-panel trace-card" aria-labelledby={`trace-tx-${network.metal}`}>
      <div className="trust-section-head">
        <div>
          <p className="panel-eyebrow">Kinesis {metal} network · transaction</p>
          <h2 id={`trace-tx-${network.metal}`} className="panel-title">
            Found on the {metal} chain
          </h2>
        </div>
        <span className={`trust-badge ${transaction.successful ? 'is-ok' : 'is-danger'}`}>
          {transaction.successful ? 'Succeeded on chain' : 'Failed on chain'}
        </span>
      </div>
      <div className="trace-tx-meta">
        <span><strong>Transaction</strong> <code title={transaction.hash}>{transaction.hash}</code></span>
        <span><strong>Ledger</strong> {transaction.ledger ?? '—'}</span>
        <span><strong>Time</strong> {fmtTime(transaction.createdAt)}</span>
        <span><strong>Source</strong> <code title={transaction.sourceAccount ?? undefined}>{shortAccount(transaction.sourceAccount)}</code></span>
        <span><strong>Operations</strong> {transaction.operationCount ?? '—'}</span>
      </div>

      {!transaction.successful ? (
        <p className="trust-notice is-danger">This transaction failed on chain. Its operations are shown for context but no KAU/KAG value moved and nothing is counted as a supply event.</p>
      ) : null}

      <div className={`trace-memo ${transaction.memo ? '' : 'is-empty'}`}>
        <div className="trace-memo-head">
          <span className="panel-eyebrow">Public memo</span>
          <span className="trust-badge is-muted">{transaction.memoType === 'none' ? 'no memo' : transaction.memoType}</span>
        </div>
        {transaction.memo ? (
          <>
            <code className="trace-memo-value">{transaction.memo}{transaction.memoTruncated ? '…' : ''}</code>
            {transaction.memoTruncated ? <span className="trace-memo-truncated">Truncated display at 300 characters.</span> : null}
          </>
        ) : (
          <p className="trace-memo-none">No memo is attached to this transaction. (Some deposits or withdrawals require one; absence is not proof either way.)</p>
        )}
        <p className="trust-note">
          A memo is public data. Its presence does not confirm that Kinesis credited a transfer or that the memo was correct; check the official Kinesis account history or support. Never put a secret or personal data in a memo.
        </p>
      </div>

      <div className="trace-qualifying-block">
        <p className="panel-eyebrow">Supply rule</p>
        {network.qualifying.length > 0 ? (
          <ul className="trace-qualifying-list">
            {network.qualifying.map((event) => (
              <li key={`${event.operationIndex}-${event.kind}`}>
                <span className={`trust-badge ${event.kind === 'mint' ? 'is-ok' : 'is-warning'}`}>{event.kind === 'mint' ? 'Qualifying mint' : 'Qualifying redemption'}</span>
                <span>
                  <strong>{fmtAmount(event.amount)} {metal}</strong> · operation #{event.operationIndex + 1} is counted in Supply Signals
                </span>
                <a href={event.signalsUrl}>View in Supply Signals →</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="trace-none">No operation in this transaction is counted as a KAU/KAG supply mint or redemption under the published rule. Native transfers between ordinary accounts can still be real KAU/KAG payments — they are not supply events.</p>
        )}
      </div>

      {network.operations.length > 0 ? (
        <div className="trust-scroll trace-scroll">
          <table className="trust-table trace-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Operation</th>
                <th scope="col">Native {metal} movement</th>
                <th scope="col">Supply rule</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {network.operations.map((operation) => (
                <tr key={`${operation.id ?? operation.index}-${operation.index}`}>
                  <td className="mono">{operation.index + 1}</td>
                  <td>
                    <span className="trace-op-type">{operation.typeLabel}</span>
                    {operation.timestamp ? <span className="trace-op-time">{fmtTime(operation.timestamp)}</span> : null}
                  </td>
                  <td>
                    <span className="trace-amount">{movementAmount(operation, metal, false)}</span>
                    <span className="trace-flow">
                      <AccountLine label="From" account={operation.sourceAccount} />
                      <AccountLine label="To" account={operation.destinationAccount} />
                    </span>
                  </td>
                  <td><OperationQualification operation={operation} /></td>
                  <td>
                    <span className={`trust-badge ${operation.successful ? 'is-ok' : 'is-danger'}`}>{operation.successful ? 'Succeeded' : 'Failed'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="trace-none">No native KAU/KAG movement appears in the operations returned for this transaction.</p>
      )}
      {network.otherOperations > 0 ? (
        <p className="trust-note">
          {network.otherOperations} other operation{network.otherOperations === 1 ? '' : 's'} in this transaction (non-native assets, offers, data or other types) are counted in the operation total but not shown here.
        </p>
      ) : null}
      {network.truncated ? <p className="trust-note">Only the first 600 operations of this transaction were inspected; counts may be incomplete.</p> : null}
      <p className="trust-note trace-links">
        Source: official <a href={network.horizonUrl} target="_blank" rel="noreferrer">Horizon transaction record ↗</a>. Supply rule: same classification as the Circulation Verifier and Supply Signals. “Qualifying” does not mean a customer account was credited.
      </p>
    </section>
  );
}

function AddressNetworkSection({ network, address }: { network: TraceAddressNetwork; address: string }) {
  const metal = network.metal;
  if (network.status === 'not-found') {
    return (
      <p className="trace-network-miss">
        <span className={`role-pill ${metal === 'KAU' ? 'is-gold' : 'is-silver'}`}>{metal}</span> No account or operation history was found on the Kinesis {metal} network for this address. An address can exist on one Kinesis network and not the other.
      </p>
    );
  }
  if (network.status === 'error') {
    return (
      <p className="trust-notice is-warning">
        {metal}: this network could not be queried right now{network.error ? ` — ${network.error}` : '.'} The other network is shown independently.
      </p>
    );
  }
  return (
    <section className="box trust-panel trace-card" aria-labelledby={`trace-address-${metal}`}>
      <div className="trust-section-head">
        <div>
          <p className="panel-eyebrow">Kinesis {metal} network · latest public activity</p>
          <h2 id={`trace-address-${metal}`} className="panel-title">
            {metal} movements for this address
          </h2>
        </div>
        <span className="trust-badge is-muted">
          {network.shown} native movement{network.shown === 1 ? '' : 's'} · latest {network.returned} operation{network.returned === 1 ? '' : 's'}
        </span>
      </div>
      {network.operations.length > 0 ? (
        <div className="trust-scroll trace-scroll">
          <table className="trust-table trace-table address-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Direction</th>
                <th scope="col">Movement</th>
                <th scope="col">Operation</th>
                <th scope="col">Supply rule</th>
                <th scope="col">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {network.operations.map((operation) => (
                <tr key={`${operation.id ?? operation.index}-${operation.index}`}>
                  <td className="trace-op-time">{fmtTime(operation.timestamp)}</td>
                  <td>
                    <span className={`trace-direction is-${operation.direction ?? 'none'}`}>{directionLabel(operation.direction)}</span>
                  </td>
                  <td>
                    <span className={`trace-amount ${operation.direction === 'in' ? 'is-in' : operation.direction === 'out' ? 'is-out' : ''}`}>
                      {movementAmount(operation, metal, true)}
                    </span>
                    {operation.direction === 'in' && operation.sourceAccount ? <AccountLine label="From" account={operation.sourceAccount} /> : null}
                    {operation.direction === 'out' && operation.destinationAccount ? <AccountLine label="To" account={operation.destinationAccount} /> : null}
                    {operation.direction === 'self' ? <span className="trace-flow-line">Same address on both sides</span> : null}
                    {operation.direction === null ? (
                      <>
                        <AccountLine label="From" account={operation.sourceAccount} />
                        <AccountLine label="To" account={operation.destinationAccount} />
                      </>
                    ) : null}
                  </td>
                  <td><span className="trace-op-type">{operation.typeLabel}</span></td>
                  <td>
                    <OperationQualification operation={operation} />
                    {!operation.qualification.qualifying ? null : (
                      <span className="trace-op-note">Counted in Supply Signals, not a credit confirmation.</span>
                    )}
                  </td>
                  <td>
                    {operation.transactionHash ? (
                      <a className="trace-tx-link" href={`?tx=${encodeURIComponent(operation.transactionHash)}`} title={operation.transactionHash}>
                        Trace tx ↗
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="trace-none">
          No native KAU/KAG movement appears in the latest {network.returned} operation{network.returned === 1 ? '' : 's'} returned for this address on {metal}.
        </p>
      )}
      <p className="trust-note">
        Showing the latest {network.returned} public operations returned for {shortAccount(address)} on the {metal} network; {network.otherOperations} other operation{network.otherOperations === 1 ? '' : 's'} not shown.
        {network.hasMore ? ' More history is available through the API cursor.' : ' That is all the operations currently returned for this page.'}{' '}
        This is not a balance statement: native movements can also come from trades, swaps or transfers unrelated to Kinesis customer accounting.
      </p>
      <p className="trust-note trace-links">
        Source: official <a href={network.horizonUrl} target="_blank" rel="noreferrer">Horizon account-operations endpoint ↗</a>. Click “Trace tx” to inspect a transaction’s memo and supply classification.
      </p>
    </section>
  );
}

export default function PaymentTraceApp() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<PaymentTraceResponse | null>(null);
  const [problem, setProblem] = useState<LocalProblem | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [example, setExample] = useState<{ hash: string; metal: Metal; kind: string } | null>(null);

  async function runLookup(raw: string, updateUrl = true): Promise<void> {
    setProblem(null);
    setRequestError(null);
    const parsed = interpretInput(raw);
    if ('problem' in parsed) {
      setResult(null);
      setProblem(parsed.problem);
      if (parsed.problem.secret) window.history.replaceState(null, '', window.location.pathname);
      return;
    }
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch(`/api/v1/payment-trace/${parsed.kind}/${encodeURIComponent(parsed.value)}`, { headers: { Accept: 'application/json' } });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        const message = (body as { error?: { message?: string; retryAfterSeconds?: number } } | null)?.error?.message;
        throw new Error(message ?? `Payment Trace request failed with HTTP ${response.status}.`);
      }
      setResult(body as PaymentTraceResponse);
      if (updateUrl) {
        const url = new URL(window.location.href);
        url.search = '';
        url.searchParams.set(parsed.kind === 'tx' ? 'tx' : 'address', parsed.value);
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch (error) {
      setRequestError(errorText(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tx = params.get('tx');
    const address = params.get('address');
    if (tx) {
      setQuery(tx);
      void runLookup(tx, false);
    } else if (address) {
      setQuery(address);
      void runLookup(address, false);
    }
    void (async () => {
      try {
        const response = await fetch('/api/v1/events?limit=1&order=desc', { headers: { Accept: 'application/json' } });
        if (!response.ok) return;
        const body = (await response.json()) as { events?: Array<{ transactionHash?: string; metal?: Metal; kind?: string }> };
        const event = body.events?.[0];
        if (event?.transactionHash && event.metal) setExample({ hash: event.transactionHash, metal: event.metal, kind: event.kind ?? '' });
      } catch {
        // Examples are optional; the page still works without them.
      }
    })();
    // Run once on mount: deep-link params are read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void runLookup(query);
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

  const transactionResult = result?.kind === 'transaction' ? (result as PaymentTraceTransactionResponse) : null;
  const addressResult = result?.kind === 'address' ? (result as PaymentTraceAddressResponse) : null;
  const anyFound = transactionResult ? transactionResult.networks.some((network) => network.status === 'found') : false;
  const anyAddressOk = addressResult ? addressResult.networks.some((network) => network.status === 'ok') : false;

  return (
    <ToolShell
      primary="PAYMENT"
      secondary="TRACE"
      kicker="KAU/KAG activity · public chains"
      title="Payment Trace"
      subtitle="Did my KAU or KAG arrive? Paste a transaction hash or a public Kinesis address to see native metal movements, the public memo if one exists, and whether an operation counts as a Kinesis supply mint or redemption."
    >
      <section className="box trust-panel" aria-labelledby="trace-form-title">
        <p className="panel-eyebrow">Trace a payment or supply event</p>
        <h2 id="trace-form-title" className="panel-title">
          What happened on chain?
        </h2>
        <p className="trust-lede">
          Uses the official public <strong>Kinesis KAU and KAG Horizon</strong> nodes — no account API keys, no wallet connection. A transaction
          hash is checked on both networks. A public address shows its latest native KAU/KAG movements on each network. Only public blockchain data
          is read; secret keys are refused locally and never sent.
        </p>
        <form className="trace-form" onSubmit={onSubmit} noValidate>
          <label className="sr-only" htmlFor="trace-input">
            Transaction hash or public Kinesis address
          </label>
          <input
            id="trace-input"
            className="input trace-input"
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="64-character transaction hash, or a G… public address"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="trace-input-help"
          />
          <button type="submit" className="button is-ink trust-button" disabled={loading}>
            {loading ? 'Tracing…' : 'Trace'}
          </button>
          {example ? (
            <button
              type="button"
              className="button is-white trust-button-secondary"
              disabled={loading}
              onClick={() => {
                setQuery(example.hash);
                void runLookup(example.hash);
              }}
            >
              Try a recent supply event
            </button>
          ) : null}
        </form>
        <p id="trace-input-help" className="trust-hint">
          A transaction hash is 64 hexadecimal characters — not a ledger number or operation ID. Never paste a secret key (<code>S…</code>) or recovery
          phrase here. Results are cached briefly and limited to 30 lookups per minute per client.
        </p>
        {problem ? (
          <p className={`trust-notice ${problem.tone === 'danger' ? 'is-danger' : 'is-warning'}`} role="alert">
            {problem.message}
          </p>
        ) : null}
        {requestError ? (
          <p className="trust-notice is-danger" role="alert">
            Lookup failed: {requestError}
          </p>
        ) : null}
      </section>

      {transactionResult ? (
        <>
          <div className="trace-result-head">
            <div>
              <p className="panel-eyebrow">Transaction result</p>
              <p className="trace-result-sub">
                {anyFound
                  ? 'The transaction was found on at least one Kinesis network. “Qualifying” events are the only operations counted toward KAU/KAG supply; a normal KAU/KAG payment is a real transfer but not a mint or redemption.'
                  : 'No matching transaction was found on either Kinesis network.'}
              </p>
            </div>
            <button type="button" className="button is-small is-white trust-button-secondary" onClick={() => void copyLink()}>
              {copied ? 'Link copied' : 'Copy link'}
            </button>
          </div>
          <p className="trust-notice" role="note">{transactionResult.notice}</p>
          {transactionResult.warnings.length > 0 ? (
            <p className="trust-notice is-warning" role="status">
              Some data could not be read: {transactionResult.warnings.join(' ')}
            </p>
          ) : null}
          <div className="trace-networks">
            {transactionResult.networks.map((network) => (
              <TransactionNetworkCard key={network.metal} network={network} />
            ))}
          </div>
        </>
      ) : null}

      {addressResult ? (
        <>
          <div className="trace-result-head">
            <div>
              <p className="panel-eyebrow">Address activity result</p>
              <p className="trace-address-full" title={addressResult.address}>{addressResult.address}</p>
              <p className="trace-result-sub">
                {anyAddressOk
                  ? 'Latest public operations on the KAU and KAG networks. Each network is separate — an address can have activity on one and none on the other.'
                  : 'No account activity could be read for this address on either network.'}
              </p>
            </div>
            <button type="button" className="button is-small is-white trust-button-secondary" onClick={() => void copyLink()}>
              {copied ? 'Link copied' : 'Copy link'}
            </button>
          </div>
          <p className="trust-notice" role="note">{addressResult.notice}</p>
          {addressResult.warnings.length > 0 ? (
            <p className="trust-notice is-warning" role="status">
              Some data could not be read: {addressResult.warnings.join(' ')}
            </p>
          ) : null}
          <div className="trace-networks">
            {addressResult.networks.map((network) => (
              <AddressNetworkSection key={network.metal} network={network} address={addressResult.address} />
            ))}
          </div>
        </>
      ) : null}

      <section className="box trust-panel" aria-labelledby="trace-method-title">
        <p className="panel-eyebrow">How to read a result</p>
        <h2 id="trace-method-title" className="panel-title">
          A real transfer, a supply event, and a Kinesis credit are three different things
        </h2>
        <ul className="trust-list">
          <li>
            <strong>Native KAU/KAG movement</strong> — a public payment, account creation, account merge or native leg of a path payment. It
            moved metal on chain. Direction “Received” or “Sent” is relative to the address you looked up.
          </li>
          <li>
            <strong>Qualifying mint / redemption</strong> — the stricter rule used by the Circulation Verifier and Supply Signals: a native
            create-account or payment from Emission to a non-Root account (mint), or from Hot Wallet to Emission/Root (redemption), with Fee Pool
            operations excluded and failed operations ignored. Only these change the published supply. Other transfers shown here do not.
          </li>
          <li>
            <strong>Not a credit confirmation</strong> — this page cannot see Kinesis account books, KYC, linked wallets, the deposit memo rule for
            your account, or whether customer support processed a transfer. If a transfer is absent, pending, or you expected a credit, check the
            official Kinesis app and contact Kinesis support. Do not send funds based only on this page.
          </li>
          <li>
            <strong>Address view scope</strong> — only the latest page of public operations returned per network is shown (native movements only;
            other operation types are counted). It is not a balance history, a tax statement or a complete account ledger. Use the API cursor or
            Horizon for more pages.
          </li>
          <li>
            <strong>Public data and abuse limits</strong> — memos, accounts and amounts are public. Memos are rendered as plain text and truncated at
            300 characters. Transaction results are cached for 60 seconds and address results for 30 seconds; each client is limited to 30 lookups
            per minute. If one network fails, the other is still shown with a warning.
          </li>
          <li>
            <strong>Failed transactions</strong> — shown with a “Failed on chain” label; none of their operations are counted as mint, redemption or
            value movement. “Needs review” diagnostics are shown but not counted.
          </li>
        </ul>
        <p className="trust-note">
          API: <code>GET /api/v1/payment-trace/tx/&#123;hash&#125;</code> ·{' '}
          <code>GET /api/v1/payment-trace/address/&#123;address&#125;?limit=20</code> (public, CORS-enabled). Query params for deep links:{' '}
          <code>?tx=&lt;hash&gt;</code> or <code>?address=&lt;G…&gt;</code>. See the <a href="/api/v1" target="_blank" rel="noreferrer">API discovery document</a>.
        </p>
      </section>
    </ToolShell>
  );
}
