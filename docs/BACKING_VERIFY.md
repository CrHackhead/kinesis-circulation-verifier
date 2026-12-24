# Backing — Verify: audited metal vs on-chain circulation

**Status:** working prototype over four published Kinesis audits, newest first: **October 2026**, April 2026, October 2025, April 2025. Independent and not affiliated with Kinesis. The metal figures are a transcription of official page images; token circulation is replayed from this project’s on-chain index. Not a new audit and not proof that every bar, vault or insurance policy is valid.

Open `/backing.html` (or `GET /api/v1/backing`). The page shows the latest audit’s coverage, coverage history, source quotes and page images, a live **archive watchdog**, and the limitations. Machine-readable watchdog state: `GET /api/v1/backing/watch`.

## The question it answers

For each published audit Kinesis states the audited fine metal in its letter / Bureau Veritas report (KAU in grams, KAG in troy ounces), the token circulation and ledger number at the inventory-report date, and Kinesis’s unit basis: **1 KAU = 1 g fine gold; 1 KAG = 1 ozt fine silver**.

Backing Verify checks:

1. **Replay vs statement** — does replayed on-chain circulation at the cited ledger agree with Kinesis’s stated token figure at the precision Kinesis printed it?
2. **Coverage** — `audited fine metal ÷ replayed tokens at that ledger`, shown as a percent and as fine metal above/below tokens.
3. **Against today** — latest audited fine metal ÷ the index’s current on-chain circulation. This compares point-in-time audited metal with today’s tokens; it is **not a new audit**.

## The October 2026 audit (newest on the archive, checked 24 Dec 2026)

The archive was re-checked for the v0.4 watchdog work (24 December 2026) and now lists **`audit-october-2026` as “Latest audit”**. Its report was transcribed from the official page images (SHA-256 below) and added to `src/backing/audits.ts`.

| Field | October 2026 report |
|---|---|
| Audit page | https://kinesis.money/audit-october-2026/ |
| Inventory date | 2026-10-26 |
| Attendance | 28 October – 3 November 2026 |
| Bureau Veritas Audit Reference Date | 2026-10-28 |
| Kinesis letter | 2026-12-07 (Thomas Coughlin, CEO) |
| Bureau Veritas letter | 2026-12-03 (Eleanor Green, Client Account Coordinator) |
| Bureau Veritas ref | UKWPM-26-006820 |
| Auditor | Bureau Veritas Commodities UK Ltd; the ABX letter names “Inspectare International, a Bureau Veritas company” |
| Inventory items | 5,209 gold · 30,291 silver · 35,500 total (p.4) |
| Sample | Over 5.0% of total weight weighed; no non-conformities reported concerning items weighed (pp.3, 5) |
| Reserve | 3 × 1 kg 9999 gold bars + 5 × ~1000 ozt 999 silver bars, “reflected in the total metal holdings” (p.1) — this report says **3** gold bars; earlier reports said 2 |

Kinesis states KAU `2,738,630.092` at ledger `46115280` and KAG `3,672,140.447` at ledger `46138190`, both marked Mon, 26 Oct 2026. Bureau Veritas reconciles fine gold `2,741,630.092 g` and fine silver `3,677,235.278 ozt` at the Audit Reference Date.

## Audits transcribed (all verified 24 Dec 2026)

| Audit | Inventory date | Metal | Ledger cited | Audited fine metal | Kinesis stated tokens | Replay at that ledger (7 dp) | Agrees? | Coverage (4 dp) | Fine metal above tokens |
|---|---|---|---:|---:|---:|---:|:---:|---:|---:|
| October 2026 | 2026-10-26 | KAU | 46,115,280 | 2,741,630.092 g | 2,738,630.092 | 2,738,630.0924 | yes | **100.1095%** | +2,999.9996 g |
| October 2026 | 2026-10-26 | KAG | 46,138,190 | 3,677,235.278 ozt | 3,672,140.447 | 3,672,140.4476 | yes* | **100.1387%** | +5,094.8304 ozt |
| April 2026 | 2026-04-20 | KAU | 43,137,668 | 2,567,133.466 g | 2,565,133.465 | 2,565,133.4648 | yes | 100.0780% | +2,000.0012 g |
| April 2026 | 2026-04-20 | KAG | 43,174,022 | 3,688,827.985 ozt | 3,683,448.057 | 3,683,448.0566 | yes | 100.1461% | +5,379.9284 ozt |
| October 2025 | 2025-10-17 | KAU | 40,147,667 | 2,393,328.835 g | 2,391,328.834 | 2,391,328.8342 | yes | 100.0836% | +2,000.0008 g |
| October 2025 | 2025-10-17 | KAG | 40,186,308 | 3,729,719.331 ozt | 3,724,726.860 | 3,724,726.8596 | yes | 100.1340% | +4,992.4714 ozt |
| April 2025 | 2025-04-16 | KAU | 37,189,876 | 1,510,101.495 g | 1,508,101.495 | 1,508,101.4952 | yes | 100.1326% | +1,999.9998 g |
| April 2025 | 2025-04-16 | KAG | 37,227,501 | 3,700,707.704 ozt | 3,695,715.133 | 3,695,715.1326 | yes | 100.1351% | +4,992.5714 ozt |

**All eight** stated token figures agree at the printed precision: seven match ordinary round-half-up; October 2026 KAG (marked `*`) is a last-digit downward rounding — a **truncation precision note**, not a mismatch. Coverage is audited fine metal ÷ the replayed tokens (not the printed figure). The small excess over 100% is consistent with Kinesis’s stated reserve bars being included in the audited totals.

### October 2026 KAG: last-digit precision note (informational, not a mismatch)

The Kinesis letter prints KAG **3,672,140.447** at ledger 46,138,190. Our on-chain index replays **3,672,140.4476000** there. Standard round-half-up at the letter’s three decimals would print `.448`; instead the printed figure is the replay **truncated** at three decimals. The exact difference is **−0.0006 KAG** (`stated − replay = -0.0006000`), or 0.00000002% of the stated KAG figure.

The API classifies each printed figure against the replay at the letter’s printed precision:

- `statedPrecision: "rounded"` — equals ordinary round-half-up (seven of eight here);
- `statedPrecision: "truncated"` — equals the replay cut off at that precision and sits one last-digit unit below round-half-up (October 2026 KAG). **`statedAgrees` is true:** this is an informational precision note, not a mismatch;
- `statedPrecision: "mismatch"` — anything beyond those two; only this would set `statedAgrees: false` and trigger a warning.

We also queried the official Horizon node directly on 24 Dec 2026: `GET https://kag-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46138190` returned `"circulation": "3672140.4476000"`. The replay is therefore consistent with official Horizon at seven decimals; the printed KAG figure is the replay rounded down at three decimals. (The KAU figure at ledger 46,115,280 is similarly consistent: Horizon returns `2738630.0924000`, which rounds to the printed `2,738,630.092`.)

**What the page shows now:** an informational blue precision note at the top (no warning), a neutral “truncated at 3 dp” label on the October 2026 KAG card and history row with the −0.0006 KAG delta, and an `info`-severity watchdog note (`stated-precision-2026-10-KAG`) with no active warnings. Embed badges use a neutral precision note instead of a warning flag. Coverage uses the replay; no printed figure was changed. `npm run backing:verify` therefore **passes with exit 0** on current data (8/8 evidence hashes match, 8/8 stated figures agree at printed precision, one informational precision note). It exits **2** only if a figure disagrees **beyond** last-digit rounding/truncation, and **1** for an evidence-hash/runtime failure. The previous version of this page listed April 2026 as latest and reported KAU 95.03% against today; both are superseded by this newly archived report.

### Against today (24 Dec 2026; index verified through these ledgers)

| Metal | Latest audited fine metal | Current on-chain circulation | Coverage today | Change in tokens since the audit ledger |
|---|---:|---:|---:|---:|
| KAU | 2,741,630.092 g | 2,701,485.8154 at ledger 46,881,340 | **101.4860%** | **−37,144.2770 KAU** (net redemptions) |
| KAG | 3,677,235.278 ozt | 3,662,175.0396 at ledger 47,118,620 | **100.4112%** | **−9,965.4080 KAG** (net redemptions) |

Net redemptions since the audit ledgers mean the same audited metal covers today’s smaller token count at 101.49% / 100.41%. This still reuses audit-date metal, not a fresh count of today’s vaults; coverage can move with either metal or token changes.

## Dates on each audit

| Audit | Inventory date | Attendance | Audit Reference Date (BV) | Kinesis letter | BV letter | BV ref |
|---|---|---|---|---:|---:|---|
| October 2026 | 2026-10-26 | 28 Oct – 3 Nov 2026 | 2026-10-28 | 2026-12-07 | 2026-12-03 | UKWPM-26-006820 |
| April 2026 | 2026-04-20 | 21–24 Apr 2026 | 2026-04-21 | 2026-06-03 | 2026-05-28 | UKWPM-26-00788 |
| October 2025 | 2025-10-17 | 21–23 Oct 2025 | 2025-10-21 | 2025-11-28 | 2025-11-25 | — |
| April 2025 | 2025-04-16 | 21–24 Apr 2025 | 2025-04-21 | 2025-06-06 | 2025-06-03 | — |

Kinesis compares token circulation at the inventory-report date and ledger; Bureau Veritas’s Audit Reference Date can be a few days later. Both are shown.

## Evidence

For each audit, page 1 (Kinesis letter / the company letter) and page 5 (Bureau Veritas description of activity) are vendored as local copies with SHA-256 pins in [`src/backing/audits.ts`](../src/backing/audits.ts):

- `public/audit/2026-10/page-1.jpg` (`5f723a91227fd79a3b78a156c6cd4d58baa12afa7b6b7d5aeba5c37241f0d645`), `page-5.jpg` (`6234ae4e4c70bec1376557ddbd842ec03c97ba92feb03e5b64f9870f0fe0630d`)
- `public/audit/2026-04/…` (page 1 `a41af8f6…`, page 5 `e0485961…`)
- `public/audit/2025-10/…` (page 1 `5b39b472…`, page 5 `0e9fdbd0…`)
- `public/audit/2025-04/…` (page 1 `d7f8dab1…`, page 5 `ffdcd17c…`)

Full hashes, official image URLs and quotes are in the source and API response. The official October 2026 page images are `https://kinesis.money/wp-content/uploads/2026/12/KM-Audit-Oct-2026_page-0001.jpg` and `…page-0005.jpg`. The report has five pages; pages 2–4 (ABX letter, Bureau Veritas scope, item inventory) are linked from the official audit page but not vendored here. Where the page-5 text differs between reports, the exact excerpt is carried on the document (`document.quote`).

`npm run backing:verify` checks that:

1. every vendored page exists and its SHA-256 matches the pin (8 files);
2. every replayed circulation at each cited ledger is reported and classified against the stated token figure at printed precision: ordinary round-half-up or last-digit truncation counts as agreement (truncation is printed as an informational precision note); only a difference beyond both is a mismatch;
3. the coverage table and any precision notes print; the process exits **0** on current data (8/8 evidence hashes, 8/8 figures agree at printed precision, one truncation note for October 2026 KAG), **2** for a genuine beyond-precision stated-token mismatch, and **1** for an evidence-hash/runtime failure.

## Archive watchdog

`server/backing-watch.ts` watches the official archive `https://kinesis.money/audits/` and writes state to `.signal/backing-watch.json` (JSON, outside the supply database). The archive check and the daily coverage observation are deliberately decoupled:

- **Why weekly by default** — audit inventory dates are roughly six-monthly (April and October) and the published letters lag them by about six weeks. The archive page measured **~128 KB compressed on 24 Dec 2026** and returned **no `ETag` or `Last-Modified`**, so conditional fetching cannot shrink it. A weekly archive check adds at most a week’s detection delay to a twice-yearly event, at roughly **7 MB/year** versus **~187 MB/year** for the original 6-hour default (4 × 128 KB/day). Users who want faster detection can lower `BACKING_WATCH_INTERVAL_MS` or force a check; the default stays polite.
- **What it watches** — dated `/audit-<month>-<year>/` links in page order, hashed into a SHA-256 fingerprint. It records a snapshot only on the first check (baseline) and whenever that fingerprint changes; snapshots hold observedAt, entries, added/removed links and fingerprint. No snapshot means no change.
- **How the two jobs run** — the server loop wakes every `BACKING_WATCH_TICK_MS` (default 6 h). On every tick it records/refreshes **today’s coverage observation from the local index** (current circulation, `againstToday` coverage %, token change since the audited ledger for KAU/KAG) — a local DB read with **no external request**. It fetches the archive only when `lastAttemptAt` is missing, when `now − lastAttemptAt ≥ BACKING_WATCH_INTERVAL_MS` (default 7 days), or when forced (`--force-archive`). A failed archive fetch still counts as an attempt, sets `lastError` / `consecutiveFailures`, and retains the last good archive and snapshots; the next routine check waits for the interval (or is forced). `state.checks` / `failures` count archive attempts only; `state.coverageUpdates` / `lastCoverageAt` count local coverage observations. `state.coverageHistory` keeps one point per UTC day (a same-day tick replaces that day’s point).
- **Alerts** — computed on every read from state + current backing response:
  - `archive-unreachable` — the last archive check failed;
  - `watch-not-run` — no state yet;
  - `archive-changed` — the latest changed snapshot added links;
  - `archive-untranscribed` — the archive lists a **newer** dated audit than the newest one transcribed here (older untranscribed reports are deliberately ignored);
  - `archive-missing-transcribed` — a transcribed audit is no longer linked;
  - `stated-precision-<audit>-<metal>` — informational (`severity: "info"`) last-digit truncation note; currently `stated-precision-2026-10-KAG` (letter 3672140.447 vs replay 3672140.4476000). It counts as agreement, does not make the watchdog show warnings, and coverage uses the replay;
  - `stated-disagreement-<audit>-<metal>` — warning for a stated figure that is neither round-half-up nor truncation at printed precision (no current instance);
  - `coverage-<metal>` — latest audited metal ÷ today’s tokens is below the coverage floor (default 100%);
  - `audit-stale` — days since the newest transcribed inventory date exceeds the stale threshold (default 200).
- **What it does not do** — it never reads, OCRs or guesses figures from a new report. A new archive link produces an alert and a snapshot only; verify the new report by hand, add it to `src/backing/audits.ts`, run `npm run backing:verify`, and update the docs.

Schedule and thresholds:

| Variable | Default | Meaning |
|---|---|---|
| `BACKING_WATCH_DISABLED=1` | off | Do not run the watchdog loop (local coverage observations and archive checks) in the server process |
| `BACKING_WATCH_INTERVAL_MS` | `604800000` (7 days) | Archive-list check interval, measured from the last archive attempt; minimum 60 s. Does **not** control the local coverage observation. |
| `BACKING_WATCH_TICK_MS` | `21600000` (6 h) | Loop wake/tick interval; minimum 60 s. Every tick records/refreshes today’s coverage point locally and checks whether the archive is due; only a due tick fetches the archive. |
| `BACKING_WATCH_STALE_DAYS` | 200 | Days after the newest transcribed **inventory date** before `audit-stale` |
| `BACKING_WATCH_COVERAGE_FLOOR` | 100 | Percent floor for `coverage-<metal>` alerts (uses today’s tokens) |

Commands/API:

```powershell
npm run backing:watch                     # scheduled tick: local daily coverage; archive fetched only if due (weekly default)
npm run backing:watch -- --force-archive  # check the archive now, bypassing the interval
npm run backing:watch -- --json           # full BackingWatchView plus lastRun flags (due/checked/changed/coverageRecorded/forced)
```

The CLI exits **1 only if an archive fetch was attempted on that pass and failed**. A tick that records coverage and skips a not-due archive check exits 0. While `BACKING_WATCH_DISABLED=1` the loop does not run, but `/api/v1/backing/watch` still serves the last state and the CLI remains available.

`GET /api/v1/backing/watch` (public, CORS-enabled, same-origin state file read; no admin token) returns `BackingWatchView { generatedAt, archiveUrl, thresholds: { staleAfterDays, coverageFloorPct, archiveIntervalMs, tickMs }, nextArchiveCheckAt, archiveDue, state, alerts[], latestTranscribed, archiveMatchesTranscribed, untranscribedArchiveEntries, unlistedTranscribedAudits, archiveUrlReachable }`. `state` additionally exposes `coverageUpdates`, `lastCoverageAt`, `lastCoverageError`, and one `coverageHistory` point per UTC day. `nextArchiveCheckAt` is `lastAttemptAt + archiveIntervalMs` (null before the first attempt); `archiveDue` is true when that time has passed. `state` is null before the first run. The server returns 503 `watch_unavailable` when no watchdog is configured. The watchdog is displayed on `/backing.html` when the live API is used; the static build omits it (with a visible note).

**State at verification (24 Dec 2026):** archive reachable; 14 dated audit links; newest listed October 2026; newest transcribed October 2026; one baseline snapshot; one coverage point (KAU 101.4860%, KAG 100.4112% against today); one **informational** precision note (`stated-precision-2026-10-KAG`) and **no warning alerts**. No stale or coverage-floor alert at defaults. Running the server in a later month will make the daily charts meaningful; the first point draws as a dot, not a fabricated trend.

## Permalinks and evidence links

`/backing.html` has section anchors `#latest`, `#watchdog`, `#history`, `#evidence`, `#limits` and a “Copy page link” button. Adding `?audit=2026-10#evidence` (or another transcribed id) opens that audit’s evidence `<details>` on load. Each evidence image links to its vendored copy, its official image, and carries the SHA-256 pin.

## Adding an audit

1. Download the official report pages; copy page 1 and the relevant Bureau Veritas summary page under `public/audit/<id>/`.
2. Add an entry to `src/backing/audits.ts` newest first with dates, auditor, report ref, holdings/sample/vault notes, reserve note, per-metal fine weight/unit, stated tokens + ledger, and verbatim quotes (page numbers, official URLs, SHA-256 pins). Optional `documents[].quote` carries a page-specific excerpt.
3. Run `npm run backing:verify`; it must show the evidence hashes matching and classify every stated figure (rounded, informational last-digit truncation, or genuine mismatch). Investigate any mismatch beyond last-digit precision (for example query the official `/coin_in_circulation/ledger/{n}` as above) and report it; truncation notes are shown as informational precision notes.
4. Update archive metadata, docs and screenshots. The watchdog only detects archive changes; it does not write this transcription.

## Limitations

- **Point-in-time metal.** Bureau Veritas reported weights at the inventory/audit dates; they are not a live vault balance. “Against today” reuses audit-date metal with current tokens and is not an audit.
- **Reserve bars included.** Kinesis says the audited totals include reserve bars (October 2026: 3 × 1 kg 9999 gold + 5 × ~1000 ozt 999 silver; earlier reports: 2 gold + 5 silver), explaining coverage slightly above 100% at the audit ledgers.
- **Not verified here:** that every vault, bar, insurance policy or redemption claim is valid; that non-core addresses are external; bar-level inventory completeness; pages not transcribed. Bureau Veritas weighed a sample of over 5.0% of total weight in October 2026; bar-level lists are not in the transcribed pages.
- **Transcription risk and printed precision.** Figures are typed from official page images; exact quotes, image links and SHA-256 values are shown. Printed token figures are only three-decimal summaries. October 2026 KAG is one last-digit truncation of the official Horizon/replay value (`.447` vs `.4476000`); it is shown as an informational precision note, not a mismatch or backing shortfall. A printed figure differing beyond ordinary rounding or last-digit truncation would still be flagged. If you need more precision than the letter prints, compare the replay with official Horizon at the cited ledger.
- **Archive only through October 2026** at the checked date; later audits are not included. The watchdog is an in-process scheduled loop (single process per state directory), not an external paging service; it only alerts in the API/UI/log. It checks the archive weekly by default and records coverage on each 6-hourly loop tick; use `-- --force-archive` after seeing an announcement elsewhere.
- **Unit basis** relies on Kinesis’s stated 1 KAU = 1 g fine gold / 1 KAG = 1 ozt fine silver; a change to that basis would invalidate direct 1:1 comparison.

## Tests

`tests/backing.test.ts` (8) covers precision classification (ordinary rounding, last-digit truncation as agreement, and genuine mismatch), exact coverage/headroom, eight evidence hash checks, committed October 2026 data (all eight agree; KAG is `truncated` with an informational note), synthetic index at every cited ledger and today, negative headroom, refusal when the index cannot reach a ledger, the public API and registry CORS/503 cases. `tests/backing-watch.test.ts` (9) covers archive parsing/fingerprint; baseline → unchanged → changed → failed fetch lifecycle; coverage points; a **weekly-default archive gate that records local coverage on non-due ticks without fetching**, the force-archive bypass, due-date reporting, and counters separated between archive checks and coverage updates; an `info` precision note (not a warning) for current data, a genuine mismatch remaining a warning without double-reporting, untranscribed archive entries, stale and coverage-floor thresholds; threshold env parsing (including the new tick variable); and `/api/v1/backing/watch` CORS/OPTIONS/405/503 with the new schedule fields. All unit tests use fake archives and synthetic indexes; no network.
