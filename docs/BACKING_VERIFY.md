# Backing — Verify: audited metal vs on-chain circulation

**Status:** working prototype over three published Kinesis audits. Independent and not affiliated with Kinesis. The numbers are a transcription of official page images and a replay from this project's on-chain index — not a new audit and not proof that every bar, vault or insurance policy is valid.

Open `/backing.html` (or `GET /api/v1/backing`) on a running server whose index covers the audit ledgers. The page shows the latest audit's coverage, the full coverage history, source quotes, the vendored page images, and the limitations.

## The question it answers

For each published audit Kinesis states:

- the **audited fine metal** in its Kinesis letter / Bureau Veritas report (KAU in grams, KAG in troy ounces);
- the **KAU / KAG token circulation** and the **ledger number** it was measured at (the inventory-report date);
- its unit basis: **1 KAU = 1 g fine gold; 1 KAG = 1 ozt fine silver** (see [kinesis.money/audits](https://kinesis.money/audits/)).

Our Supply Signals index independently replays the token circulation at that ledger from on-chain mint/redemption events. Backing Verify checks:

1. **Replay vs statement** — does our replayed circulation agree with Kinesis's stated token figure at the precision Kinesis printed it?
2. **Coverage** — `audited fine metal ÷ replayed tokens at that ledger`, shown in percent and as fine metal above/below tokens.
3. **Against today** — the latest audited fine metal ÷ the index's current on-chain circulation. This is a point-in-time metal figure compared with today's tokens, **not a new audit**.

## Audits transcribed (as verified on 24 Dec 2026)

| Audit | Inventory date | Metal | Ledger cited | Audited fine metal | Kinesis stated tokens | Our replay at that ledger | Coverage | Fine metal above tokens |
|---|---|---|---:|---:|---:|---:|---:|---:|
| April 2026 | 2026-04-20 | KAU | 43,137,668 | 2,567,133.466 g | 2,565,133.465 | 2,565,133.4648 | **100.08%** | +2,000.001 g |
| April 2026 | 2026-04-20 | KAG | 43,174,022 | 3,688,827.985 ozt | 3,683,448.057 | 3,683,448.0566 | **100.15%** | +5,379.928 ozt |
| October 2025 | 2025-10-17 | KAU | 40,147,667 | 2,393,328.835 g | 2,391,328.834 | 2,391,328.8342 | **100.08%** | +2,000.001 g |
| October 2025 | 2025-10-17 | KAG | 40,186,308 | 3,729,719.331 ozt | 3,724,726.860 | 3,724,726.8596 | **100.13%** | +4,992.471 ozt |
| April 2025 | 2025-04-16 | KAU | 37,189,876 | 1,510,101.495 g | 1,508,101.495 | 1,508,101.4952 | **100.13%** | +2,000.000 g |
| April 2025 | 2025-04-16 | KAG | 37,227,501 | 3,700,707.704 ozt | 3,695,715.133 | 3,695,715.1326 | **100.14%** | +4,992.571 ozt |

All six stated token figures agree with our replay at the printed precision. The small excess over 100% is consistent with Kinesis's stated **reserve bars** (2 × 1 kg 9999 gold + 5 × ~1000 ozt 999 silver) being included in the audited totals.

### Against today (24 Dec 2026, index verified at these ledgers)

| Metal | Latest audited fine metal | Current on-chain circulation | Coverage today | Tokens issued / (redeemed) since audit ledger |
|---|---:|---:|---:|---:|
| KAU | 2,567,133.466 g | 2,701,485.8154 at ledger 46,881,340 | **95.03%** | **+136,352.3506 KAU** |
| KAG | 3,688,827.985 ozt | 3,662,175.0396 at ledger 47,118,620 | **100.73%** | **−21,273.0170 KAG** (net redemptions) |

**Read the KAU 95.03% carefully.** It is not evidence that 136,352 KAU of metal is missing. The April 2026 audit counted metal at the 20 April 2026 inventory; more KAU was issued on-chain after that audit ledger, and no later independent count was published at the time this was checked. The figure simply shows that the latest independently counted metal would not cover today's tokens if nothing else changed. A newer audit would be needed to test that.

For KAG, circulation at the audit ledger was slightly above the audited fine metal once reserve bars are included; after net redemptions, the same audited metal covers today's smaller token count at 100.73%.

## Dates on each audit

| Audit | Inventory date | Attendance | Audit Reference Date (BV) | Kinesis letter | BV letter | BV ref |
|---|---|---|---|---:|---:|---|
| April 2026 | 2026-04-20 | 21–24 Apr 2026 | 2026-04-21 | 2026-06-03 | 2026-05-28 | UKWPM-26-00788 |
| October 2025 | 2025-10-17 | 21–23 Oct 2025 | 2025-10-21 | 2025-11-28 | 2025-11-25 | — |
| April 2025 | 2025-04-16 | 21–24 Apr 2025 | 2025-04-21 | 2025-06-06 | 2025-06-03 | — |

Kinesis compares token circulation at the inventory-report date and ledger; Bureau Veritas's Audit Reference Date is a few days later. Both are shown. The April 2026 report also states counts of items inspected (6,051 gold / 34,263 silver / 40,314 total), a sample of at least 5.0% of total weight, and 11 vault locations.

## Evidence

For each audit the official page images (JPEGs on kinesis.money) were downloaded; **page 1** (Kinesis CEO letter with token and metal figures) and **page 5** (Bureau Veritas summary of fine weights) are vendored locally:

- `public/audit/2026-04/page-1.jpg`, `page-5.jpg`
- `public/audit/2025-10/page-1.jpg`, `page-5.jpg`
- `public/audit/2025-04/page-1.jpg`, `page-5.jpg`

Each file's SHA-256 is pinned in [`src/backing/audits.ts`](../src/backing/audits.ts) alongside the exact quoted lines (`fineQuote`, `tokenQuote`) and official image URLs. `npm run backing:verify` checks:

1. every vendored page exists and its SHA-256 matches the pin;
2. every replayed circulation at each cited ledger matches Kinesis's stated token figure at the printed precision (`statedAgreesWithReplay`);
3. reports the coverage table and exits non-zero on any failure.

```powershell
npm run backing:verify            # needs the local index (.signal/signals.db) built by Supply Signals
```

The CLI prints audits newest-first and requires `SIGNAL_DATA_DIR`/default `.signal/signals.db` to contain events at or before every cited ledger. A fresh clone seeds or backfills the index first — see the README quick start. The browser page calls `GET /api/v1/backing` and shows the pinned SHA-256 values and links to each vendored page; the hash check itself is run by `npm run backing:verify` (and by the tests), not on every API request.

## API

`GET /api/v1/backing` — public, CORS-enabled, no auth. Returns `BackingResponse`:

- `generatedAt`, `archiveUrl` (`https://kinesis.money/audits/`), `archiveCheckedAt` (`2026-12-24` — the latest audit listed then was April 2026);
- `unitBasis { KAU, KAG, sourceUrl, quote }`;
- `reports[]` newest first: audit metadata (`id`, `label`, `inventoryDate`, `attendance`, `auditReferenceDate`, `kinesisLetterDate`, `auditor`, `bvLetterDate`, `bvReportRef`, `reserveNote`, `vaultLocations?`, `sampledPct?`, `holdingsItems?`, `documents[]`, `auditPageUrl`) plus `results.KAU|KAG` with `fine`, `fineUnit`, `tokenUnitBasis`, `statedTokens`, `statedLedger`, `replayedTokens` (exact 7 decimals), `replayedAtLedger`, `replayedTimestamp`, `statedAgrees`, `coveragePct` (4 decimals), `headroomFine`, `tokenQuote`, `fineQuote`;
- `latest { id, label, inventoryDate, againstToday: { KAU|KAG: { latestAuditId, label, inventoryDate, fine, fineUnit, currentCirculation, currentAsOfLedger, currentAsOfTimestamp, coveragePct, tokenChangeSinceAudit, note } } }`;
- `notes { basis, limitations[] }`.

The index query for each audit uses the last verified event at or before the cited ledger, ordered by the same canonical chain ordering as Supply Signals (`ledger <= statedLedger ORDER BY chain_key DESC LIMIT 1`). If the index does not reach a cited ledger, the request fails clearly rather than guessing coverage. Ledger numbers are part of the replayed event record; the replay is not copied from Kinesis's token figure (the stated figure is compared against it).

## Adding an audit

1. Download the official report pages; copy page 1 (Kinesis letter) and the Bureau Veritas summary page under `public/audit/<id>/`.
2. Add the audit entry to `src/backing/audits.ts` newest first: id/label, URL, inventory date, attendance, audit reference date, both letter dates, auditor, report reference, holdings/sample/vault notes, reserve-bar sentence, and for each metal the fine weight/unit, stated tokens + ledger, unit basis, and the **verbatim quotes** from pages 1/5 with page numbers. Pin each page's SHA-256 and official URL.
3. Run `npm run backing:verify`. It will fail if your transcription disagrees with the vendored hash or if our replay does not agree with the stated token amount at the ledger.
4. Update `archiveCheckedAt`/the notes only when you have actually re-checked the archive. If a new audit's ledger is beyond the local index, sync/backfill first.

Keep quotes literal (including en dashes as printed where relevant) and the fine units explicit. Do not silently change a stated figure to make a replay agree — a disagreement is a finding to show.

## Limitations

- **Point-in-time metal.** Bureau Veritas reported weights at the inventory/audit dates. They are not a live vault balance. "Against today" divides that latest audited metal by today's tokens and is not an audit.
- **Reserve bars included.** Kinesis states the audited totals include 2 × 1 kg 9999 gold bars and 5 × ~1000 ozt 999 silver bars held as reserve, which explains coverage slightly above 100% at the audit ledgers.
- **Not verified here:** that every vault, bar, insurance policy or redemption claim is valid; that non-core addresses are truly external; or bar-level inventory completeness. Bureau Veritas weighed a sample (at least 5% of total weight in April 2026) and compared records; bar-level lists are not in the transcribed pages.
- **Transcription risk.** Figures are typed from official page images; the exact quotes, image links and SHA-256 values are shown so anyone can check. Report any discrepancy against the official page.
- **Archive only through April 2026** at the checked date; later audits are not included. Coverage at today's tokens is only as current as the index's verified head, which the API reports.
- **Unit basis** relies on Kinesis's stated 1 KAU = 1 g fine gold / 1 KAG = 1 ozt fine silver; a change to that basis would invalidate direct 1:1 coverage comparison.

## Tests

`tests/backing.test.ts` covers the comparison helpers (precision-aware agreement, exact coverage/headroom), vendored-evidence hashes (6 files), a synthetic index at the cited ledgers, mismatch detection, the today comparison, refusal when the index cannot reach a ledger, the public API (including CORS) and address-registry 503 behaviour. Scheduled fixture page images are served from `public/audit/`; `tests/backing-fixture.ts` holds the shared synthetic index.
