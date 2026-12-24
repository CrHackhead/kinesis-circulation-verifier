# Static trust build, permalinks and the local launcher

This distribution layer around the trust tools has three parts:

1. a **backend-free static build** of Address Check and Backing;
2. **shareable permalinks** for Address Check, Payment Trace and Backing;
3. a **one-command local launcher** for Yield Receipts.

Nothing here adds tracking, cookies, a wallet connection or a hosted key service.

## 1. Static trust build

```powershell
npm run build:static    # tsc --noEmit + vite build --mode static + data snapshot generation
npm run static:preview  # serves dist-static/ at http://127.0.0.1:4174/ (no API, no proxy)
```

`dist-static/` is gitignored output. Serve its contents from any static host you trust; root entry is `index.html` (a copy of the tools hub), then `tools.html`, `address-check.html`, `backing.html`, `assets/`, `audit/` images, `favicon.svg` and `data/`. The static build contains **only** Address Check, Backing and their hub — not Circulation, Supply Signals, Payment Trace or Yield Receipts (those need the server). Links are relative so the folder can live at a domain root or a sub-path.

`build-static.ts` requires the local index for the backing snapshot (`.signal/signals.db` by default, or `SIGNAL_DATA_DIR`). It runs `verifyBackingEvidence` first and refuses to publish if a vendored audit image fails its SHA-256 check. A fresh clone should seed/sync Supply Signals before building. It writes:

- `data/address-check.json` — the same registry wrapper the live API serves: metadata, key ID, fingerprint, public-key PEM and the signed document. The page fetches this file in static mode.
- `data/backing.json` — a **dated `buildBackingResponse()` snapshot** from the local index. Static Backing fetches this file. The static page carries a prominent “Static snapshot generated … this page did not re-run the replay in your browser” banner and omits the live watchdog panel.
- `index.html` — copy of `tools.html`.

### Address Check in static mode: verified in your browser

Static Address Check loads the bundled snapshot and verifies it with the Web Crypto API before listing or answering anything:

- parse the SPKI public key PEM → DER, SHA-256 it and compare `fingerprint` and `keyId` (`registry-key-` + first 16 hex) from the snapshot and the signature;
- verify the detached Ed25519 signature over the canonical JSON of `payload` (same canonicalisation as server/SDK);
- validate the payload against the pinned eight-account rules (`validateRegistryPayload`, shared with the server).

Any failure fails closed: the page shows “The signed registry could not be loaded…” and refuses lookups. Lookups then run entirely locally (`lookupInVerifiedRegistry`) and mirror the server’s known/unknown notices. Secret-shaped input is refused locally. The registry signature verification happens in Chromium/Edge (and the test suite runs the same code under Node 24 WebCrypto; see `tests/address-registry.test.ts`).

**Trust anchor caveat:** the public key travels in the same static snapshot. In-browser verification proves the list is internally consistent with that key, not that the host served you the genuine key. For a stronger anchor, pin the key fingerprint from the repository (`registry/registry-public-key.pem`) or an independent publication out of band. The page says so. Verify the committed fingerprint with `npm run registry:verify`.

A public-key pin is a single point of trust; the registry is a community list of the eight pinned protocol accounts, not Kinesis-endorsed and not a payment approval. Absence from it is not a safety verdict.

### Backing in static mode

The static page shows the same cards, audit-date and today numbers, informational precision note, history table, evidence panels/images and limitations as the live page, from the dated JSON snapshot. It does not call `/api/v1/backing/watch`; the static build has no watchdog history. (A genuine mismatch beyond last-digit precision would still show its warning banner/badges; current data has none — all eight stated figures agree, with October 2026 KAG shown as a truncation precision note.) Because the on-chain replay is not re-run in the visitor’s browser, the snapshot is only as current as the build; re-run `npm run build:static` and redeploy to refresh. The CLI (`npm run backing:verify`) and live server remain the ways to re-verify on demand.

## 2. Stable permalinks

- **Address Check:** `/address-check.html?address=<G…>` fills and runs the lookup on load once the registry is verified. Successful lookups update the URL query via `history.replaceState` to the validated public address; “Copy link to this result” copies it. Secret-shaped input is never placed in the URL (and loading a URL with a valid address only auto-runs that validated public value). Unknown addresses remain shareable neutral results.
- **Payment Trace:** `/payment-trace.html?tx=<64 hex>` and `?address=<G…>` auto-run; results update the URL query to the validated value; “Copy link” copies it. A secret-shaped submission clears the query.
- **Backing:** section anchors `#latest`, `#watchdog`, `#history`, `#evidence`, `#limits`; `?audit=<id>` (for example `?audit=2026-10#evidence`) opens that audit’s evidence panel on load; the top bar has “Copy page link”. `GET /api/v1/backing/watch` is separately linkable.
- **Address Check (live):** the known/unknown result and copy-link control use the same validated-address permalink as the static build.
- **Supply Signals:** `/signals.html?metal=KAU&kind=mint` (or KAG/redemption) preselects the event-feed filters. Payment Trace’s qualifying-event links use this.

Query strings are parsed once on mount; changing a filter in the Signals UI does not rewrite the URL.

## 3. One-command Yield Receipts launcher

```powershell
npm run yield:local                # build if needed, start localhost-only server, open /statements.html
npm run yield:local -- --no-open   # useful on headless machines
npm run yield:local -- --port 4188 # another localhost port (or set PORT)
```

`scripts/launch-yield.ts`:

- checks for `dist/statements.html` and `dist/assets`; if missing, runs `npm run build:demo`;
- starts the server on **`127.0.0.1`** only, with `SIGNAL_DISABLE_INDEXER=1` and `BACKING_WATCH_DISABLED=1` unless those env vars are explicitly set to something else — a holder who only wants statements should not trigger a from-genesis chain backfill or archive polling;
- opens the statements page in the default browser after `/healthz` responds (skip with `--no-open`); Ctrl+C forwards the signal to the server, which shuts down gracefully;
- prints that keys are read-only, used per request and never stored or logged.

The launcher still serves the other UI pages and APIs on the same localhost port. To use the indexer/watchdog, set `SIGNAL_DISABLE_INDEXER=0` / `BACKING_WATCH_DISABLED=0`. For statements, use read-only KMS keys; you can also click “View demo data” without keys. The hosted-deployment rule is fail-safe: a non-loopback bind disables `/api/v1/statements/report` by default unless `SIGNAL_ENABLE_STATEMENTS=1` explicitly opts in; `SIGNAL_DISABLE_STATEMENTS=1` always disables it. Setting `SIGNAL_DISABLE_STATEMENTS=1` explicitly is still recommended for public or proxied servers, since it is a key-signing route meant for local first-party use.

## Verification

- `tests/address-registry.test.ts` includes a Node WebCrypto run of the exact browser verification path (`verifyRegistryInBrowser`) with the committed signed registry: valid signature accepted, known/unknown in-browser lookups match the server notices, tampered payload rejected, wrong fingerprint rejected, malformed algorithm rejected.
- `npm run build:static` was run against the local index; it generated `data/address-check.json` and `data/backing.json` (latest audit 2026-10; 8/8 stated figures agree, 0 mismatches, 1 truncation precision note) and copied the audit images.
- A headless-Edge smoke covered both live and static deployments: the static hub has only the two static cards; static Address Check verifies in-browser, answers a known and an unknown address, updates its permalink, refuses secret-shaped input with no `/api/` requests, and has zero 390 px overflow; static Backing renders the labelled dated snapshot (no watchdog API) with the informational precision note and no warning banner; live Address Check permalink, Backing `?audit=…` deep link and Payment Trace deep links work. Zero console/runtime errors across pages.
- The launcher (`--no-open --port 4188`) was exercised directly: `/healthz` 200, `/statements.html` 200, logs show `SIGNAL_DISABLE_INDEXER=1` and `BACKING_WATCH_DISABLED=1`, and the process was terminated cleanly.

See [ADDRESS_CHECK.md](ADDRESS_CHECK.md), [BACKING_VERIFY.md](BACKING_VERIFY.md), [PAYMENT_TRACE.md](PAYMENT_TRACE.md), [YIELD_RECEIPTS.md](YIELD_RECEIPTS.md) and [SIGNAL_API.md](SIGNAL_API.md).
