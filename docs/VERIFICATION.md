# Verification record — 23 December 2026

This record captures exactly what was checked for the first complete recomputation. It is an accounting-rule check, not a physical bullion audit.

## 1. Scope and method

The reproducer read **raw Horizon operations**, not Kinesis's stored circulation totals. It applied the current Kinesis rollup rules in integer stroops:

- Mint: successful `create_account` or native `payment`, Emission → destination ≠ Root, with Fee Pool excluded.
- Redemption: successful native `payment`, Hot Wallet → Emission or Root, with Fee Pool excluded.
- Other operation types and non-native payments are ignored. Account merges are not counted by the current rollup; any merge that the legacy SQL view would classify is reported as a diagnostic.
- All arithmetic used `BigInt` stroops (7 decimals). No floating-point accounting.

The scanner anchors to the official latest event ledger at startup. It stops at that anchor ledger, checks strictly ascending paging tokens and same-origin `next` links, and never uses an official circulation total as an input. After reconstruction it compares with the official `/coin_in_circulation/ledger/{sequence}` endpoint at seven decimals, timestamp and event ledger.

Command used:

```powershell
npm run verify -- --metal both --out artifacts --evidence-out public/evidence --events-out artifacts --preview-events 10
```

Exit code: **0**. Result line: `every reconstructed snapshot matches Horizon; no diagnostics.`

Generation window: `2026-12-23T11:33:31Z` to `2026-12-23T12:01:59Z`. Both metals ran concurrently against their own official nodes. KAG completed in 37.3 s; KAU required 1,702.8 s (about 28 min) over 1,846 pages in this network environment.

Official Horizon at generation: `v2.16.1-kinesis.5`; Stellar Core `v18.5.0-kinesis.2`.

## 2. Audit snapshots — exact match

### KAU — ledger 46,115,280

| Field | Official Horizon | Independent reconstruction |
|---|---:|---:|
| Last qualifying event | 46,115,280 | 46,115,280 |
| Timestamp (UTC) | 2026-10-23T02:57:41Z | 2026-10-23T02:57:41Z |
| Minted | 134,016,199.8726000 KAU | 134,016,199.8726000 KAU |
| Redeemed | 131,277,569.7802000 KAU | 131,277,569.7802000 KAU |
| Circulation | 2,738,630.0924000 KAU | 2,738,630.0924000 KAU |
| Match | — | **Exact, all fields** |

Endpoint checked: [`https://kau-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46115280`](https://kau-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46115280)

Reconstructed event counts at this ledger: **163,802** mint events (**159,345** `create_account`, **4,457** `payment`) and **14,866** redemption payments = **178,668** qualifying events.

### KAG — ledger 46,138,190

| Field | Official Horizon | Independent reconstruction |
|---|---:|---:|
| Last qualifying event | 46,138,190 | 46,138,190 |
| Timestamp (UTC) | 2026-10-22T02:51:26Z | 2026-10-22T02:51:26Z |
| Minted | 10,708,075.6627000 KAG | 10,708,075.6627000 KAG |
| Redeemed | 7,035,935.2151000 KAG | 7,035,935.2151000 KAG |
| Circulation | 3,672,140.4476000 KAG | 3,672,140.4476000 KAG |
| Match | — | **Exact, all fields** |

Endpoint checked: [`https://kag-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46138190`](https://kag-mainnet.kinesisgroup.io/coin_in_circulation/ledger/46138190)

Reconstructed event counts at this ledger: **9,747** mint events (**8,286** `create_account`, **1,461** `payment`) and **837** redemption payments = **10,584** qualifying events.

The later timestamp in the forum header screenshots and the “2025-10-22” text in the audit thread do not change the official ledger answer: for ledger 46,138,190 Horizon returns `last_ledger_timestamp = 2026-10-22T02:51:26Z`.

## 3. Latest verified snapshots at generation time

“Latest” means the last qualifying mint/redemption event at the time of generation, not the current wall-clock day and not necessarily the chain tip. KAU, for example, had no new qualifying event after 9 December although Horizon had indexed far beyond that ledger (history tip 47,105,651 at the later UI check on 23 December).

| Metal | Anchor event ledger | Timestamp (UTC) | Minted | Redeemed | Circulation | Horizon match |
|---|---:|---|---:|---:|---:|---|
| KAU | 46,881,340 | 2026-12-09T15:07:41Z | 134,016,699.8726000 | 131,315,214.0572000 | **2,701,485.8154000** | Exact |
| KAG | 47,118,620 | 2026-12-22T03:26:18Z | 10,757,875.6627000 | 7,095,700.6231000 | **3,662,175.0396000** | Exact |

At KAU's latest anchor: **163,803** mints (159,346 `create_account` + 4,457 `payment`) and **14,874** redemptions = **178,677** qualifying events.

At KAG's latest anchor: **9,749** mints (8,288 `create_account` + 1,461 `payment`) and **844** redemptions = **10,593** qualifying events.

## 4. Scan and raw-event totals

| Metric | KAU | KAG |
|---|---:|---:|
| Horizon operation pages | 1,846 | 255 |
| Records processed at or before anchor | 369,176 | 50,898 |
| Successful operations processed | 369,176 | 50,898 |
| Qualifying mint + redemption events | 178,677 | 10,593 |
| Qualifying events at the audit ledger | 178,668 | 10,584 |
| Diagnostics (e.g. legacy-style merge candidate) | 0 | 0 |
| Elapsed | 1,702.8 s | 37.3 s |

The API was queried with `include_failed=false`; the scanner also checks `transaction_successful` before classification. Only records at or before the anchor are included in the counts above. The trailing records returned on the final page beyond the anchor are not included.

KAU operation-type counts across the processed records: `create_account` 174,132, `payment` 21,833, `account_merge` 172,976, `set_options` 162, `inflation` 73. The 172,976 merges did not satisfy the legacy candidate filter (Emission → non-Root or Hot Wallet → Emission/Root after Fee Pool exclusion), so they are ordinary ignored operations and produced no diagnostic. This is the main place where the older SQL view and current rollup differ textually; no current KAU/KAG accounting amount depends on that difference.

## 5. Full event exports

After the run, each qualifying-event CSV was re-read from disk and checked row by row:

- header has 15 columns;
- every row's `minted_after`, `redeemed_after` and `circulation_after` equals the running sum of `amount_stroops`;
- last row equals the latest proof totals and ledger;
- row count equals `eventWindow.totalEventsAtLedger`.

| Metal | CSV rows | Running-total mismatches | Final circulation in CSV | Last ledger |
|---|---:|---:|---:|---:|
| KAU | 178,677 | 0 | 2,701,485.8154000 | 46,881,340 |
| KAG | 10,593 | 0 | 3,662,175.0396000 | 47,118,620 |

The checked-in `artifacts/events-*.csv.gz` are gzip copies of the raw exports. Raw CSV SHA-256 values are included below for audit of the compression.

## 6. SHA-256 checksums

Evidence bundle and reports (files as shipped in this workspace after the run):

| File | SHA-256 |
|---|---|
| `public/evidence/manifest.json` | `d1f35eb5e4c61faa8dc0337e61e102c2abfdd6853173d6b9c96c3913dffce239` |
| `public/evidence/kau.json` | `6ce0b34688c08a9b2d3013ea9141a3b326a9296196d55268fa50a3174d076f3d` |
| `public/evidence/kag.json` | `c4aa02650b2d230518a688f48622c9feafb46bb141604968f14e8f65c266ecad` |
| `fixtures/audit-2026-10.json` | `20abd07c1e92ac00ec5a441129458a77ab93b03500c6abc30f2e242662ebf2c9` |
| `artifacts/recompute-kau.json` | `8d71f11bbd29d1bdf554a5115dbee3cc0d812057691725339eff860264d6d1c0` |
| `artifacts/recompute-kag.json` | `47694fe821c3cc83e5817429a6001f9f00541cc2345152fef1e94d3039e450a3` |
| `artifacts/events-kau.csv.gz` | `5315618e72fa6786fcf1b3f043fcac57ce6331c0cf49e516d3dbb8bc60b9ec3e` |
| `artifacts/events-kag.csv.gz` | `8e951d77afeb5fb7af60d4c973a7546e3588598ca5d071721b7348eb5940bf82` |

Raw CSV (before gzip; not needed for normal use):

| File | SHA-256 |
|---|---|
| `artifacts/events-kau.csv` | `8e40d79a8ad2fa6881148ee75114de61caec1f9c3bd77ad247acf2818b13a60e` |
| `artifacts/events-kag.csv` | `88102ef31c131968d1ca9c31d846a205f456a0527db8e2cf81c2c1c956f29baf` |

## 7. Automated checks run

- `npm run typecheck` — clean.
- `npm test` — **62 passing tests in 8 files**:
  - `money.test.ts` (8)
  - `accounts.test.ts` (3)
  - `classify.test.ts` (12)
  - `ledger.test.ts` (8)
  - `horizon.test.ts` (10)
  - `evidence.test.ts` (7)
  - `ui-state.test.tsx` (6)
  - `audit-evidence.test.ts` (8)
- `npm run build` and `npm run build:demo` — both succeed.
- `npm audit` — **0 vulnerabilities** after replacing the full Stellar SDK with the local, Node-built-in account derivation in `src/domain/derive.ts`; the lockfile no longer contains `axios`.
- Browser smoke against the built community demo and real Horizon (headless Edge via CDP, desktop 1440 and mobile 390): **28/28 checks passed**, no console/runtime errors. Covered: initial latest, audit quick action, full precision and URL state, KAU/KAG switching, KAG latest, validation of a bad ledger, custom between-events lookup semantics, official-only fallback for a ledger without a bundled proof, 1,831-row history load, method/accounts rendering, restored events state, mobile tab fit, and mobile panel containment with no document horizontal overflow.
- Proxy allow-list checked: `/api/horizon/kag/coin_in_circulation/ledger/46138190` returned 200; `/api/horizon/kau/operations` was refused (404) and unknown API routes return JSON 404 rather than the SPA shell.

Reproduce the static checks:

```powershell
npm ci
npm run typecheck
npm test
npm run build
npm run build:demo
```

## 8. Limits and notes for future maintainers

- The proof bundle is a **point-in-time artifact**. If Kinesis advances the latest qualifying event after generation, the live page reads the new official snapshot but shows `Official snapshot only` for it until the CLI regenerates evidence. Bundled anchors whose ledger still matches continue to verify. There is no pretence of a match by proximity.
- The UI's reconciliation-events table embeds only the last 10 events per proof snapshot (configurable up to 100 at CLI generation). The full event-by-event list is the CSV/gzip export. Live arbitrary event pagination would require a server/API change in Kinesis or a larger static index.
- The official `/coin_in_circulation` endpoint without `from` returns the last seven **records**, not necessarily seven days. The CLI explicitly uses `?from=2019-01-01T00:00:00Z` for full history. Daily `date` fields are date buckets (midnight), while `ledger` identifies the last qualifying event for that bucket. Do not display the bucket midnight as the event timestamp; use `/ledger/{sequence}`.
- Some official endpoints return blank strings with `last_ledger: 0` for ledgers before the first qualifying event. The parser only accepts that as “no snapshot” when all snapshot fields are blank; partial data is treated as malformed rather than zero.
- The older Kinesis SQL view included `account_merge`; the current Go rollup processor does not. Our core uses current rollup rules and emits diagnostics for merges that the old rule would have classified, so a future change is visible for review. No such diagnostic existed in this run.
- The community demo's proxy is intentionally narrow: `GET`/`HEAD` on `/coin_in_circulation` and `/coin_in_circulation/ledger/<digits>` for the two official hosts, only forwarding the `from` parameter. It does not expose arbitrary Horizon routes. A Kinesis-hosted page on the Explorer origin does not need this proxy.
- Nothing has been posted publicly or sent to Kinesis. `docs/PROPOSAL.md` is draft handoff text with placeholder links.
