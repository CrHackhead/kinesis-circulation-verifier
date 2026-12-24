import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { classifyAddressInput, normalizePublicKey } from '../domain/strkey';
import { lookupInVerifiedRegistry, verifyRegistryInBrowser } from '../registry/browser';
import type { AddressLookupResponse, RegistryPayload, RegistryResponse } from '../registry/types';
import { ToolShell } from '../tools/ToolShell';

const STATIC_MODE = import.meta.env.VITE_STATIC_TRUST === 'true';
const VERIFIED_WHERE = STATIC_MODE ? 'verified in this browser with WebCrypto' : 'verified by this server';

const ROLE_TONE: Record<string, string> = {
  root: 'is-navy',
  emission: 'is-gold',
  hotWallet: 'is-silver',
  feePool: 'is-muted',
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    if (body.error?.message) return body.error.message;
  } catch {
    // Fall through to the HTTP status.
  }
  return `The registry API returned HTTP ${response.status}.`;
}

export default function AddressCheckApp() {
  const [registry, setRegistry] = useState<RegistryResponse | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<AddressLookupResponse | null>(null);
  const [localError, setLocalError] = useState<{ tone: 'danger' | 'warning'; message: string } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [verifiedPayload, setVerifiedPayload] = useState<RegistryPayload | null>(null);
  const [copied, setCopied] = useState(false);
  const autoRanRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        if (STATIC_MODE) {
          const url = new URL('./data/address-check.json', window.location.href).toString();
          const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (!response.ok) throw new Error(`The static registry snapshot could not be loaded (HTTP ${response.status}).`);
          const wrapper = (await response.json()) as RegistryResponse;
          const verified = await verifyRegistryInBrowser(wrapper);
          if (controller.signal.aborted) return;
          setRegistry(wrapper);
          setVerifiedPayload(verified.payload);
        } else {
          const response = await fetch('/api/v1/addresses', { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (!response.ok) throw new Error(await readError(response));
          setRegistry((await response.json()) as RegistryResponse);
        }
      } catch (error) {
        if (!controller.signal.aborted) setRegistryError(errorText(error));
      }
    })();
    return () => controller.abort();
  }, []);

  async function check(raw: string, updateUrl = true): Promise<void> {
    setResult(null);
    setLookupError(null);
    setLocalError(null);
    const kind = classifyAddressInput(raw);
    if (kind === 'empty') {
      setLocalError({ tone: 'warning', message: 'Paste a Kinesis public address starting with G (56 characters).' });
      return;
    }
    if (kind === 'secret-key') {
      // Never send, log or echo a secret-shaped input. It stays in this input box only.
      setLocalError({
        tone: 'danger',
        message:
          'That looks like a Kinesis secret key (it starts with S). Do not share it with anyone or paste it into any website or chat. It was NOT sent anywhere or checked. Revoke it in KMS if you have exposed it.',
      });
      return;
    }
    const address = normalizePublicKey(raw);
    if (kind !== 'public-key' || !address) {
      setLocalError({
        tone: 'warning',
        message:
          'That is not a valid Kinesis public address. A public address has 56 characters, starts with G and includes a built-in checksum. Only paste public addresses here — never a secret key or recovery phrase.',
      });
      return;
    }
    setLoading(true);
    try {
      let lookup: AddressLookupResponse;
      if (STATIC_MODE) {
        if (!registry || !verifiedPayload) throw new Error('The signed registry is not loaded and verified yet. Try again in a moment.');
        lookup = lookupInVerifiedRegistry(registry, verifiedPayload, address);
      } else {
        const response = await fetch(`/api/v1/addresses/${encodeURIComponent(address)}`, { headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(await readError(response));
        lookup = (await response.json()) as AddressLookupResponse;
      }
      setResult(lookup);
      if (updateUrl) {
        // Stable permalink: only a validated public address is placed in the URL. Never a secret-shaped input.
        window.history.replaceState(null, '', `${window.location.pathname}?address=${encodeURIComponent(address)}${window.location.hash}`);
      }
    } catch (error) {
      setLookupError(errorText(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (autoRanRef.current || !registry) return;
    if (STATIC_MODE && !verifiedPayload) return;
    autoRanRef.current = true;
    const addressParam = new URLSearchParams(window.location.search).get('address');
    if (!addressParam) return;
    setQuery(addressParam);
    void check(addressParam, false);
    // check() is intentionally read from this render, once the registry is verified.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, verifiedPayload]);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void check(query);
  }

  function tryExample(): void {
    const entry = registry?.document.payload.entries.find((candidate) => candidate.metal === 'KAU' && candidate.role === 'emission');
    if (!entry) return;
    setQuery(entry.address);
    void check(entry.address);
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
      primary="ADDRESS"
      secondary="CHECK"
      kicker="Payment safety · Kinesis mainnet"
      title="Address Check"
      subtitle="Paste a Kinesis public address to see whether it is one of the eight pinned protocol accounts — and to get a plain reminder that knowing an address is not the same as it being safe to pay."
    >
      {STATIC_MODE ? (
        <p className="trust-notice is-warning" role="note">
          <strong>Static build.</strong> The signed registry snapshot travels with this page and is verified in your browser with WebCrypto Ed25519;
          lookups run locally. No server is required. The trust anchor is the public key bundled with this copy, so serve it from a host you trust —
          or pin the fingerprint from the repository out of band.
        </p>
      ) : null}
      <section className="box trust-panel" aria-labelledby="address-form-title">
        <p className="panel-eyebrow">Check an address</p>
        <h2 id="address-form-title" className="panel-title">
          Is this a known Kinesis core account?
        </h2>
        <p className="trust-lede">
          Paste a public address (<code>G…</code>). It is validated locally first — checksum, length and prefix.{' '}
          {STATIC_MODE
            ? 'This static build sends nothing to a server: the signed registry is verified here and lookups run in your browser.'
            : "Only a valid public address is sent to this site's lookup API."}{' '}
          Secret seeds (<code>S…</code>) are refused in your browser and are never transmitted.
        </p>
        <form className="addr-form" onSubmit={onSubmit} noValidate>
          <label className="sr-only" htmlFor="address-input">
            Kinesis public address
          </label>
          <input
            id="address-input"
            className="input addr-input"
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLocalError(null);
            }}
            placeholder="G… your Kinesis public address"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="address-input-help"
          />
          <button type="submit" className="button is-ink trust-button" disabled={loading}>
            {loading ? 'Checking…' : 'Check address'}
          </button>
          <button type="button" className="button is-small is-white trust-button-secondary" onClick={tryExample} disabled={!registry || loading}>
            Try a known account
          </button>
        </form>
        <p id="address-input-help" className="trust-hint">
          Never paste a secret key or recovery phrase. Kinesis will never ask for one, and this page does not want it.
        </p>

        {localError ? (
          <p className={`trust-notice ${localError.tone === 'danger' ? 'is-danger' : 'is-warning'}`} role="alert">
            {localError.message}
          </p>
        ) : null}
        {lookupError ? (
          <p className="trust-notice is-danger" role="alert">
            Lookup failed: {lookupError}
          </p>
        ) : null}
      </section>

      {result ? (
        <section
          className={`box verdict-card ${result.verdict === 'known-core-account' ? 'is-known' : 'is-unknown'}`}
          aria-live="polite"
          aria-labelledby="verdict-title"
        >
          <div className="verdict-head">
            <div>
              <p className="panel-eyebrow">Result for {result.address.slice(0, 6)}…{result.address.slice(-6)}</p>
              <h2 id="verdict-title" className="verdict-title">
                {result.verdict === 'known-core-account' ? 'Known Kinesis protocol account' : 'Not in this registry'}
              </h2>
            </div>
            <span className={`trust-badge ${result.verdict === 'known-core-account' ? 'is-warning' : 'is-muted'}`}>
              {result.verdict === 'known-core-account' ? 'Core account' : 'Unknown to registry'}
            </span>
          </div>
          <p className="verdict-address">{result.address}</p>
          {result.entries.length > 0 ? (
            <div className="verdict-entries">
              {result.entries.map((entry) => (
                <div key={`${entry.metal}:${entry.role}`} className="verdict-entry">
                  <div className="verdict-entry-top">
                    <span className={`role-pill ${ROLE_TONE[entry.role] ?? 'is-muted'}`}>
                      {entry.metal} · {entry.label}
                    </span>
                    <span className="verdict-entry-summary">{entry.summary}</span>
                  </div>
                  <p className="trust-notice is-warning verdict-warning">{entry.warning}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="verdict-notice">{result.notice}</p>
          )}
          {result.entries.length > 0 ? <p className="verdict-notice">{result.notice}</p> : null}
          <p className="verdict-meta">
            Registry key <code>{result.registry.keyId}</code> · {VERIFIED_WHERE} · generated{' '}
            {result.registry.generatedAt.slice(0, 10)}
          </p>
          <p className="verdict-links">
            <button type="button" className="button is-small is-white trust-button-secondary" onClick={() => void copyLink()}>
              {copied ? 'Link copied' : 'Copy link to this result'}
            </button>
            <span>Only the validated address is put in the page URL, so the link is shareable. A secret key is never put in a URL.</span>
          </p>
        </section>
      ) : null}

      <section className="box trust-panel" aria-labelledby="registry-title">
        <div className="trust-section-head">
          <div>
            <p className="panel-eyebrow">Signed community registry</p>
            <h2 id="registry-title" className="panel-title">
              The eight pinned protocol accounts
            </h2>
          </div>
          {registry ? (
            <span className="trust-badge is-ok">{STATIC_MODE ? 'Ed25519 verified in your browser' : 'Ed25519 signature verified'}</span>
          ) : registryError ? (
            <span className="trust-badge is-danger">Registry unavailable</span>
          ) : (
            <span className="trust-badge is-muted">Loading registry…</span>
          )}
        </div>

        {registryError ? (
          <p className="trust-notice is-danger" role="alert">
            The signed registry could not be loaded: {registryError}. Address lookup is unavailable until{' '}
            {STATIC_MODE ? 'the static registry snapshot is present and passes in-browser signature verification.' : 'the API server is running with its registry files.'}
          </p>
        ) : null}

        {registry ? (
          <>
            <p className="trust-lede">
              Derived from the same four pinned Kinesis accounting accounts per metal that the Circulation Verifier uses
              (Root, Emission, Hot Wallet, Fee Pool). The list is signed with an Ed25519 key;{' '}
              {STATIC_MODE
                ? 'your browser verifies the signature and the pinned-address rules before answering any lookup.'
                : 'the server verifies the signature and the pinned-address rules before answering any lookup.'}
            </p>
            <div className="trust-scroll">
              <table className="trust-table registry-table">
                <thead>
                  <tr>
                    <th scope="col">Metal</th>
                    <th scope="col">Role</th>
                    <th scope="col">Address</th>
                    <th scope="col">What it is</th>
                  </tr>
                </thead>
                <tbody>
                  {registry.document.payload.entries.map((entry) => (
                    <tr key={`${entry.metal}:${entry.address}`}>
                      <td>
                        <span className="registry-metal">{entry.metal}</span>
                      </td>
                      <td>
                        <span className={`role-pill ${ROLE_TONE[entry.role] ?? 'is-muted'}`}>{entry.label}</span>
                      </td>
                      <td>
                        <code className="registry-address">{entry.address}</code>
                      </td>
                      <td className="registry-summary">{entry.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="registry-meta">
              <span>
                <strong>Key ID</strong> <code>{registry.keyId}</code>
              </span>
              <span>
                <strong>Fingerprint (SHA-256)</strong> <code title={registry.fingerprint}>{registry.fingerprint}</code>
              </span>
              <span>
                <strong>Generated</strong> {registry.generatedAt.slice(0, 10)}
              </span>
            </div>
            <p className="trust-note">
              {registry.scope} {registry.disclaimer}
            </p>
            <p className="trust-note">
              Machine-readable: <a href="/api/v1/addresses" target="_blank" rel="noreferrer">/api/v1/addresses</a> (signed
              document + public key) · lookup: <code>/api/v1/addresses/&#123;address&#125;</code> · tiny Node client:{' '}
              <code>sdk/kinesis-address-registry.mjs</code> · full public key below.
            </p>
            <details className="trust-details">
              <summary>Public key PEM (pin this out-of-band when verifying)</summary>
              <pre className="trust-code">{registry.publicKeyPem}</pre>
            </details>
          </>
        ) : null}
      </section>

      <section className="box trust-panel" aria-labelledby="address-method-title">
        <p className="panel-eyebrow">What this proves — and what it does not</p>
        <h2 id="address-method-title" className="panel-title">
          A registry hit is not a payment approval
        </h2>
        <ul className="trust-list">
          <li>
            <strong>Known protocol accounts are not deposit addresses.</strong> Root, Emission, Hot Wallet and Fee Pool
            are protocol bookkeeping accounts. Do not send personal funds to them expecting a credit.
          </li>
          <li>
            <strong>“Not in this registry” is not an accusation.</strong> Kinesis also uses other operational, customer
            and merchant addresses. Only send KAU or KAG to an address you obtained from the official Kinesis app or
            confirmed with Kinesis support.
          </li>
          <li>
            <strong>This list is not exhaustive and not endorsed by Kinesis.</strong> It is a signed community registry
            (key ID above) of the eight pinned protocol accounts. A signature proves integrity relative to the pinned
            public key; it does not make the list official.
          </li>
          <li>
            <strong>No memo, network or exchange-deposit checks.</strong> Stellar-family deposits can require a memo
            or a specific network. This checker does not validate memo rules, ERC-20 contracts or withdrawal routes.
            Follow the sending platform&apos;s instructions.
          </li>
          <li>
            <strong>Secret keys never belong here.</strong> A seed-shaped (<code>S…</code>) input is recognised locally
            and refused without a network request. If you have already shared a secret key, treat it as compromised and
            revoke it in KMS.
          </li>
        </ul>
        <p className="trust-note">
          Reproduce the registry yourself: <code>npm run registry:verify</code> and{' '}
          <code>npm run registry:lookup -- &lt;address&gt;</code>. The source derivation for the pinned accounts lives
          in <code>src/domain/accounts.ts</code> and is re-checked by <code>tests/accounts.test.ts</code>.
        </p>
      </section>
    </ToolShell>
  );
}
