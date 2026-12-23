# Circulation Verifier

A small, read-only **“Circulation — Verify”** page and independent reproducer for Kinesis KAU and KAG. It is designed to sit neatly beside the current [Kinesis Explorer](https://explorer.kinesis.money/), using the same Bulma table/box language, white panels, navy `#0d1d2c` accents and dense data presentation.

It does **not** invent a new supply number. The Explorer already shows current minted, redeemed and circulating amounts. This package adds the parts that are not in the Explorer UI: historical snapshots, an event-level audit trail, exact seven-decimal figures, and a bottom-up match check against every raw operation.

> Independent project. Not affiliated with or endorsed by Kinesis. Kinesis branding and logos are not bundled; the header is a neutral community wordmark and can be replaced by the Explorer's own shell during integration.

![Circulation Verifier desktop audit view](docs/screenshots/desktop-audit.png)

## Verified result — 23 December 2026

The CLI walked all successful raw operations from the start of each chain up to the official latest-event anchor and applied the published Kinesis rule in integer stroops. Both audit snapshots and both latest snapshots matched official Horizon at seven decimals.

### October 2026 audit snapshots

| Metal | Audit ledger | Last qualifying event (UTC) | Minted | Redeemed | Circulation | Result |
|---|---:|---|---:|---:|---:|---|
| KAU | 46,115,280 | 2026-10-23 02:57:41 | 134,016,199.8726000 | 131,277,569.7802000 | **2,738,630.0924000** | Exact match |
| KAG | 46,138,190 | 2026-10-22 02:51:26 | 10,708,075.6627000 | 7,035,935.2151000 | **3,672,140.4476000** | Exact match |

### Latest qualifying snapshot at generation time

| Metal | Last qualifying ledger | Last qualifying event (UTC) | Minted | Redeemed | Circulation | Result |
|---|---:|---|---:|---:|---:|---|
| KAU | 46,881,340 | 2026-12-09 15:07:41 | 134,016,699.8726000 | 131,315,214.0572000 | **2,701,485.8154000** | Exact match |
| KAG | 47,118,620 | 2026-12-22 03:26:18 | 10,757,875.6627000 | 7,095,700.6231000 | **3,662,175.0396000** | Exact match |

Generation window: `2026-12-23T11:33:31Z` to `2026-12-23T12:01:59Z` (manifest timestamp). KAU required 1,846 Horizon pages (369,176 successful operations, 178,677 qualifying events); KAG required 255 pages (50,898 successful operations, 10,593 qualifying events). No diagnostics. The full audit — counts, event coverage, hashes, limits and reproduction command — is in [docs/VERIFICATION.md](docs/VERIFICATION.md).

The golden machine-readable figures are in [fixtures/audit-2026-10.json](fixtures/audit-2026-10.json). The small UI proof bundle is in [public/evidence](public/evidence); complete qualifying-event exports are compressed under [artifacts](artifacts).

## What the page shows

![Method and core accounts](docs/screenshots/desktop-method.png)

- **Overview** — KAU/KAG switcher, latest / October 2026 audit quick actions, any `uint32` ledger lookup, and a table showing Minted − Redeemed = Circulation. Four decimals by default like the Explorer; a toggle reveals all seven. The ledger is honestly labelled **“Last qualifying event”** and shows its UTC timestamp.
- **Independent status** — the page compares the official snapshot just read from Horizon with the bundled raw-operation reconstruction. It says `Independent check matches`, `Independent check differs` (showing both values at full precision), `Official snapshot only` when no proof exists for that ledger, or `Snapshot unavailable` on errors. It never invents a match.
- **Reconciliation events** — the latest 10 qualifying operations at or before the selected snapshot ledger, each with ledger, UTC time, mint/redeem tag, operation type and exact running Minted / Redeemed / Circulation after it. The proof JSON can be downloaded from this tab.
- **Snapshot history** — the full official daily history (1,831 KAU rows and counting), newest first. A row can be loaded as the overview snapshot. This is a front end over official `?from=…` history, so it is available for any ledger, not only those with a bundled independent proof.
- **How this is calculated** — the accounting rule, the four pinned accounts for the selected metal with copy / Explorer links, links to official Horizon and upstream Kinesis implementation code, and the limits of what the replay proves.
- **States** — skeleton while loading, retryable error message, explicit “no qualifying events yet” for pre-history ledgers, and public no-cookie/no-analytics behavior. Nothing renders as zero on failure.
- **Deep links** — state is kept in the query string, for example `/?metal=KAG&snapshot=audit&precision=full&tab=method` or `/?metal=KAU&snapshot=46110000`.

Screenshots: [desktop audit](docs/screenshots/desktop-audit.png), [desktop method](docs/screenshots/desktop-method.png), [desktop history](docs/screenshots/desktop-history.png), [KAG full precision](docs/screenshots/desktop-kag-full.png), [mobile audit](docs/screenshots/mobile-audit.png), [mobile method](docs/screenshots/mobile-method.png).

## The rule being verified

These are the current Kinesis Horizon definitions, not a new interpretation:

1. **Minted** — every successful `create_account` or native-asset `payment` from the **Emission** account to any account except **Root**.
2. **Redeemed** — every successful native-asset `payment` from the **Hot Wallet** to **Emission** or **Root**. A `create_account` from Hot Wallet is not a redemption.
3. **Circulation** — cumulative Minted − cumulative Redeemed.

Additional details enforced by the core:

- Any operation involving the **Fee Pool** is excluded; only successful operations are counted; non-native payments are excluded.
- Only `create_account` and native `payment` are considered. The current rollup does not count account merges. A merge that the older SQL view would classify is surfaced as a diagnostic rather than silently counted or dropped; this run had none.
- All arithmetic is `BigInt` integer stroops (1 KAU or KAG = `10,000,000` stroops). Decimals are rounded half-up only when displayed; JSON/CSV accounting strings are exact seven-decimal values.
- The four core accounts are pinned per metal. [tests/accounts.test.ts](tests/accounts.test.ts) re-derives them from the network passphrases using Node's built-in Ed25519 support and a small local StrKey encoder, so an upstream account change cannot pass unnoticed. The derivation was cross-checked against the official Stellar SDK before that dependency was removed to keep the audit surface clean.
- `/coin_in_circulation/ledger/{sequence}` returns the last qualifying mint or redemption **at or before** the requested ledger, with its actual timestamp. The page and proof labels follow that semantics. `/coin_in_circulation` daily records use a UTC day bucket in `date`; the UI labels that as a day, not an event timestamp.

What this **does not** prove: that non-core addresses are genuinely external, that no off-chain claims exist, or that vaulted metal matches on-chain supply. Those are Bureau Veritas / redemption-process questions. The page says so explicitly.

## Quick start

Requires Node.js 22 or newer. The build was verified on Node 24.18.1.

```powershell
npm ci
npm run demo
# http://127.0.0.1:4173
```

`npm run demo` builds the demo mode and starts a zero-dependency Node server that serves the static bundle and exposes a **read-only same-origin proxy** to the official Horizon `coin_in_circulation` routes. The proxy is needed only because the official nodes currently allow CORS for `https://explorer.kinesis.money` alone.

Other commands:

```powershell
npm run dev        # Vite dev server with the same read-only proxy
npm run build      # production build in direct mode, intended for the Explorer origin
npm run build:demo # production build using /api/horizon/{kau|kag}
npm run preview    # serve the existing dist/ through server/serve.mjs
npm run typecheck
npm test
```

`server/serve.mjs` reads `PORT` (default `4173`) and `HOST` (default `127.0.0.1`; use `0.0.0.0` in a container). A minimal [Dockerfile](Dockerfile) is included for a public demo host:

```sh
docker build -t kinesis-circulation-verifier .
docker run --rm -p 4173:4173 kinesis-circulation-verifier
```

## Reproduce from raw operations

```powershell
npm run verify -- --metal both --out artifacts --evidence-out public/evidence --events-out artifacts --preview-events 10
```

What it does:

1. Reads the current official `/coin_in_circulation` to anchor the latest event ledger. The official totals are **not** inputs to the reconstruction.
2. Walks `GET /operations?order=asc&include_failed=false&limit=200` with the official cursor until the anchor ledger. Pages are checked for ascending paging tokens and same-origin cursors.
3. Classifies each operation, accumulates mints/redemptions in integer stroops, and records the four core-account-derived categories.
4. Compares the reconstructed state at the October 2026 audit ledger and the latest anchor with `/coin_in_circulation/ledger/{sequence}` at seven decimals, timestamp and event ledger.
5. Emits reports, the compact UI proof bundle, and optionally the complete qualifying-event CSV.

Measured on this machine/network for the 23 December run: **KAG 37.3 s**, **KAU 1,702.8 s (about 28 min)** over 1,846 pages. This is slower than a small incremental job and is dominated by reading raw history from the official node; it is still a tiny, dependency-light scheduled task. For a more frequent refresh, cache the previous checkpoint or run against a synced self-hosted Horizon, and ask Kinesis for an events endpoint. The UI reads the compact evidence bundle and official snapshots, not the full raw scan.

Options:

| Option | Meaning |
|---|---|
| `--metal KAU\|KAG\|both` | Metals to scan (default `both`). |
| `--out <dir>` | Recompute report directory (default `artifacts`). |
| `--evidence-out <dir>` | Writes `manifest.json` plus one small `<metal>.json` proof per metal. |
| `--events-out <dir>` | Writes `events-kau.csv` / `events-kag.csv` with every qualifying event. |
| `--preview-events <n>` | Recent events embedded per proof snapshot (default 10, maximum 100). |
| `--extra-ledger <n>` | Also prove an arbitrary historical ledger; repeatable/comma-separated. |

Exit status is non-zero on a mismatch or an unresolved diagnostic. The complete events export is not embedded in the front end: the recent window is for the audit-trail view, while the CSV/gzip is the full record.

## Architecture and handoff

```text
src/domain/accounts.ts       pinned Kinesis accounts + audit ledgers
src/domain/money.ts          exact stroop/decimal/ledger formatting and validation
src/domain/derive.ts         built-in Ed25519 + StrKey G-address derivation (tests/CLI only)
src/domain/classify.ts       pure mint / redemption / ignored / diagnostic rules
src/domain/ledger.ts         running totals, event list, ledger snapshots
src/data/horizon.ts          official snapshot/history client, pagination, retries, validation
src/data/evidence.ts         proof schema + independent-vs-Horizon comparison
src/hooks/                   fetch state; stale data/errors never become zero
src/components/              SummaryPanel, EventsPanel, HistoryPanel, MethodPanel, Icons
src/App.tsx, src/styles.css  page composition and restrained Bulma 1.0.4 additions
scripts/recompute.ts         independent CLI / scheduled-job entry point
server/serve.mjs             static preview + allow-listed read-only Horizon proxy
tests/                       domain, parser, comparison, SSR state and golden audit tests
fixtures/audit-2026-10.json  golden audit inputs/expected values
public/evidence/             generated UI proof bundle (manifest + KAU + KAG)
artifacts/                   recompute reports and full qualifying-event exports
docs/                        verification record, integration proposal, screenshots
```

More detail for the team is in [docs/PROPOSAL.md](docs/PROPOSAL.md). The short version:

- **Preferred integration:** take the `src/domain` + `src/data` core and the page/components, add a top-level route inside the current Vite/React/Bulma Explorer, wrap it with the existing header/navigation, and build in **direct** mode. No new backend is needed for the snapshot, history, precision or method views. CORS already allows the Explorer origin.
- **Independent event trail:** the community build uses the CLI and compact proof bundle. A Kinesis-hosted version could expose the event rollup already ingested by Horizon, or schedule the same reproducer and publish its small proof JSON. Never compute circulation in JavaScript `Number`.
- **Community preview:** this repository runs as a static bundle plus tiny read-only Node proxy. No wallet, cookies, analytics, credentials or writes. The proxy allows only `GET/HEAD` on the two circulation paths and only forwards the `from` query parameter.

## Tests and checks

```powershell
npm run typecheck
npm test
npm run build
npm run build:demo
```

The suite currently has **62 tests in 8 files**, all passing; `npm audit` reports **0 vulnerabilities**:

- exact parsing/formatting and ledger validation;
- account derivation vs pinned addresses, StrKey CRC/base32 encoding, and invalid-input guards;
- every mint/redemption/ignored/diagnostic classification case, Fee Pool and failed-operation exclusions, merge diagnostics;
- running totals, binary-search ledger snapshots, before/after-event semantics and negative-circulation refusal;
- Horizon payload validation, empty-vs-zero handling, direct vs proxy URL construction, retry and pagination-origin checks;
- match and deliberately altered-proof mismatch comparisons;
- SSR-rendered matched, mismatch, arithmetic-error, official-only and between-events states;
- golden checks against the generated KAU/KAG evidence for both audit ledgers, exact event counts and matching latest proofs.

The run also passed a **28-check headless-Edge browser smoke** against the local demo (real official Horizon through the allow-listed proxy): initial latest, audit quick action, full precision + URL state, KAU/KAG switching, latest refresh, invalid and valid custom ledger input, between-events labelling, history, method/accounts, state preservation, mobile tab fit and mobile content containment — with zero console/runtime errors. The full qualifying CSVs were separately re-read: **178,677 KAU rows / 10,593 KAG rows**, zero running-total mismatches, final totals equal to the latest proofs. Details and hashes are in [docs/VERIFICATION.md](docs/VERIFICATION.md).

## Known boundaries / next steps

- This is a **prototype**, not a live Kinesis deployment. Nothing has been posted to the forum or sent to Kinesis; [docs/PROPOSAL.md](docs/PROPOSAL.md) contains draft text and the proposed integration.
- Full raw-history recomputation is an offline/scheduled job today. The page displays official arbitrary-ledger snapshots but only claims an independent match for a ledger covered by its proof bundle. Bundled proofs exist for the audit ledgers and the latest anchors above; running the CLI refreshes them.
- The embedded event window is deliberately recent-only. The complete CSV export is the place for every event. A production Kinesis page should provide a proper paginated event source rather than shipping a large static event file.
- The independent replay checks the published accounting identity. It is not a substitute for the Bureau Veritas audit or physical bullion verification.
- Browser favicon and wordmark are original neutral assets, not Kinesis logos. Kinesis can swap in its own existing header assets when integrating.

## License

[MIT](LICENSE). Third-party dependencies are used under their own licenses (Bulma, React, and build/test tooling). Account derivation uses only Node's built-in crypto plus a small local StrKey encoder; no external blockchain SDK or HTTP client is needed for it.
