import { ToolShell } from './ToolShell';

const STATIC_MODE = import.meta.env.VITE_STATIC_TRUST === 'true';

const TOOLS = [
  {
    href: '/',
    kicker: 'Verifier',
    title: 'Circulation Verifier',
    description:
      'Check the official supply snapshot, see the accounting behind it, and compare it with an independent replay of every raw mint and redemption.',
    action: 'Open Circulation Verifier',
  },
  {
    href: '/signals.html',
    kicker: 'Signals & API',
    title: 'Supply Signals',
    description:
      'Incremental KAU/KAG mint and redemption index with an open CORS-enabled read API, chronological event feed and signed webhooks.',
    action: 'Open Supply Signals',
  },
  {
    href: '/address-check.html',
    kicker: 'Payment safety',
    title: 'Address Check',
    description:
      'Paste a Kinesis public address to see whether it is one of the eight pinned protocol accounts. Signed community registry; secret seeds are refused locally.',
    action: 'Open Address Check',
  },
  {
    href: '/payment-trace.html',
    kicker: 'Payments & supply events',
    title: 'Payment Trace',
    description:
      'Paste a transaction hash or public KAU/KAG address to see native metal movements, a public memo and whether an operation counts as a supply mint or redemption. Public Horizon data only; no keys or wallet connection.',
    action: 'Open Payment Trace',
  },
  {
    href: '/statements.html',
    kicker: 'Yield & statements',
    title: 'Yield Receipts',
    description:
      'Monthly yield paid vs average daily balance, an eligibility self-check, daily holdings value and CSV exports. Local-first with read-only Kinesis keys or synthetic demo data.',
    action: 'Open Yield Receipts',
  },
  {
    href: '/backing.html',
    kicker: 'Reserves evidence',
    title: 'Backing — Verify',
    description:
      'Audited fine gold and silver weights from Kinesis’s published reports compared with independently replayed on-chain circulation at the cited inventory ledgers.',
    action: 'Open Backing — Verify',
  },
];

export default function ToolsApp() {
  const visibleTools = STATIC_MODE ? TOOLS.filter((tool) => tool.href === '/address-check.html' || tool.href === '/backing.html') : TOOLS;
  return (
    <ToolShell
      primary="TRUST"
      secondary="TOOLS"
      kicker={STATIC_MODE ? 'Static trust build · no backend' : 'Circulation Verifier · Kinesis mainnet'}
      title={STATIC_MODE ? 'Static trust tools' : 'Trust tools for Kinesis holders'}
      subtitle={
        STATIC_MODE
          ? 'A backend-free copy of Address Check and Backing — Verify. The signed address registry is verified, and lookups run, entirely in your browser; backing figures come from a dated generated snapshot. Serve these files from any static host you trust.'
          : 'Independent, read-only tools that make Kinesis accounting, addresses, yield and audit evidence easier to inspect. Each tool says plainly what it can and cannot prove.'
      }
    >
      <section className="tools-grid" aria-label="Available tools">
        {visibleTools.map((tool) => (
          <a key={tool.href} className="box tool-card tool-card-link" href={STATIC_MODE ? `.${tool.href}` : tool.href}>
            <span className="tool-card-kicker">{tool.kicker}</span>
            <h2 className="tool-card-title">{tool.title}</h2>
            <p className="tool-card-desc">{tool.description}</p>
            <span className="tool-card-open">
              {tool.action} <span aria-hidden="true">→</span>
            </span>
          </a>
        ))}
        {STATIC_MODE ? (
          <a className="box tool-card tool-card-link" href="./embed-demo.html">
            <span className="tool-card-kicker">Embed &amp; share</span>
            <h2 className="tool-card-title">Verification badges</h2>
            <p className="tool-card-desc">
              Show a small live badge of the latest backing snapshot or the signed address registry on your own page, with its timestamp and a link
              back to the evidence. Copy the snippet from the embed demo.
            </p>
            <span className="tool-card-open">
              Open embed demo <span aria-hidden="true">→</span>
            </span>
          </a>
        ) : null}
      </section>

      <section className="box trust-panel tools-about">
        <p className="panel-eyebrow">About these tools</p>
        <h2 className="panel-title">Independent prototypes, one accounting rule</h2>
        <p className="trust-lede">
          {STATIC_MODE
            ? 'This backend-free copy contains Address Check and Backing — Verify only. These pages are community prototypes, not affiliated with or endorsed by Kinesis. Address Check is a signed community registry of the pinned protocol accounts; its signature is verified in your browser. Backing — Verify transcribes Kinesis’s published audit letters and Bureau Veritas pages and compares them with a dated snapshot of this project’s on-chain replay. Payment Trace, Yield Receipts, Supply Signals and the full Circulation Verifier need the live server.'
            : 'These pages are community prototypes, not affiliated with or endorsed by Kinesis. The verifier and Supply Signals share one definition of a qualifying KAU/KAG mint or redemption. Address Check is a signed community registry of the pinned protocol accounts. Yield Receipts runs locally and never stores API keys. Backing — Verify transcribes Kinesis’s published audit letters and Bureau Veritas pages and shows its evidence.'}
        </p>
        <p className="trust-note">
          Official sources: <a href="https://kinesis.money/audits/" target="_blank" rel="noreferrer">Kinesis audit archive</a>
          {STATIC_MODE ? null : (
            <>
              {' '}· <a href="https://kms.kinesis.money/settings/api-keys" target="_blank" rel="noreferrer">KMS API keys</a> ·{' '}
              <a href="/api/v1" target="_blank" rel="noreferrer">Supply Signals API discovery</a>
            </>
          )}
        </p>
      </section>
    </ToolShell>
  );
}
