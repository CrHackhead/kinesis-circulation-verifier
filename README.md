# Kinesis Community Tools

Independent, read-only tools for checking Kinesis KAU/KAG supply, transfers, addresses, yield statements and audited backing. Not affiliated with or endorsed by Kinesis. No wallet connection, cookies or analytics.

![Circulation view](docs/screenshots/desktop-audit.png)

## Tools

| Tool | Page | What it does |
|---|---|---|
| **Circulation** | `/` | Verifies official KAU/KAG supply snapshots against an independent replay of every raw mint and redemption. |
| **Supply Signals** | `/signals.html` | Incrementally indexes qualifying mints and redemptions; exposes a paginated read API, event feed and signed webhooks. |
| **Payment Trace** | `/payment-trace.html` | Explains a public transaction or address: native metal movements, public memos and whether an operation counts as a supply event. |
| **Address Check** | `/address-check.html` | Checks a public address against the signed eight-account community registry (protocol accounts only). |
| **Yield Receipts** | `/statements.html` | Builds monthly KAU/KAG yield receipts, a daily holdings-value chart and a tax-year pack from your Kinesis statements. |
| **Backing** | `/backing.html` | Compares audited fine metal from Kinesis's published reports with independently replayed on-chain circulation at the cited ledgers. |
| **All tools** | `/tools.html` | Index of the tools above. |

## Quick start

Requires Node.js **≥ 22.13.0**.

```powershell
npm ci
npm run signal:seed   # optional fast local index; otherwise the first start backfills from Horizon
npm run demo          # build in demo mode and serve http://127.0.0.1:4173/
```

Open http://127.0.0.1:4173/ for **Circulation**, or http://127.0.0.1:4173/tools.html for the hub.

Just want statements?

```powershell
npm run yield:local -- --port 4188
```

This binds `127.0.0.1` only, disables the chain indexer and archive watchdog by default, and opens Yield Receipts. Enter read-only Kinesis API keys in the local page; they are never stored or logged. You can also use the synthetic demo data.

Backend-free static copy (Address Check + Backing + hub): `npm run build:static`, then `npm run static:preview` (default http://127.0.0.1:4174/).

Other useful commands:

```powershell
npm run typecheck
npm test
npm run build
npm run backing:verify
npm run signal:sync
npm run backing:watch
```

## What is verified

- **Circulation**: the audit and latest snapshots match official Horizon exactly at seven decimals. The recorded 23 December 2026 anchors are KAU `2,701,485.8154000` at ledger `46881340` and KAG `3,662,175.0396000` at ledger `47118620`. See [docs/VERIFICATION.md](docs/VERIFICATION.md).
- **Backing**: all eight stated token figures in the four transcribed audits agree at printed precision. October 2026 KAG is an informational last-digit truncation note, not a mismatch. `npm run backing:verify` exits `0`; see [docs/BACKING_VERIFY.md](docs/BACKING_VERIFY.md).
- **Test suite**: **135 tests in 18 files**, run offline against fixtures. CI additionally verifies the signed registry, seeds the local index, runs `backing:verify` and builds the static site. Browser checks cover the live, static and mobile layouts, including no page overflow at 390 px.

## Security and privacy

- Only public chain data and official Kinesis APIs are read. The only credential flow is Yield Receipts: read-only Kinesis keys are used per request to sign GETs, never written to disk or logs, and never returned in a report.
- The key-signing route is enabled by default only for loopback binds. A non-loopback bind disables it unless `SIGNAL_ENABLE_STATEMENTS=1`; `SIGNAL_DISABLE_STATEMENTS=1` always wins and is recommended for public or proxied deployments.
- Supply Signals is a single-process prototype. Put a rate-limited TLS reverse proxy in front of public deployments and keep `SIGNAL_ADMIN_TOKEN` and `.signal/` private; see [docs/SIGNAL_API.md](docs/SIGNAL_API.md).

## Known boundaries

- This is a community prototype, not a Kinesis deployment or endorsement. It is not investment, tax or legal advice.
- Yield Receipts understands the statement labels Kinesis returns. A month with a positive balance and no yield-labelled row is shown neutrally; that is not proof of a missed payout or of eligibility. KYC, blacklist and linked-wallet status cannot be checked from the statement.
- The static build is a dated snapshot generated from the local index, not a live re-verification. Re-run `npm run build:static` and redeploy to refresh it.
- Each tool has its own scope and caveats; read the linked document before relying on a result.

## Documentation

| Document | Contents |
|---|---|
| [VERIFICATION.md](docs/VERIFICATION.md) | Accounting rule, audit ledgers, evidence hashes, reproduction commands |
| [SIGNAL_API.md](docs/SIGNAL_API.md) | Supply Signals API, webhooks, operation and limits |
| [PAYMENT_TRACE.md](docs/PAYMENT_TRACE.md) | Transaction/address trace method, classification and rate limits |
| [ADDRESS_CHECK.md](docs/ADDRESS_CHECK.md) | Signed community registry, SDK and browser verification |
| [YIELD_RECEIPTS.md](docs/YIELD_RECEIPTS.md) | Kinesis signing, receipt method, tax-year pack and caveats |
| [BACKING_VERIFY.md](docs/BACKING_VERIFY.md) | Audit transcription, precision handling and archive watchdog |
| [STATIC_TRUST_BUILD.md](docs/STATIC_TRUST_BUILD.md) | Static build, permalinks and the Yield Receipts launcher |
| [PROPOSAL.md](docs/PROPOSAL.md) | Integration and handoff proposal |

Source layout: `src/` (React UI and shared domain logic), `server/` (HTTP API, indexing, signing and watchdogs), `scripts/` (CLI/build helpers), `tests/` (offline Vitest suite), `public/` (static assets), `docs/` (method and operations), `artifacts/` and `fixtures/` (generated/expected audit data).

## License

[MIT](LICENSE). Third-party dependencies remain under their own licenses (Bulma, React, and build/test tooling).
