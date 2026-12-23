import { useEffect, useRef, useState } from 'react';
import type { Metal } from '../domain/accounts';
import { METAL_CONFIG } from '../domain/accounts';
import { shortAddress } from '../lib/download';
import { IconCopy, IconExternal, IconInfo } from './Icons';

interface MethodPanelProps {
  metal: Metal;
}

const ACCOUNT_ROWS: Array<{ key: 'root' | 'emission' | 'hotWallet' | 'feePool'; label: string; role: string }> = [
  { key: 'root', label: 'Root', role: 'Destination excluded from mints' },
  { key: 'emission', label: 'Emission', role: 'Source of mints' },
  { key: 'hotWallet', label: 'Hot Wallet', role: 'Source of redemptions' },
  { key: 'feePool', label: 'Fee Pool', role: 'Excluded from both sides' },
];

const LINKS = {
  auditThread: 'https://forum.kinesis.money/t/2026-kinesis-successfully-passes-october-2026-audit/7126',
  guide: 'https://forum.kinesis.money/t/how-you-can-validate-circulation-from-the-kinesis-blockchains/2079/2',
  explorer: 'https://explorer.kinesis.money/',
  rollup:
    'https://github.com/bullioncapital/kinesis-horizon/blob/develop/services/horizon/internal/ingest/processors/kinesis_ops_rollup_processor.go',
  ledgerRule:
    'https://github.com/bullioncapital/kinesis-horizon/blob/develop/services/horizon/internal/db2/history/kinesis_coin_in_circulation.go',
};

export function MethodPanel({ metal }: MethodPanelProps) {
  const config = METAL_CONFIG[metal];
  const [copied, setCopied] = useState<string | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(null);
    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    };
  }, [metal]);

  async function copyAddress(key: string, address: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(key);
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div role="tabpanel" id="panel-method" aria-labelledby="tab-method">
      <div className="section-heading-row">
        <div>
          <p className="section-eyebrow">Method & source accounts</p>
          <h3 className="section-title">How this is calculated</h3>
          <p className="section-desc">
            The rule is Kinesis's published circulation definition, applied independently to every successful Horizon operation.
            Amounts are accumulated as integer stroops (1 {metal} = 10,000,000 stroops); no floating-point arithmetic is used.
          </p>
        </div>
      </div>

      <div className="columns is-variable is-6 method-columns">
        <div className="column is-7-desktop">
          <h4 className="method-subtitle">The accounting rule</h4>
          <ol className="rule-list">
            <li className="rule-item rule-mint">
              <span className="rule-number">1</span>
              <div>
                <strong>Minted</strong>
                <p>
                  Add every successful <code>create_account</code> or native-asset <code>payment</code> sent from{' '}
                  <em>Emission</em> to any account except <em>Root</em>.
                </p>
              </div>
            </li>
            <li className="rule-item rule-redeem">
              <span className="rule-number">2</span>
              <div>
                <strong>Redeemed</strong>
                <p>
                  Add every successful native-asset <code>payment</code> sent from <em>Hot Wallet</em> to <em>Emission</em> or{' '}
                  <em>Root</em>. <code>create_account</code> is not a redemption.
                </p>
              </div>
            </li>
            <li className="rule-item rule-result">
              <span className="rule-number">=</span>
              <div>
                <strong>Circulation</strong>
                <p>
                  Cumulative <em>Minted</em> minus cumulative <em>Redeemed</em>. A ledger lookup returns the last qualifying
                  event at or before the requested ledger.
                </p>
              </div>
            </li>
          </ol>
          <p className="rule-footnote">
            <strong>Excluded:</strong> any operation involving the Fee Pool, failed operations, non-native payments and every
            other operation type. The current rollup does not count account merges; the verifier surfaces a merge that the older
            SQL view would have classified as a diagnostic instead of silently deciding.
          </p>

          <div className="scope-note">
            <span className="scope-note-icon">
              <IconInfo size={18} />
            </span>
            <div>
              <strong>What this proves — and what it does not</strong>
              <p>
                It proves that the published circulation number equals cumulative native mints minus redemptions under
                Kinesis's own accounting rule. It does <em>not</em> prove that every non-core address is genuinely external,
                that no off-chain claims exist, or that vaulted gold and silver match on-chain supply. Those are assurance
                questions for the Bureau Veritas audit and the redemption process, not something a raw-operation replay can
                settle.
              </p>
            </div>
          </div>
        </div>

        <div className="column is-5-desktop">
          <div className="account-card">
            <div className="account-card-head">
              <div>
                <p className="section-eyebrow">{config.name} · {metal}</p>
                <h4 className="method-subtitle">Core accounts</h4>
              </div>
              <span className={`coin-badge ${metal === 'KAU' ? 'is-gold' : 'is-silver'}`} aria-hidden="true">
                {metal === 'KAU' ? 'Au' : 'Ag'}
              </span>
            </div>
            <p className="account-intro">
              These addresses are derived from the <code>{config.networkPassphrase}</code> network passphrase exactly as Horizon
              derives them. They are pinned in this project so an account change cannot slip in unnoticed.
            </p>
            <table className="table is-fullwidth is-narrow accounts-table">
              <caption className="sr-only">Known Kinesis {metal} accounting accounts</caption>
              <tbody>
                {ACCOUNT_ROWS.map((row) => {
                  const address = config.accounts[row.key];
                  const explorerLink = `https://explorer.kinesis.money/account/${address}`;
                  return (
                    <tr key={row.key}>
                      <th scope="row">
                        <span className="account-label">{row.label}</span>
                        <span className="account-role">{row.role}</span>
                      </th>
                      <td>
                        <div className="account-address-row">
                          <code className="account-address" title={address}>
                            {shortAddress(address)}
                          </code>
                          <button
                            type="button"
                            className="icon-button"
                            onClick={() => void copyAddress(row.key, address)}
                            aria-label={`Copy ${row.label} account address`}
                            title={copied === row.key ? 'Copied' : 'Copy full address'}
                          >
                            {copied === row.key ? <span className="copied-label">Copied</span> : <IconCopy size={15} />}
                          </button>
                          <a
                            className="icon-button"
                            href={explorerLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${row.label} account in Kinesis Explorer`}
                            title="Open in Kinesis Explorer"
                          >
                            <IconExternal size={15} />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="account-foot">
              Full addresses are copied by the copy button and available in the proof JSON and source configuration.
            </p>
          </div>
        </div>
      </div>

      <div className="source-grid">
        <div>
          <h5 className="source-heading">Official data</h5>
          <ul className="source-list">
            <li>
              <a href="https://kau-mainnet.kinesisgroup.io/" target="_blank" rel="noopener noreferrer">
                KAU Horizon node
              </a>
            </li>
            <li>
              <a href="https://kag-mainnet.kinesisgroup.io/" target="_blank" rel="noopener noreferrer">
                KAG Horizon node
              </a>
            </li>
            <li>
              <a href={LINKS.explorer} target="_blank" rel="noopener noreferrer">
                Kinesis Explorer
              </a>
            </li>
          </ul>
        </div>
        <div>
          <h5 className="source-heading">Accounting implementation</h5>
          <ul className="source-list">
            <li>
              <a href={LINKS.rollup} target="_blank" rel="noopener noreferrer">
                Horizon rollup processor
              </a>
            </li>
            <li>
              <a href={LINKS.ledgerRule} target="_blank" rel="noopener noreferrer">
                Horizon ledger lookup
              </a>
            </li>
          </ul>
        </div>
        <div>
          <h5 className="source-heading">Background</h5>
          <ul className="source-list">
            <li>
              <a href={LINKS.auditThread} target="_blank" rel="noopener noreferrer">
                October 2026 audit thread
              </a>
            </li>
            <li>
              <a href={LINKS.guide} target="_blank" rel="noopener noreferrer">
                Uchiki's validation guide
              </a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
