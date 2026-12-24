import type { ReactNode } from 'react';
import { AppShell } from '../components/AppShell';

/** Static trust build: only the tools hub, Address Check and Backing Verify exist; links are relative. */
const STATIC_MODE = import.meta.env.VITE_STATIC_TRUST === 'true';

interface ToolShellProps {
  kicker?: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

/**
 * Shared chrome for the small independent trust tools (Address Check,
 * Payment Trace, Yield Receipts, Backing Verify, tools index). Uses the same
 * quiet top bar and left navigation as the Circulation Verifier and Supply
 * Signals pages.
 */
export function ToolShell({ kicker, title, subtitle, children }: ToolShellProps) {
  return (
    <AppShell className="tool-shell" staticMode={STATIC_MODE} homeHref={STATIC_MODE ? './tools.html' : '/'}>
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
    </AppShell>
  );
}
