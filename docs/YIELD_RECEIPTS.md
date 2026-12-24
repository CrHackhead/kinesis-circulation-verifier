# Yield Receipts — local-first holder statements

**Status:** working local-first prototype. **The live signed account flow has been exercised against a real read-only Kinesis account** — holdings and KAU/KAG balance statements. A live statement can contain no yield-labelled rows even when balances are positive; the report now says that once, plainly, instead of labelling every month as a missing payout.

At `/statements.html`, Yield Receipts turns Kinesis account-balance statements into:

- **monthly yield receipts** — yield paid, average daily balance, implied monthly/annualised yield, optional expected-vs-paid against rates you enter;
- an **eligibility self-check** — a checklist of Kinesis holder-yield conditions and data-driven observations (for example, a month with a balance but no payout row);
- **daily holdings value history** — KAU/KAG balances × the daily close of Kinesis's public USD-denominated pairs, charted and available as CSV;
- **a tax-year pack** — the same positive yield rows grouped by their actual payout date (UTC), with per-metal totals, a complete/partial-year flag and payout detail including the statement transaction ID;
- **print / save as PDF** — a receipt layout containing only the selected year’s tax-year summary, payout counts and payout rows when the browser is in print media;
- **CSV exports** of daily value history, monthly receipts and the selected tax year.

Everything is read-only. There is no wallet connection and no trading, transfer or withdrawal call.

## Keys and privacy

Use a **read-only API key pair** from [KMS → Settings → API Keys](https://kms.kinesis.money/settings/api-keys). Ideally restrict its IP and revoke it when you are done.

- The keys are typed into the page, held in browser memory only, and sent only to **this local server** in the `POST /api/v1/statements/report` body. There is no cookie, localStorage or database write; the server does not log request bodies or keys.
- The server signs three GET requests to `https://client-api.kinesis.money`: `/v1/exchange/holdings` and `/v1/exchange/reporting/account-balance-statement` for `KAU` and `KAG`. It never calls trading/withdrawal routes. Keys are not placed in URLs or returned in the report.
- Run the page locally. Entering keys into a hosted copy you do not control is not "local-first". The statements endpoint is same-origin only (no CORS). It is enabled by default only on loopback binds; a non-loopback bind disables it unless `SIGNAL_ENABLE_STATEMENTS=1` explicitly opts in, and `SIGNAL_DISABLE_STATEMENTS=1` always disables it. Explicit disabling is still recommended for public or proxied deployments because it is a key-signing endpoint intended for first-party use.
- Errors from Kinesis are mapped to a readable message. A 401/403 gets a reminder to check the keys and their read permission; messages never echo either key.
- **Transient failures retry** — each of the three read-only GETs retries network errors, timeouts, HTTP 429 and 5xx up to **3 attempts total** (base delay 300 ms, capped at 2 s; `Retry-After` is respected up to the cap). Retries are fresh signed requests with a new nonce/signature. 401/403 and other 4xx are never retried.
- **One-command local launcher** — `npm run yield:local` builds the UI if missing, binds only `127.0.0.1`, disables the chain indexer and archive watchdog by default, and opens `/statements.html`. `-- --no-open` / `-- --port 4188` customise it. See [STATIC_TRUST_BUILD.md](STATIC_TRUST_BUILD.md#3-one-command-yield-receipts-launcher).

Request signing follows Kinesis's public API example and community SDKs:

```text
message   = nonce + METHOD + path + body      (path = URL pathname only; query string and body empty for these GETs)
nonce     = epoch milliseconds string
x-nonce   = nonce
x-api-key = public key
x-signature = uppercase hex HMAC-SHA256(private key, message)
```

**Kinesis GET signatures cover the pathname only, not the query string.** The statement date range and currency are sent as URL query parameters but are excluded from the signed message — including them returns HTTP 403. Each signed GET gets a strictly increasing `X-Nonce` (even when requests start in the same millisecond), and the three account requests run sequentially so they arrive in order — Kinesis rejects reused or out-of-order nonces. Every non-DELETE request also sends `Content-Type: application/json`, matching Kinesis's official Python/PHP examples. Retries regenerate both the nonce and signature.

## Data flow

```text
browser (keys only in memory)
   │  POST /api/v1/statements/report  { publicKey, privateKey, fromDate, toDate }
   ▼
local server ── signed GET /v1/exchange/holdings ───────────────► client-api.kinesis.money
              ── signed GET …/account-balance-statement (KAU) ──►
              ── signed GET …/account-balance-statement (KAG) ──►
              ── public GET /api/market-data/ohlc (KAU_C1USD) ──► fastapi.kinesis.money
              ── public GET /api/market-data/ohlc (KAG_C1USD) ──►
   ▼
BigInt report builder → monthly receipts, daily values, checklist → browser
```

The market-data calls need no account keys. If a price series is unavailable, balances and receipts are still returned and the value series says it is missing.

## How the numbers are computed

All money/balance arithmetic uses integer stroops (10⁻⁷ units) in [`server/statements/compute.ts`](../server/statements/compute.ts); no floating point for balances, payouts or valuations.

### Daily balances

The account-balance-statement endpoint returns **activity rows** (dated rows with `Starting_Balance` / `Closing_Balance` and a `Transaction_Type`), not one row per calendar day. For each UTC day in the requested range:

- Use the last `Closing_Balance` of that day.
- Carry that closing balance forward over days without activity.
- For days from the range start until the first row, use that first row's `Starting_Balance` — no earlier in-range activity exists, so this is the opening balance.

A month's receipt appears only if **every** day of that month is inside the requested range. If a metal has no rows at all in the range, its daily balance cannot be reconstructed (the endpoint returns no opening balance without activity); the report says so.

### Monthly receipts and yield attribution

Kinesis's holder yield is calculated on daily 23:59 UTC balance snapshots, aggregated monthly and **paid in the first week of the following month** in the same metal. Accordingly:

- A row is recognised as yield if `Transaction_Type` contains `yield` (case-insensitive, e.g. "Yield" or "Holder Yield").
- Payout rows dated in calendar month **M+1** are attributed to **accrual month M**.
- `paid` is the sum of positive yield-row balance changes in that payout month; `paidDates` lists their dates.
- `averageBalance = Σ(end-of-day balances for the accrual month) ÷ days in month`, rounded half-up to 7 decimals.
- `impliedMonthlyPct = paid ÷ averageBalance × 100` (4 decimals, shown when paid > 0).
- `annualizedPct = impliedMonthlyPct × 12` — a simple annualisation, **not** compound APY.
- Receipt status:
  - `paid` — one or more payout rows in the following month;
  - `no-payout-found` — the following month is fully inside the range, there is no payout row, and average balance was positive;
  - `awaiting-payout` — the following month is not fully covered by the range yet.

**Expected vs paid:** Kinesis has not published a fixed monthly holder-yield rate — the payout is a proportional share of 15% of each metal's fee pool and varies. This tool therefore **never invents or fetches an expected rate**. Each receipt row has an optional "Published rate %" input; if you enter a monthly rate for that accrual month and metal, the table computes:

```text
expected    = average daily balance × entered monthly rate ÷ 100
difference  = yield paid − expected
```

The input is per accrual month and metal. Rows whose payout window is still open show no difference. A negative difference on a fully covered payout month is a prompt to investigate — not proof of a missed payment. Rates are not stored or sent back to the server; they stay in the page.

### Eligibility self-check

The report **cannot** see KYC tier, blacklist/restricted status, or linked-wallet status. It shows a four-item checklist for you to confirm in Kinesis:

1. fully ID-verified (KYC tier 3) Kinesis account;
2. account not blacklisted/restricted;
3. metal held in the Kinesis account or an integrated/linked external wallet;
4. positive eligible balance at 23:59 UTC each day.

Automatic observations are listed alongside; for example, if a month has a positive average balance and no payout row in a fully covered following month, the report flags it and advises checking eligibility and statement labelling with Kinesis support. Absence of a "yield" row label does not prove a payment was missed: statement labels can vary. This is a self-assessment aid, not an eligibility decision.

### Tax-year pack and printable receipt

The monthly receipts use **accrual months** (a payout dated in month M+1 belongs to month M). The tax-year pack is the complementary **payout-date view**: it groups every positive yield row in the requested statement range by the UTC calendar year of its payout date.

- `taxPack.years[]`: `{ year, complete, KAU: { paid, payouts }, KAG: { paid, payouts } }`, newest year first. `complete` is `true` **only** when the requested range starts on or before 1 January of that year and ends on or after 31 December; it is a statement-range flag, not a certification that the account’s statements are complete. The demo range ends 24 December 2026, so its 2026 pack is correctly marked partial.
- `taxPack.payouts[]`: `{ date, metal, amount, transactionId, accrualMonth }` sorted newest first. `date` is the UTC date of the yield row; `transactionId` is the row’s `Transaction_ID` when present (the demo uses `demo-KAU-001` etc.); `accrualMonth` is the preceding month used by the monthly receipts. Only positive yield rows are included.
- `taxPack.note`: explains payout-date grouping, completeness and “informational, not tax advice”. This pack does **not** compute cost basis, capital gains or trading income, and does not include fees/trades.
- **UI:** the “Tax-year pack” section shows a year summary table and the selected year’s payout rows. If more than one payout year exists, a year selector appears. Quick-range buttons set the inputs to the last complete UTC calendar year (2025 at the time of writing) or the current UTC year to date; the user still presses “Build report”. Partial years are visibly flagged. “Tax-year CSV” downloads the selected year’s payout rows with `payout_year`, `year_complete_in_range`, `metal`, `payout_date_utc`, `accrual_month`, `amount`, `transaction_id`.
- **Print / Save as PDF:** the button calls the browser print dialog. A dedicated `.print-receipt` block is hidden on screen and becomes the only visible content in print media (`@media print` hides header/footer/form/report); it shows the demo label where applicable, statement range, generated time, per-metal yearly totals and counts, payout rows, the grouping note and the not-tax-advice/limitations text. Expected-yield inputs are interactive and are not included in the printed statement-only receipt. The smoke verifies print emulation exposes only the receipt and includes the totals/rows.

**Expected-yield rates stay manual.** During this release we did not find an official machine-readable monthly Kinesis yield-rate feed suitable for auto-fill. Rather than guess or scrape inconsistently, the optional rate inputs remain per accrual month and metal, pre-filled only for the synthetic demo (where the rates are explicitly invented). The JSON and CSVs expose payouts/implied yields; the expected/difference columns are derived in the browser from what you type.

### Holdings value history

`value = Σ metal balance × daily close (KAU_C1USD, KAG_C1USD)` from `https://fastapi.kinesis.money/api/market-data/ohlc` (`timeFrame=1440`), with the close carried forward over days with no candle. `KAU_USD`/`KAG_USD` is tried as a fallback if the C1USD pair returns no candles. C1USD is Kinesis's USD stablecoin pair and is treated as USD for readability; values are informational, **not** a tax statement or investment advice. If one metal's balance is unknown for a day, the total is marked `partial`; if a price is missing, the day's value is omitted.

## Demo data

"View demo data" sends `{ "demo": true }`; no account API request is made and no keys are needed. It uses a synthetic 2026-01-01 → 2026-12-24 account (`server/statements/demo.ts`) with a few trades and 11 monthly payouts. The assumed rates — **KAU 0.25%/month, KAG 0.30%/month** — are invented for the demo and are **not** Kinesis rates. The UI labels the report as demo and pre-fills those rates so you can see expected = paid. Live prices from Kinesis public market data are still used for the demo's value chart. The result is clearly marked `source: "demo"`.

## API

`POST /api/v1/statements/report` — same-origin only (no CORS headers), POST only, no admin token. Returns `200` with a `StatementReport`.

Live request:

```json
{
  "publicKey": "…read-only public key…",
  "privateKey": "…read-only private key…",
  "fromDate": "2025-12-01",
  "toDate": "2026-12-24"
}
```

- Dates are UTC `YYYY-MM-DD`; defaults: `toDate` = today, `fromDate` = first day of the month 12 months before today's month.
- Range maximum: 400 days. Future `toDate` is rejected. Missing keys are rejected with a message pointing to `demo: true` or KMS.
- Request body limit: 16 KiB.
- Demo: `{ "demo": true }` (ignores keys/dates; uses the fixed demo range).

Response shape (abridged):

```json
{
  "source": "kinesis-api",
  "generatedAt": "2026-12-24T12:00:00.000Z",
  "range": { "fromDate": "2025-12-01T00:00:00.000Z", "toDate": "2026-12-24T23:59:59.999Z", "fromDay": "2025-12-01", "toDay": "2026-12-24" },
  "holdings": { "KAU": { "available": "100.5000000", "allocatedOnExchange": "25.0000000" }, "KAG": { "…": "…" } },
  "holdingsAsOf": "2026-12-24T12:00:00.000Z",
  "metals": {
    "KAU": {
      "metal": "KAU", "rows": 12, "yieldRows": 11, "firstRowDate": "…", "lastRowDate": "…",
      "openingBalance": "…", "closingBalance": "…", "transactionTypes": ["Trade", "Yield"], "dailyBalancesIncomplete": false,
      "months": [ {
        "month": "2026-01", "days": 31, "openingBalance": "…", "closingBalance": "…", "averageBalance": "100.0000000",
        "paid": "0.2500000", "paidDates": ["2026-02-04"], "status": "paid",
        "impliedMonthlyPct": "0.2500", "annualizedPct": "3.0000"
      } ]
    },
    "KAG": { "…": "…" }
  },
  "daily": [ { "date": "2026-01-01", "balances": { "KAU": "100.0000000", "KAG": "20.0000000" },
              "prices": { "KAU": "…", "KAG": "…" }, "totalValue": "…", "partial": false } ],
  "value": { "startDate": "…", "startValue": "…", "latestDate": "…", "latestValue": "…", "change": "…", "changePct": "…",
             "high": { "date": "…", "value": "…" }, "low": { "date": "…", "value": "…" },
             "priceSymbols": { "KAU": "KAU_C1USD", "KAG": "KAG_C1USD" }, "priceSource": "…", "note": "…" },
  "taxPack": {
    "years": [ { "year": "2026", "complete": false, "KAU": { "paid": "0.5000000", "payouts": 2 }, "KAG": { "paid": "0.0600000", "payouts": 1 } } ],
    "payouts": [ { "date": "2026-02-04", "metal": "KAU", "amount": "0.3000000", "transactionId": "demo-KAU-001", "accrualMonth": "2026-01" } ],
    "note": "Grouped by payout date (UTC). … informational, not tax advice."
  },
  "eligibility": { "automatic": false, "items": [ { "id": "kyc", "label": "…", "detail": "…" }, … ],
                   "observations": ["KAU: detected 11 yield payout rows …"] },
  "notices": [ "…" ]
}
```

Errors use `{ "error": { "code", "message" } }` with 400 for validation (or malformed JSON), 413 for an oversized body, 502 `upstream_error` for a Kinesis API failure, 503 `statements_disabled` when disabled, 405 for non-POST.

### Field mapping tolerance

The statement payload is loosely documented by Kinesis. The parser accepts an array, a `data`/`statements`/`rows`/`entries`/`items`/`results`/`transactions` wrapper, symbol-keyed maps, and the community-observed capitalized fields (`DateTime`, `Transaction_Type`, `Currency_Code`, `Starting_Balance`, `Closing_Balance`, `Amount`) plus common camelCase aliases. A missing closing balance on a matching row produces a specific error instead of silently dropping it. If your live statement shape differs, the error names the field; add a fixture and a mapping test before relying on the result.

## Limits and honest caveats

- **A statement is not proof of eligibility.** A real account can show positive KAU balances for months with no yield-labelled payout row; eligibility depends on KYC, account status, wallet linkage and Kinesis's own rules. The report now shows these months as neutral rows with one calm info notice per metal, not a red “No payout found” label per month. Payouts are recognised only when the statement transaction type contains “yield”; check the `Transaction_Type` values listed for each metal against your Kinesis app.
- **No official monthly rate feed found.** Expected yield is still driven by optional manual rate entries per accrual month; auto-filling from an uncitable source would be a guess. The demo rates are invented and labelled.
- **Tax-year completeness is about the statement range only.** A “complete” year means the selected range covers 1 January–31 December (UTC); it does not prove the account had no other activity. Payout-date grouping may not match your jurisdiction’s tax treatment (cash vs accrual). This is a statement summary, not tax advice or cost-basis accounting.
- Activity-only statements: no row means no balance data for that metal; the report states when a balance series is incomplete.
- Monthly attribution assumes payouts are labelled with dates in the following month and type text containing "yield". Other labels or a different payout schedule would change results. Check `transactionTypes` shown for each metal.
- No KYC/blacklist/wallet-linkage verification, no tax-cost-basis accounting, no investment advice. Holdings "available + allocated" is a point-in-time API value, not a tax lot.
- C1USD prices are used as USD; stablecoin de-pegs or missing candles affect values. Price history is fetched at request time and not stored.
- The server does not persist reports, receipts or keys. Reloading the page loses entered keys; download CSVs if you need a record. CSV exports are generated client-side from the displayed report.

## Commands and tests

```powershell
npm run yield:local          # build if needed, localhost-only server, opens /statements.html
# or: npm run demo           # serves the full UI + API at http://127.0.0.1:4173
# open http://127.0.0.1:4173/statements.html and click "View demo data"
npx vitest run tests/statements.test.ts
```

`tests/statements.test.ts` (16 tests) covers the HMAC signing vector, path-only statement signatures (the date/currency query string is sent but excluded from the signed message), strictly increasing nonces and sequential signed GETs, `Content-Type` on GET, OHLC parsing, normalization of wrappers/capitalized fields, daily balance carry-forward and missing-opening refusal, monthly receipts and payout attribution, the synthetic 11-month demo report, the tax-year pack (payout-date grouping, transaction IDs, complete/partial year flags, demo totals matching monthly receipts), transient retry behaviour (503 retried; 401 never retried), the loopback-only default / explicit opt-in policy for the key-signing route, the live service path with injected Kinesis fixtures (checking all three account GETs are signed and that keys never appear in requests' URLs or the report), 401 error mapping, input validation, and the same-origin POST demo route (no CORS). No network is used in tests.

The live browser smoke exercised the demo end to end (two receipt tables, 22 monthly rows, tax pack with 22 payout rows and partial-year flag, quick range setting 1 Jan–31 Dec 2025, print-media-only receipt with totals and rows) and checked no 390 px page overflow and zero console errors. **The live signed flow has since been confirmed against a real read-only Kinesis account.** That live report had 140 statement rows and zero yield-labelled rows; the zero-yield state now renders one neutral info notice per metal, no per-month red labels, and omits the rate-input/expected/difference columns. Compare any live report with your Kinesis app before relying on it for tax or eligibility decisions.
