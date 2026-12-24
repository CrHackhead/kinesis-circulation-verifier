import type { ReactNode } from 'react';
import { BrandMark, IconShield } from '../components/Icons';

/** Static trust build: only the tools hub, Address Check and Backing Verify exist; links are relative. */
const STATIC_MODE = import.meta.env.VITE_STATIC_TRUST === 'true';

interface ToolShellProps {
  primary: string;
  secondary: string;
  kicker?: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

/**
 * Shared chrome for the small independent trust tools (Address Check, Yield
 * Receipts, Backing Verify, tools index). Same white/navy language as the
 * Circulation Verifier and Supply Signals pages.
 */
export function ToolShell({ primary, secondary, kicker, title, subtitle, children }: ToolShellProps) {
  return (
    <div className="site-shell tool-shell">
      <header className="site-header">
        <div className="container header-inner">
          <a className="brand-button tool-brand" href={STATIC_MODE ? './tools.html' : '/'} aria-label="Circulation Verifier home">
            <BrandMark size={34} />
            <span className="brand-wordmark">
              <span className="brand-primary">{primary}</span>
              <span className="brand-rule" aria-hidden="true" />
              <span className="brand-secondary">{secondary}</span>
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
            <a className="signals-link" href={STATIC_MODE ? './tools.html' : '/tools.html'}>
              <span className="signals-link-long">All tools</span>
              <span className="signals-link-short">Tools</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </header>

      <main className="container main-content tool-main">
        <section className="box page-head tool-head" aria-labelledby="tool-page-title">
          <p className="page-kicker">{kicker ?? 'Independent trust tools · Kinesis mainnet'}</p>
          <h1 id="tool-page-title" className="title page-title">
            {title}
          </h1>
          {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
        </section>
        {children}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p>
            <strong>{title}</strong> is part of Circulation Verifier, an independent, read-only project that is not
            affiliated with or endorsed by Kinesis. No wallet connection, cookies or analytics.
          </p>
          <p>
            {STATIC_MODE ? (
              <>
                <a href="./tools.html">Static trust tools</a> · <a href="./address-check.html">Address Check</a> ·{' '}
                <a href="./backing.html">Backing Verify</a> · <a href="./embed-demo.html">Embed badges</a>
              </>
            ) : (
              <>
                <a href="/">Circulation Verifier</a> · <a href="/signals.html">Supply Signals</a> ·{' '}
                <a href="/payment-trace.html">Payment Trace</a> · <a href="/address-check.html">Address Check</a> ·{' '}
                <a href="/statements.html">Yield Receipts</a> · <a href="/backing.html">Backing Verify</a> ·{' '}
                <a href="/tools.html">All tools</a>
              </>
            )}
          </p>
        </div>
      </footer>
    </div>
  );
}
