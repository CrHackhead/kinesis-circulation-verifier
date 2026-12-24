# Payment Trace — “Did my KAU/KAG arrive?”

At `/payment-trace.html`, paste a **Stellar/Kinesis transaction hash** (64 hex characters) or a **public G-address**. The tool reads the official public KAU and KAG Horizon nodes and explains native KAU/KAG movements, the public memo (if any), and which operations count as supply mints or redemptions under the published rule.

**No API keys, wallet connection, cookies or analytics.** Only public blockchain data is read. A secret-shaped input (`S…`, 56 base32 characters) is recognised in the browser and refused locally — it is never sent to this server or Horizon, never placed in the URL, and never echoed in a result. The server performs the same classification and does not echo secret-shaped input.

## The three different things it separates

1. **Native KAU/KAG movement** — a public `payment` of the native asset, a `create_account` starting balance, an `account_merge` (amount not carried in the operation), or the native leg of a path payment (`path_payment_strict_send` / `path_payment_strict_receive`). On the KAU network the native asset is KAU; on KAG it is KAG. These are real on-chain metal movements.
2. **Qualifying supply event** — the stricter rule shared with the Circulation Verifier and Supply Signals (`src/domain/classify.ts`):
   - **mint** — native `create_account` or `payment` from Emission to any account except Root;
   - **redemption** — native `payment` from Hot Wallet to Emission or Root;
   - Fee Pool involvement is excluded; failed operations are ignored; merges are diagnostics and not counted; only `create_account` and native `payment` can qualify.
3. **Kinesis customer credit / withdrawal completion** — **not observable here.** A qualifying mint/redemption is an accounting classification, not confirmation that a customer was credited, that a memo was correct for their account, or that a withdrawal was processed. Native transfers between ordinary accounts are real payments but are *not* supply events. A memo may be required for some Kinesis services; its presence is not proof either way. Always check the official Kinesis app/support for an account credit.

## What the page shows

- **Search** accepts a 64-character hex transaction hash or a valid `G…` public address. Anything else is rejected locally with guidance; a ledger number is not a transaction hash. Deep links: `?tx=<hash>` or `?address=<G…>` run on load and only validated public values are written to the URL. “Copy link” copies the shareable result URL. “Try a recent supply event” uses the newest event from `GET /api/v1/events?limit=1&order=desc`.
- **Transaction result** checks both networks independently: `found`, `not-found` (no transaction with this hash on that network) or `error` (network could not be queried; the other result still shows with a warning). A found card shows ledger, UTC time, source, operation count, on-chain success, the **memo** (type, plain text, truncated at 300 characters), the qualifying supply events with a “View in Supply Signals” link (`/signals.html?metal=KAU&kind=mint` etc.), and a table of native operations with operation index, type, movement, supply-rule badge and status. A failed transaction is labelled “Failed on chain”; none of its operations are counted as value movement.
- **Address result** checks both networks independently. It shows the latest page of the account’s operations returned by Horizon, filtered to native KAU/KAG movements: time, direction relative to the looked-up address (**Received** / **Sent** / **Self** / Movement), amount and counterparty, operation type, supply-rule badge, and a “Trace tx ↗” link. Other operation types are counted (`otherOperations`) but not shown. “No account or operation history was found on the Kinesis X network” means Horizon returned 404 for that account on that network; an address can exist on one Kinesis chain and not the other.
- **Method panel** explains the distinction above and lists the privacy/limits. Every API response includes a `notice` with the same caveat; the UI renders it prominently.

The live smoke (24 Dec 2026) loaded the newest Supply Signals event (a KAG mint of 47,500 KAG, transaction ending `…895f5ce`): it was found on KAG with a qualifying mint and memo `EPD KAG 263`, and not found on KAU. The KAU Hot Wallet address returned recent native movements with Received/Sent labels. That is a live Horizon check, not a fixture.

## API

Both routes are **public GET/HEAD** with CORS and `Cache-Control: no-store`. They are listed in `GET /api/v1` discovery.

### `GET /api/v1/payment-trace/tx/{hash}`

- `hash`: exactly 64 hex characters (case-insensitive; normalised to lowercase). Invalid → `400 invalid_request`.
- Checks `https://kau-mainnet.kinesisgroup.io` and `https://kag-mainnet.kinesisgroup.io` in parallel: `GET /transactions/{hash}` then `GET /transactions/{hash}/operations?limit=200&order=asc&include_failed=true`, up to **3 pages (600 operations)**. Horizon can keep a HAL `next` link on an exhausted page, so `truncated` is set only when the last inspected page was full (200 records); a warning appears if truncated.
- Response (`PaymentTraceTransactionResponse`): `{ kind: "transaction", hash, generatedAt, cached, networks[], warnings, notice }`. Each network: `{ metal, status: "found"|"not-found"|"error", error, horizonUrl, transaction, operations, qualifying, otherOperations, truncated }`. `transaction`: `{ hash, ledger, createdAt, successful, sourceAccount, feeCharged, operationCount, memoType, memo, memoTruncated }`. Each operation: `{ index, id, type, typeLabel, successful, timestamp, ledger, sourceAccount, destinationAccount, amount (7 dp in the network metal), direction: null, transactionHash, qualification: { qualifying, kind, label, reason, diagnostic } }`. Each qualifying event: `{ metal, kind, operationType, amount, sourceAccount, destinationAccount, ledger, timestamp, operationIndex, signalsUrl }`.
- If both networks fail: `502 upstream_error`. If one fails and the other yields a result (found or not-found): `200` with that network marked `error` and a warning.

### `GET /api/v1/payment-trace/address/{address}`

- `address`: valid Kinesis/Stellar public key (56 chars, `G…`, checksum validated and normalised to uppercase). `?limit=` integer 1–50 (default 20); `?cursor=` numeric paging token returned as `nextCursor` by a previous page. Invalid → `400 invalid_request`; secret-shaped → 400 with a generic secret-key warning that does not echo the input.
- Per network: `GET /accounts/{address}/operations?limit=&order=desc&include_failed=true[&cursor=…]`. Native-relevant operations are mapped as above (with `direction` relative to the address); everything else increments `otherOperations`. `returned` is the raw Horizon page count, `shown` the native movements in the response. `nextCursor` is the last raw operation’s paging token when the page was full; `hasMore` indicates more history via the API cursor. The UI currently shows the latest page only and links a tx hash to its trace view; the API supports cursor paging for clients.
- Response (`PaymentTraceAddressResponse`): `{ kind: "address", address, generatedAt, cached, limit, networks[], warnings, notice }`; each network: `{ metal, status: "ok"|"not-found"|"error", error, horizonUrl, operations[], returned, shown, otherOperations, hasMore, nextCursor }`.
- A 404 from Horizon for the account on one network is `not-found`, not an error; the other network still shows. Both erroring → `502 upstream_error`.
- The address view is **not** a balance, not a complete account ledger, and not Kinesis customer-account history. It shows only the latest page returned (native movements only). Use the `cursor` API or Horizon for more.

## Caching, rate limiting and abuse posture

- **Cache** — per-process in-memory LRU-bounded map (500 entries). Transaction results 60 s; address results 30 s. Cached responses carry `cached: true`; no data is written to disk or the database. The cache is not persistent across restarts. The UI and API still send `Cache-Control: no-store` to browsers.
- **Rate limit** — fixed 60-second window per client socket address (`req.socket.remoteAddress`), default **30 requests/minute** (cache hits count too). Exceeding it returns `429 rate_limited` with a `Retry-After` header and JSON error; CORS headers still apply. It is a single-process in-memory limiter — put a shared limiter at a reverse proxy for multi-instance deployments. `X-Forwarded-For` is not trusted.
- **Horizon requests** — timeout 15 s, GET only, redirects rejected, `Accept: application/hal+json, application/json`, no credentials; pagination `next` links must stay on the official origin or the network result becomes an error. Upstream error bodies are not reflected (status only).
- **Input handling** — hash/address/limit/cursor are validated before any upstream call; all 64-hex inputs are treated as hashes; other 56-char `S…` inputs never reach Horizon. Operation lists and memos are rendered as React text; memos strip control characters, collapse whitespace and are capped at 300 characters. Treat memo text as untrusted public data.
- **Secrets in URLs** — validated public addresses and hashes only. A secret-shaped submission clears the previous result and URL query; no result is shown for it.

## Tests and verification

`tests/payment-trace.test.ts` (7 tests, no network) uses fake Horizon fixtures: transaction normalize/classify (mint, redemption, ordinary native transfer, non-native operation filtered), memo sanitisation/truncation and no-memo transactions, address direction/filtering/`nextCursor` and cursor request, input validation (bad hash/address/limit/cursor; secret never transmitted or echoed), both-networks-fail 502 vs one-network error warning, API CORS/HEAD/OPTIONS/429+Retry-After, cache reuse, POST 405, and discovery entries. The browser smoke covers real Horizon via the local server: a live KAG mint tx, a live KAU Hot Wallet address, server-side secret refusal, an address permalink, and a 390 px overflow check with zero console errors.
