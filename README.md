# Circulation Verifier

A small, read-only **“Circulation — Verify”** page and independent reproducer for Kinesis KAU and KAG. It is designed to sit neatly beside the current [Kinesis Explorer](https://explorer.kinesis.money/), using the same Bulma table/box language, white panels, navy `#0d1d2c` accents and dense data presentation.

It does **not** invent a new supply number. The Explorer already shows current minted, redeemed and circulating amounts. This package adds the parts that are not in the Explorer UI: historical snapshots, an event-level audit trail, exact seven-decimal figures, and a bottom-up match check against every raw operation.

> Independent project. Not affiliated with or endorsed by Kinesis. Kinesis branding and logos are not bundled; the top-left home mark and left navigation are a neutral community shell and can be replaced by the Explorer's own shell during integration.

![Circulation Verifier desktop audit view](docs/screenshots/desktop-audit.png)

## Start here

- **Run locally:** `npm ci` → `npm run signal:seed` (optional fast bootstrap) → `npm run demo`, then open http://127.0.0.1:4173/tools.html. See [Quick start](#quick-start).
- **What is verified:** [docs/VERIFICATION.md](docs/VERIFICATION.md) and the per-tool documents under [docs/](docs/).
- **What changed:** [CHANGELOG.md](CHANGELOG.md) — current package version `0.4.1`.

## New in 0.4 — Payment Trace, tax-year receipts, backing watchdog, static trust build

![Payment Trace](docs/screenshots/payment-trace.png)

Four follow-on items from the “next high ROI” list are implemented (item 4, public alert channels, is deliberately not included):

- **Payment Trace** (`/payment-trace.html`, `GET /api/v1/payment-trace/tx/{hash}`, `GET /api/v1/payment-trace/address/{address}`) — paste a transaction hash or public KAU/KAG address to see native metal movements, the public memo (plain text, truncated at 300 chars), each network as found / not-found / error separately, and which operations are qualifying supply mints or redemptions. Ordinary transfers are shown as real movements but never labelled supply events. “View in Supply Signals” links carry `?metal=KAU&kind=mint` (or KAG/redemption), and the Signals page now preselects those filters. No keys, wallet or credentials — public Horizon GETs only. Per-IP rate limit 30/min, short response caching (60 s transaction, 30 s address), secret-shaped inputs refused locally, deep links `?tx=` / `?address=`. See [docs/PAYMENT_TRACE.md](docs/PAYMENT_TRACE.md).
- **Yield Receipts hardening + tax-year pack** — transient Kinesis failures (network, 429, 5xx) retry with fresh signed requests, up to three attempts (401/403 never retried). `npm run yield:local` builds if needed, binds localhost, disables the chain indexer and archive watchdog by default and opens Yield Receipts. New payouts-by-payout-date tax-year pack, quick full-year/YTD ranges, selected-year CSV and a print/PDF receipt that shows only the tax-year summary in print media. No official machine-readable monthly Kinesis yield-rate feed was found, so expected rates stay manual. **The live signed account flow is now confirmed; see the 0.4.1 follow-up below.** See [docs/YIELD_RECEIPTS.md](docs/YIELD_RECEIPTS.md).
- **Backing watchdog + new audit** — the official archive now lists the **October 2026** audit (inventory 26 Oct 2026; Bureau Veritas ref UKWPM-26-006820; lettered 7 Dec 2026), so it was transcribed, hashed and added. Audits appear roughly every six months and letters lag their inventory date by about six weeks, so the watchdog checks the official archive **weekly by default** (configurable) and records dated snapshots only when the dated-link fingerprint changes. Independently, each loop tick (default 6 h) records/refreshes today’s coverage observation from the local index with **no external request**; the archive is fetched only when due or with `-- --force-archive`. Alerts cover new/untranscribed links, staleness (>200 days from the inventory date, configurable), coverage below 100% against today’s tokens, and genuine printed-figure disagreements beyond last-digit precision. Audit-date coverage: KAU **100.11%**, KAG **100.14%**; against today’s index: KAU **101.49%**, KAG **100.41%** (net redemptions since the audit ledger). All **8 of 8** stated token figures agree at printed precision: seven by ordinary round-half-up, and **October 2026 KAG** as a last-digit truncation precision note — the letter prints 3,672,140.447 while our replay and official Horizon at ledger 46138190 read 3,672,140.4476000 (the replay truncated at 3 decimals; −0.0006 KAG, 0.00000002% of the figure). That is informational, not a mismatch or backing shortfall; no figure was adjusted and coverage uses the replay. Reserve bars in this report are 3 × 1 kg gold + 5 silver. Watchdog API and evidence: [docs/BACKING_VERIFY.md](docs/BACKING_VERIFY.md).
- **Static trust build, badges, permalinks** — `npm run build:static` emits `dist-static/` with backend-free Address Check (Ed25519 signature verified in the browser with WebCrypto; lookups run locally) and Backing Verify (a dated generated snapshot, labelled as such), plus a static hub. `npm run static:preview` serves it. `/embed.js` renders embeddable backing and signed-registry badges with UTC snapshot timestamps into shadow DOM; demo at `/embed-demo.html`. Address Check, Payment Trace and Backing Verify support shareable URL state (`?address=`, `?tx=`, `?audit=…#evidence`). See [docs/STATIC_AND_EMBEDS.md](docs/STATIC_AND_EMBEDS.md).
- **Screenshots**: [Payment Trace](docs/screenshots/payment-trace.png), [Yield Receipts demo](docs/screenshots/yield-receipts-demo.png), [Backing — Verify](docs/screenshots/backing-verify.png), [embed badges](docs/screenshots/embed-badges.png), [static Address Check](docs/screenshots/static-address-check.png), [tools index](docs/screenshots/tools-index.png).
- **Tests**: 135 tests in 18 files, all local — no network.

### 0.4.1 follow-up — live signing fix, calmer receipts, app-shell navigation

- **Live Kinesis signing fixed** — GET signatures cover the pathname only; the statement date-range/currency query string is sent on the URL but excluded from the HMAC message. Holdings and both statement GETs now run sequentially with strictly increasing `X-Nonce` values and send `Content-Type: application/json`. Confirmed live with a real read-only Kinesis account: the statement response populated the monthly receipts, daily value chart and eligibility self-check.
- **Calm zero-yield state** — when a metal's statement contains no yield-labelled rows, Yield Receipts shows one neutral info notice per metal (not a red “No payout found” label on every month), says “without a yield row”, and hides the optional rate/expected/difference columns. It does not infer a missed payout from a positive balance alone.
- **App shell navigation** — the top bar contains only the top-left home brand; Verification / Tools / Share links live in a grouped left sidebar with an active-page state. On screens below 980 px it becomes an accessible drawer (hamburger next to the brand, Escape/backdrop/link-click close, background scroll lock). Applies to the verifier, Supply Signals, tools hub, every trust tool and the static build. Network/read-only status is in the sidebar footer.

## Earlier in 0.3 — Trust tools: Address Check, Yield Receipts, Backing — Verify

The 0.3 release added **Address Check** (`/address-check.html`), **Yield Receipts** (`/statements.html`) and **Backing — Verify** (`/backing.html`), behind **All tools** (`/tools.html`). Address Check uses the Ed25519-signed community registry (`GET /api/v1/addresses`, `/api/v1/addresses/{address}`) with a zero-dependency Node client in `sdk/`; secrets are refused locally and an unknown address is explicitly not a safety verdict. Yield Receipts is local-first with read-only keys and synthetic demo data. Backing — Verify transcribes official audit letters and Bureau Veritas pages with SHA-256-pinned images. The original 0.3 write-up’s “latest audit = April 2026” and KAU 95.03% against-today figures are superseded by the October 2026 audit added in 0.4. See the dedicated docs linked above.

## New in 0.2 — Supply Signals

![Supply Signals desktop view](docs/screenshots/signals-desktop.png)

The same replay is now also an incremental index and a feed. **Supply Signals** (`/signals.html`) shows live supply, index/verification state and the newest qualifying events, and exposes them through an open read API and signed webhooks.

- **Incremental index** — resumable raw-operation cursor, SQLite transactions per page, verified against official Horizon at all seven decimals. The first pass backfills from genesis; later polls read only what is new and re-verify at the anchor.
- **Open read API** — `GET /api/v1/supply`, `GET /api/v1/events` (keyset pagination, filters, exact running totals) and `GET /api/v1/supply/daily` (UTC flows plus cumulative supply). CORS-enabled, keyless, `GET /api/v1` lists everything.
- **Signed webhooks** — admin bearer-token subscriptions with metal / kind / minimum-amount filters, HMAC-SHA256 signatures, exponential-backoff retries, dead-letter status, a delivery log and a one-call test ping.
- **Read-only UI** — supply cards with verification state, backfill progress, a filterable feed and “load older”, in the same Bulma/navy app shell. Linked from the left sidebar and All tools page.

Full contract, signature recipes and operational notes: [docs/SIGNAL_API.md](docs/SIGNAL_API.md).

## Verified result — 23 December 2026

The CLI walked all successful raw operations from the start of each chain up to the official latest-event anchor and applied the published Kinesis rule in integer stroops. Both audit snapshots and both latest snapshots matched official Horizon at seven decimals.

### October 2026 audit snapshots

| Metal | Audit ledger | Last qualifying event (UTC) | Minted | Redeemed | Circulation | Result |
|---|---:|---|---:|---:|---:|---|
| KAU | 46115280 | 2026-10-23 02:57:41 | 134,016,199.8726000 | 131,277,569.7802000 | **2,738,630.0924000** | Exact match |
| KAG | 46138190 | 2026-10-22 02:51:26 | 10,708,075.6627000 | 7,035,935.2151000 | **3,672,140.4476000** | Exact match |

### Latest qualifying snapshot at generation time

| Metal | Last qualifying ledger | Last qualifying event (UTC) | Minted | Redeemed | Circulation | Result |
|---|---:|---|---:|---:|---:|---|
| KAU | 46881340 | 2026-12-09 15:07:41 | 134,016,699.8726000 | 131,315,214.0572000 | **2,701,485.8154000** | Exact match |
| KAG | 47118620 | 2026-12-22 03:26:18 | 10,757,875.6627000 | 7,095,700.6231000 | **3,662,175.0396000** | Exact match |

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

Requires **Node.js 22.13 or newer** (Node 24.18.1 verified). The Signals index uses Node's built-in `node:sqlite`, so there is no database server to install.

```powershell
npm ci
npm run signal:seed     # optional fast bootstrap from the committed event exports (one-off, ~30s)
npm run demo            # builds the UI and starts the verifier + Signals API on http://127.0.0.1:4173
```

`npm run demo` builds demo mode and starts `server/signal-server.ts`, which serves the static bundle, the **read-only same-origin Horizon proxy** for the verifier, and the Supply Signals API / indexer / webhook worker on one port. The proxy is needed only because the official Horizon nodes currently allow CORS for `https://explorer.kinesis.money` alone. Pages:

- `/` — Circulation Verifier (existing)
- `/tools.html` — All tools index
- `/signals.html` — Supply Signals (supply cards, verification state, event feed, API notes)
- `/payment-trace.html` — Payment Trace (public transaction hash or KAU/KAG address → movements, memo, supply-rule classification)
- `/address-check.html` — Address Check (signed registry of the eight pinned protocol accounts)
- `/statements.html` — Yield Receipts (local-first read-only statements, tax-year pack and print receipt; use “View demo data” without keys)
- `/backing.html` — Backing — Verify (audited metal vs replayed circulation, evidence, watchdog, limitations)
- `/embed-demo.html` — embeddable backing + signed-registry badges (see `/embed.js`)
- `/api/v1` — discovery for the read API; `/healthz` — liveness and index state. Endpoints: `/api/v1/addresses`, `/api/v1/addresses/{address}`, `/api/v1/backing`, `/api/v1/backing/watch`, `/api/v1/payment-trace/tx/{hash}`, `/api/v1/payment-trace/address/{address}`, `POST /api/v1/statements/report`.

Just want statements? `npm run yield:local` is a one-command launcher: it builds the UI only if missing, binds `127.0.0.1`, disables the chain indexer and archive watchdog by default, and opens Yield Receipts (use `-- --no-open` or `-- --port 4188` to customise). For a backend-free static copy, run `npm run build:static` then `npm run static:preview` (default `http://127.0.0.1:4174/`). For just the archive watchdog, run `npm run backing:watch` (`-- --json` for the full view).

First start without seeding begins the from-genesis backfill (about 28 minutes for KAU in the 23 Dec run). `npm run signal:seed` imports the committed `artifacts/events-*.csv.gz` in about a minute; the first live poll then verifies it against official Horizon and catches up from the last stored token.

Other commands:

```powershell
npm run signal          # run the server against existing dist/ (no build)
npm run signal:seed     # import artifacts/events-*.csv.gz into .signal/signals.db (empty state only)
npm run signal:sync     # one-shot sync; non-zero exit if any metal ends degraded
npm run registry:verify # verify the signed address registry against the pinned public key
npm run registry:build  # re-sign the registry (uses .signal/registry-signing-key.pem)
npm run registry:lookup -- <address>   # CLI lookup against the signed registry
npm run backing:verify  # re-hash evidence + replay circulation; exit 0 when all stated figures agree at printed precision (precision notes are informational), 2 on a real mismatch
npm run backing:watch   # scheduled tick: local daily coverage + archive check only when due (weekly default); -- --force-archive checks now
npm run yield:local     # localhost-only Yield Receipts launcher (builds if needed, opens the page)
npm run build:static    # backend-free dist-static/ for Address Check + Backing Verify + embed demo (needs local index)
npm run static:preview  # tiny static server for dist-static/ on http://127.0.0.1:4174
npm run dev             # Vite dev server; proxies to an already-running server on :4173
npm run build           # production build (direct Horizon mode), seven HTML entries
npm run build:demo      # production build using same-origin proxies
npm run preview         # original minimal server (server/serve.mjs, verifier only)
npm run typecheck
npm test
```

`server/serve.mjs` is still the minimal verifier-only preview server (`PORT` default `4173`, `HOST` default `127.0.0.1`). The full server enables webhook administration only when `SIGNAL_ADMIN_TOKEN` is set; the signed address registry is loaded from `registry/` at startup and fails closed (503 on lookup) if it does not verify. Yield Receipts is enabled by default only on loopback binds. A non-loopback bind (`HOST=0.0.0.0`, etc.) disables the key-signing statements route unless `SIGNAL_ENABLE_STATEMENTS=1` is explicitly set; `SIGNAL_DISABLE_STATEMENTS=1` always wins and is still recommended for public or proxied deployments. The full server also runs the audit watchdog: it checks the official archive only when due — **weekly by default** (`BACKING_WATCH_INTERVAL_MS=604800000`; audits are roughly six-monthly, and the archive page measured at ~128 KB compressed offers no ETag/Last-Modified for cheaper conditional checks) — while every loop tick (`BACKING_WATCH_TICK_MS`, default 6 h) records today’s coverage observation from the **local index** with no external request. State is `.signal/backing-watch.json`; tune with those two variables plus `BACKING_WATCH_STALE_DAYS` (default 200), `BACKING_WATCH_COVERAGE_FLOOR` (default 100%), or disable the loop with `BACKING_WATCH_DISABLED=1`. `npm run backing:watch` follows the same due logic; add `-- --force-archive` for an immediate archive check. Payment Trace uses public Horizon only and adds a per-IP limit of 30 lookups/minute plus 60 s/30 s caches. See [docs/SIGNAL_API.md](docs/SIGNAL_API.md) for every environment variable.

Docker (multi-stage: builds the UI and a single-file server bundle, runs as non-root, stores SQLite in the `/data` volume):

```sh
docker build -t kinesis-signals .
docker run --rm -p 4173:4173 -e SIGNAL_ADMIN_TOKEN=change-me -v signals-data:/data kinesis-signals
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
src/components/              AppShell (home top bar + left navigation sidebar), SummaryPanel, EventsPanel, HistoryPanel, MethodPanel, Icons
src/App.tsx, src/styles.css  page composition and restrained Bulma 1.0.4 additions
scripts/recompute.ts         independent CLI / scheduled-job entry point
server/serve.mjs             minimal verifier-only preview + allow-listed read-only Horizon proxy
server/signal-server.ts      full server: UI, Horizon proxy, Signals API, indexer + delivery loops, registry + trust-tools routes
server/signal/               SQLite schema, incremental indexer, read queries, webhooks, HTTP API
src/signals/                 Supply Signals page, shared wire types, display helpers
server/registry.ts           Ed25519 verification of the signed address registry, lookup responses
src/registry/                registry schema, canonical JSON, pinned-account validation
server/backing.ts            audit-vs-replay report builder and evidence SHA-256 check
server/backing-watch.ts      archive parser, weekly-by-default archive gating, independent local coverage observations, snapshots, alerts/view
server/payment-trace.ts      public Horizon transaction/address explainer: classification, memo sanitiser, caches, rate limiter
server/statements/           signed read-only Kinesis client (bounded retries), BigInt report builder, tax pack, demo data, service
src/backing/                 curated audit transcription (four audits; metadata, quotes, page hashes, URLs) + types
src/payment-trace/           Payment Trace wire types and page UI
src/statements/              Yield Receipts wire types
src/address-check/, src/backing/, src/statements/   page UIs (built on src/tools/ToolShell and src/components/AppShell)
src/tools/                   shared ToolShell wrapper + tools CSS, /tools.html index
src/registry/browser.ts      WebCrypto Ed25519 registry verification + lookup for the static Address Check build
public/embed.js, embed-demo.html   embeddable backing / signed-registry badges (shadow DOM)
scripts/backing-watch.ts     watchdog CLI: local coverage + due-gated archive check, --force-archive (npm run backing:watch)
scripts/build-static.ts      builds dist-static/ with generated data snapshots + in-browser registry verification
scripts/serve-static.mjs     tiny preview server for dist-static/ (npm run static:preview)
scripts/launch-yield.ts      localhost-only one-command Yield Receipts launcher (npm run yield:local)
registry/                    public Ed25519 key and signed registry document (private key stays in .signal/)
sdk/kinesis-address-registry.mjs   zero-dependency registry verifier + lookup client
scripts/registry-tool.ts     keygen / build / verify / lookup for the address registry
scripts/backing-verify.ts    evidence-hash + replay CLI behind npm run backing:verify
public/audit/                vendored audit page images (page 1 and page 5 of four audits, including October 2026)
scripts/seed-signal.ts       fast local bootstrap from the committed event exports
scripts/sync-signal.ts       one-shot sync CLI for cron / manual verification
docs/SIGNAL_API.md           API + webhook contract, signature recipes, operations
docs/ADDRESS_CHECK.md, docs/YIELD_RECEIPTS.md, docs/BACKING_VERIFY.md, docs/PAYMENT_TRACE.md, docs/STATIC_AND_EMBEDS.md   scope, method, caveats
tests/                       domain, parser, comparison, SSR state, Signals API/index/dispatch, trust tools and golden audit tests
fixtures/audit-2026-10.json  golden audit inputs/expected values
public/evidence/             generated UI proof bundle (manifest + KAU + KAG)
artifacts/                   recompute reports and full qualifying-event exports
docs/                        verification record, integration proposal, screenshots
```

More detail for the team is in [docs/PROPOSAL.md](docs/PROPOSAL.md). The short version:

- **Preferred integration:** take the `src/domain` + `src/data` core and the page/components, add a top-level route inside the current Vite/React/Bulma Explorer, wrap it with the existing header/navigation, and build in **direct** mode. No new backend is needed for the snapshot, history, precision or method views. CORS already allows the Explorer origin.
- **Independent event trail:** the community build uses the CLI and compact proof bundle. A Kinesis-hosted version could expose the event rollup already ingested by Horizon, or schedule the same reproducer and publish its small proof JSON. Never compute circulation in JavaScript `Number`.
- **Community preview:** the verifier is a static bundle plus a tiny read-only Node proxy. Supply Signals adds a public read API and token-protected webhook subscriptions on the same server. No wallet, cookies, analytics, Kinesis credentials or writes to Kinesis; the Horizon proxy allows only `GET/HEAD` on the two circulation paths and only forwards the `from` query parameter.

## Tests and checks

```powershell
npm run typecheck
npm test
npm run build
npm run build:demo
```

The suite currently has **135 tests in 18 files**, all passing; `npm audit` reports **0 vulnerabilities**:

- exact parsing/formatting and ledger validation;
- account derivation vs pinned addresses, StrKey CRC/base32 encoding, and invalid-input guards;
- every mint/redemption/ignored/diagnostic classification case, Fee Pool and failed-operation exclusions, merge diagnostics;
- running totals, binary-search ledger snapshots, before/after-event semantics and negative-circulation refusal;
- Horizon payload validation, empty-vs-zero handling, direct vs proxy URL construction, retry and pagination-origin checks;
- match and deliberately altered-proof mismatch comparisons;
- SSR-rendered matched, mismatch, arithmetic-error, official-only and between-events states;
- golden checks against the generated KAU/KAG evidence for both audit ledgers, exact event counts and matching latest proofs;
- Supply Signals (fake Horizon, no network): multi-page KAU+KAG backfill, incremental resume from the stored operation cursor, interruption mid-backfill without double counting, mismatch → `degraded` → recovery without re-reading history, and a failed poll leaving the prior verification visible as stale;
- Supply Signals HTTP API against a live local server: discovery, CORS/preflight/HEAD, supply/health, chronological cross-metal ordering with opaque-cursor keyset paging in both directions plus filters, strict validation errors, UTC daily flows with carry-forward through gap days and bounded ranges, bearer-token admin protection, secret shown once, subscription/delete/delivery endpoints;
- database schema v2 creation and an in-place v1 → v2 migration that backfills chronological keys without losing events;
- Supply Signals webhooks against a real local receiver: HMAC signature verification, only-future-event delivery, filters, idempotent enqueue, retry backoff with stable delivery id/payload, success after retries, dead-letter status with last error/status, signed `webhook.test`, and private-destination rejection unless explicitly allowed;
- display helpers for UTC timestamps, signed/abbreviated amounts, counterparty labels and index progress;
- **Address Check**: StrKey shape/checksum classification, deterministic eight-entry payload, Ed25519 sign/verify and tamper/wrong-key/re-keyed-non-pinned-entry rejection, committed registry vs pinned public key, known/unknown/malformed/secret-shaped lookups (no echo, no request for `S…`), SDK verification, the WebCrypto browser verification path used by the static build, and live API CORS/400/503 cases;
- **Backing — Verify and watchdog**: precision-aware stated-vs-replay classification (ordinary rounding, last-digit truncation with an informational precision note — the October 2026 KAG case — or a genuine mismatch), exact coverage/headroom, eight evidence SHA-256 checks, synthetic index at every cited ledger and today, mismatch detection, refusal when the index cannot reach a ledger, public API; archive parser, baseline/unchanged/changed snapshot lifecycle, fetch-failure retention, coverage history, staleness/coverage-floor/untranscribed alerts, informational precision notes, threshold env parsing, **weekly-by-default archive gating with local coverage recorded on non-due ticks, force-archive bypass and due-date reporting**, and the CORS-enabled `/api/v1/backing/watch` route;
- **Yield Receipts**: HMAC signing vector and **path-only signature with the statement query string excluded**, monotonic unique nonces and sequential signed GETs, `Content-Type` on GET, OHLC parsing, wrapper/capitalized-field normalization, balance carry-forward and missing-opening refusal, monthly average/payout attribution/implied yield, the 11-month demo, tax-year pack grouping by payout date with complete/partial-year flags, transient retry behaviour (503 retried, 401 never retried), the live service path with injected fixtures (three signed GETs, no keys in URLs or report, 401 mapping), input validation, and the same-origin demo POST route with no CORS;
- **Payment Trace**: live-network fixtures for transaction and address lookups: native movement direction, qualifying mint/redemption classification, non-qualifying transfers not counted, failed/non-native operation handling, memo sanitisation and truncation, cursor paging, validation (bad hash, bad address, secret-shaped input never echoed/transmitted), both-networks-fail mapping, one-network partial results, caching, CORS/HEAD/OPTIONS, per-IP 429 rate limit with `Retry-After`, and discovery.

A live run against the real official Horizon nodes verified both seeded metals at seven decimals (KAU ledger 46881340 · 2,701,485.8154000; KAG ledger 47118620 · 3,662,175.0396000), and a live local webhook test delivery returned HTTP 200 with a matching HMAC-SHA256 signature. The Signals UI passed a real-browser CDP smoke at desktop and a true 390 px viewport (cards, filters, pagination, API panel, zero page overflow, zero console errors) with screenshots at both widths.

The run also passed a **28-check headless-Edge browser smoke** against the local demo (real official Horizon through the allow-listed proxy): initial latest, audit quick action, full precision + URL state, KAU/KAG switching, latest refresh, invalid and valid custom ledger input, between-events labelling, history, method/accounts, state preservation, mobile tab fit and mobile content containment — with zero console/runtime errors. The full qualifying CSVs were separately re-read: **178,677 KAU rows / 10,593 KAG rows**, zero running-total mismatches, final totals equal to the latest proofs. Details and hashes are in [docs/VERIFICATION.md](docs/VERIFICATION.md).

The v0.4 toolset passed a **70-check real-browser smoke** (headless Edge + CDP) across the live local server and the backend-free static build. It covered the six-card tools hub; Payment Trace against public Horizon (transaction and address results, memo, qualifying-event link, secret refusal); Supply Signals URL filters; Yield Receipts demo with tax-year pack, quick ranges and the print-media receipt; Backing — Verify's October 2026 audit, eight history rows (all agree at printed precision; October 2026 KAG is a truncated-last-digit precision note with its −0.0006 delta), the at-a-glance summary strip, precision note, watchdog view, two trend charts, snapshot history, evidence images and `?audit=2026-10#evidence`; embed badges (shadow DOM timestamps, negative redemption signs, WebCrypto-verified registry badge); and the static Address Check, Backing Verify and tools hub. Every live/static page had zero 390 px overflow and zero console errors.

Existing Circulation Verifier and Supply Signals smokes still pass. After the app-shell/navigation pass, the ROI smoke (70/70), Signals smoke (26/26) and a focused 10-point drawer/navigation check all passed. The unit/API suite (**135 tests in 18 files**) is offline against fixtures; the browser smokes read public network data.

## Known boundaries / next steps

- This is a **prototype**, not a live Kinesis deployment. Nothing has been posted to the forum or sent to Kinesis; [docs/PROPOSAL.md](docs/PROPOSAL.md) contains draft text and the proposed integration.
- Full raw-history recomputation is an offline/scheduled job today. The page displays official arbitrary-ledger snapshots but only claims an independent match for a ledger covered by its proof bundle. Bundled proofs exist for the audit ledgers and the latest anchors above; running the CLI refreshes them.
- The embedded event window is deliberately recent-only. The complete CSV export is the place for every event. Supply Signals' `GET /api/v1/events` now provides a paginated event source; the verifier's embedded window deliberately stays small.
- Supply Signals is a single-process prototype: run one server per state directory, put a rate-limited TLS reverse proxy in front of public deployments, and keep `SIGNAL_ADMIN_TOKEN` and `.signal/` private. Webhook delivery is at-least-once with no automatic dead-letter replay; pagination cursors are opaque and derived from chronological position. A from-genesis backfill takes about as long as the verifier's raw scan; the seed import is the fast path locally. See [docs/SIGNAL_API.md](docs/SIGNAL_API.md#6-operations-security-and-limits).
- The independent replay checks the published accounting identity. It is not a substitute for the Bureau Veritas audit or physical bullion verification.
- **Address Check** is a community-signed registry (key `registry-key-9eb07870557024e5`), not a Kinesis-endorsed list, and covers only the eight pinned protocol accounts. Other legitimate Kinesis/operational addresses are absent; “not in registry” is not a safety verdict, and a protocol-account hit is not a deposit address. Rotating the Ed25519 key invalidates consumers’ pinned key; see [docs/ADDRESS_CHECK.md](docs/ADDRESS_CHECK.md). The private signing key lives only in the gitignored `.signal/` folder and is not part of the delivery. The static build ships the public key together with the signed snapshot and verifies it in the browser with WebCrypto; pin the repository fingerprint out of band for a stronger anchor than the static host.
- **Yield Receipts live account flow has now been exercised with a real read-only Kinesis account** (holdings plus KAU/KAG balance statements). Signing, paths and parsing were fixed against the live API; a live statement can contain no yield-labelled payout rows even when balances are positive, and the report now shows one neutral “without a yield row” note instead of labelling every month as a missing payout. Compare results with the Kinesis app; yield labels/timing assumptions are stated in the report. The tool cannot verify KYC, blacklist or linked-wallet status, does not fetch expected rates (you may enter a published monthly rate per accrual month) and is not tax advice. The key-signing endpoint is same-origin only and should be disabled (`SIGNAL_DISABLE_STATEMENTS=1`) on public deployments; keys are never stored or logged. Transient Kinesis/network failures (429, 5xx, timeouts) retry up to three signed attempts; 401/403 never retry. The tax-year pack is grouped by payout date (UTC), with a complete-year flag only when the selected statement range covers the whole calendar year — it is a statement summary, not tax advice or cost-basis accounting. No official machine-readable monthly Kinesis yield-rate feed was found, so expected rates remain manual and are never guessed. The one-command `npm run yield:local` launcher binds localhost and disables the chain indexer/archive watchdog by default. See [docs/YIELD_RECEIPTS.md](docs/YIELD_RECEIPTS.md).
- **Backing — Verify** transcribes figures from official report page images (hashes pinned) and covers the archive through the **October 2026** audit, as checked on 2026-12-24. It compares point-in-time audited metal with on-chain tokens; “against today” is not a new audit. All eight stated token figures agree at printed precision. Seven match ordinary round-half-up; **October 2026 KAG** is shown as an informational precision note because Kinesis prints `3,672,140.447` while our replay and official Horizon at ledger 46138190 read `3,672,140.4476000` — the replay truncated at 3 decimals (difference −0.0006 KAG, 0.00000002% of the figure). The printed figure is unchanged and coverage uses the replay. A difference beyond last-digit truncation would still be flagged as a mismatch and fail `npm run backing:verify` (exit 2); current data passes with exit 0. The latest report states **3 × 1 kg** gold reserve bars + 5 silver bars. The watchdog detects archive changes and thresholds but never OCRs or transcribes new reports; a new archive link requires human verification. See [docs/BACKING_VERIFY.md](docs/BACKING_VERIFY.md).
- **Payment Trace** shows public on-chain data only. A native transfer is not necessarily a qualifying supply event, and neither is confirmation that Kinesis credited a customer account, processed a withdrawal or accepted a memo. Address results are the latest page(s) of public operations, not a balance or complete statement; transactions inspect at most 3 × 200 operations; memos are truncated at 300 characters and rendered as text. It is rate-limited per client address (in-memory, single process) behind a reverse proxy and should not be used as a substitute for Kinesis support. See [docs/PAYMENT_TRACE.md](docs/PAYMENT_TRACE.md).
- **Static trust build and badges** are only Address Check + Backing Verify + embed demo. Address Check's in-browser verification trusts the public key shipped in the same static snapshot unless you pin the fingerprint (from the repository) out of band. Backing Verify's static figures are a dated build-time snapshot, not a live re-replay; re-run `npm run build:static` and redeploy to refresh. Embed badges show snapshot timestamps; they are not live audits or payment approvals, and the registry badge's in-browser verification has the same host trust caveat. See [docs/STATIC_AND_EMBEDS.md](docs/STATIC_AND_EMBEDS.md).
- Browser favicon, top-left home mark and sidebar are original neutral assets, not Kinesis logos. Kinesis can swap in its own existing shell assets when integrating.

## License

[MIT](LICENSE). Third-party dependencies are used under their own licenses (Bulma, React, and build/test tooling). Account derivation uses only Node's built-in crypto plus a small local StrKey encoder; no external blockchain SDK or HTTP client is needed for it.
