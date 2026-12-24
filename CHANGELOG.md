# Changelog

Notable changes to this independent, read-only set of Kinesis tools. Dates are UTC. The project is not affiliated with or endorsed by Kinesis.

## 0.4.1 — 2026-12-24

Cleanup, polish and release hygiene after the v0.4 trust-tools work.

### Changed

- **App shell navigation** — the top bar now holds only the home brand on the left, with nothing on the right. Verification sections and tools moved into a grouped left sidebar with an active-page treatment; it applies to Circulation, Supply Signals, All tools hub, every trust tool and the static build. Below 980 px it becomes an accessible drawer (hamburger next to the brand, Escape/backdrop/link-click close, background scroll lock). Network/read-only status moved to the sidebar footer.
- **Sidebar labels** — Backing now sits under Verification and is labelled simply “Backing”; the redundant “All tools” sidebar entry was removed (the hub page remains linked from footers).
- **Brand and naming** — the top-left suite brand is now the generic **Kinesis Community Tools** with the tagline “Independent, read-only checks”; the circulation tool is called simply **Circulation** throughout the UI, page title, hub and docs.
- **Removed embeddable badges** — the Share sidebar section, embed script, demo page, static embed card, screenshot and related build/docs are removed. The static build keeps Address Check + Backing + the hub and permalinks.
- **Yield Receipts zero-payout clarity** — per-month red “No payout found” labels are gone. Months without a yield-labelled row are neutral rows with one calm info notice per metal explaining what the absence can mean; the rate/expected/difference columns are hidden when a metal has no yield rows, and summary wording says “without a yield row” instead of asserting a missed payout.
- **October 2026 KAG rounding note** — the letter's `3,672,140.447` is the official Horizon/replay value `3,672,140.4476000` truncated at three decimals. It is now `statedPrecision: "truncated"` with `statedAgrees: true`: an informational precision note, not a mismatch. All eight stated token figures agree at printed precision; `npm run backing:verify` exits 0. A difference beyond ordinary rounding or last-digit truncation still warns and exits 2.
- **Plain ledger IDs** — ledger numbers are reported as ungrouped identifiers (`46115280`, not `46,115,280`) across the UI, logs, docs and screenshots. Counts (pages, operations, events) keep thousands separators.
- **Backing page clarity** — an at-a-glance summary strip now leads with printed-figure agreement, audit-ledger coverage, against-today coverage and watchdog state. Static snapshots show their age and warn when older than a week.
- **Accessibility polish** — visible `:focus-visible` outlines on trust-tool links, buttons, inputs and summaries; anchor scroll offsets; reduced-motion handling in the trust-tool stylesheet.
- **Fail-safe statements route** — Yield Receipts' key-signing endpoint is enabled by default only on loopback binds. A non-loopback bind disables it unless `SIGNAL_ENABLE_STATEMENTS=1` is set; `SIGNAL_DISABLE_STATEMENTS=1` always wins.

### Fixed

- **Yield Receipts live requests** — Kinesis GET signatures cover the pathname only; the statement date-range/currency query string is sent on the URL but no longer included in the signed message (the cause of HTTP 403 on the statement calls). The three account GETs also now run sequentially with strictly increasing `X-Nonce` values and send `Content-Type: application/json`, matching the official examples. **Confirmed working live with a real read-only Kinesis account after the fix** (holdings + KAU/KAG statements).
- The server exits immediately on startup errors such as `EADDRINUSE`, and starts indexer/webhook/watchdog loops only after it is listening. Shutdown aborts loops, closes connections and closes the database.
- The reported service version now matches `package.json` (`0.4.1`) instead of staying pinned at `0.1.0`; a test keeps them aligned.

### Tooling and docs

- CI now also verifies the signed registry, seeds the local index from committed exports, runs `backing:verify`, and builds the static trust site.
- Added this changelog; shortened README to a concise entry point; refreshed docs and screenshots; removed merged task worktrees and local branches after verification.
- Test suite: 135 tests in 18 files.

## 0.4.0 — 2026-12-24

- **Payment Trace** (`/payment-trace.html`, `/api/v1/payment-trace/...`) — public Horizon transaction/address explainer with qualifying supply-event classification, memo sanitisation, caches and rate limiting.
- **Yield Receipts hardening + tax-year pack** — bounded retries with fresh signatures, payout-date tax pack, quick ranges, selected-year CSV, print/PDF receipt and `npm run yield:local`.
- **Backing + archive watchdog** — October 2026 audit transcribed and hash-pinned; archive check weekly by default (configurable), daily coverage observations from the local index, dated snapshots and alerts.
- **Static trust build and permalinks** — `dist-static/` with in-browser Ed25519 registry verification, a dated backing snapshot and shareable state for Address Check, Payment Trace and Backing.
- **Backing ledger coverage** — four published audits (October 2026, April 2026, October 2025, April 2025) and current official Horizon anchors replay-verified.

## 0.3.0

- Added Address Check (`/address-check.html`) with a pinned, Ed25519-signed community registry and Node SDK.
- Added local-first Yield Receipts (`/statements.html`) with monthly receipts, implied yield and holdings value history.
- Added Backing (`/backing.html`) comparing audited fine metal with independently replayed circulation at cited audit ledgers.

## 0.2.0

- Added Supply Signals (`/signals.html`): incremental SQLite index of qualifying KAU/KAG events, resumable cursor, verification anchors, public read API (/api/v1/supply, /events, /supply/daily) and signed webhooks.
