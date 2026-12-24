import { ToolShell } from './ToolShell';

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
  return (
    <ToolShell
      primary="TRUST"
      secondary="TOOLS"
      kicker="Circulation Verifier · Kinesis mainnet"
      title="Trust tools for Kinesis holders"
      subtitle="Independent, read-only tools that make Kinesis accounting, addresses, yield and audit evidence easier to inspect. Each tool says plainly what it can and cannot prove."
    >
      <section className="tools-grid" aria-label="Available tools">
        {TOOLS.map((tool) => (
          <a key={tool.href} className="box tool-card tool-card-link" href={tool.href}>
            <span className="tool-card-kicker">{tool.kicker}</span>
            <h2 className="tool-card-title">{tool.title}</h2>
            <p className="tool-card-desc">{tool.description}</p>
            <span className="tool-card-open">
              {tool.action} <span aria-hidden="true">→</span>
            </span>
          </a>
        ))}
      </section>

      <section className="box trust-panel tools-about">
        <p className="panel-eyebrow">About these tools</p>
        <h2 className="panel-title">Independent prototypes, one accounting rule</h2>
        <p className="trust-lede">
          These pages are community prototypes, not affiliated with or endorsed by Kinesis. The verifier and Supply
          Signals share one definition of a qualifying KAU/KAG mint or redemption. Address Check is a signed community
          registry of the pinned protocol accounts. Yield Receipts runs locally and never stores API keys. Backing —
          Verify transcribes Kinesis’s published audit letters and Bureau Veritas pages and shows its evidence.
        </p>
        <p className="trust-note">
          Official sources: <a href="https://kinesis.money/audits/" target="_blank" rel="noreferrer">Kinesis audit archive</a>{' '}
          · <a href="https://kms.kinesis.money/settings/api-keys" target="_blank" rel="noreferrer">KMS API keys</a> ·{' '}
          <a href="/api/v1" target="_blank" rel="noreferrer">Supply Signals API discovery</a>
        </p>
      </section>
    </ToolShell>
  );
}
