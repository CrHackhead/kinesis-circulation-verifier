# Address Check — signed registry of the Kinesis core accounts

**Status:** working community prototype. Not affiliated with or endorsed by Kinesis, and not a payment approval.

## What it is

A small “paste a Kinesis public address” tool at `/address-check.html`, plus a JSON API and a zero-dependency Node client. It answers one narrow question: **is this G-address one of the eight pinned Kinesis protocol accounts?**

The eight accounts are the same ones the Circulation Verifier uses:

| Metal | Roles |
|---|---|
| KAU | Root, Emission, Hot Wallet, Fee Pool |
| KAG | Root, Emission, Hot Wallet, Fee Pool |

They are derived from the network passphrases and pinned in [`src/domain/accounts.ts`](../src/domain/accounts.ts). `tests/accounts.test.ts` re-derives them, and the registry validator compares every signed entry against these pinned values. See [MethodPanel](../src/components/MethodPanel.tsx) for what each account does in the accounting rule.

**Scope is deliberately small.** Kinesis also operates other operational, customer and merchant addresses. None of those are in this list. The page says, in these words: a “not in this registry” result does **not** mean an address is unsafe or not operated by Kinesis. A “known” result means a protocol account — these are **not personal deposit addresses**. The page never tells anyone that an address is safe to pay.

What it also does not check: memos, deposit networks, ERC-20 contracts, withdrawal routes, KYC or ownership. Only send KAU/KAG to addresses obtained from the official Kinesis app or confirmed with Kinesis support.

## Signed registry

| Item | Value |
|---|---|
| Registry name | Kinesis core-account registry (community) |
| Entries | 8 (4 roles × KAU/KAG) |
| Key | Ed25519 |
| Key ID | `registry-key-9eb07870557024e5` |
| Public-key fingerprint (SHA-256 of SPKI DER) | `9eb07870557024e5d66f9ef05794a6e4252eedaec83bd18084bad09abc75594a` |
| Signed document | [`registry/kinesis-addresses.signed.json`](../registry/kinesis-addresses.signed.json) |
| Public key | [`registry/registry-public-key.pem`](../registry/registry-public-key.pem) |
| Private signing key | `.signal/registry-signing-key.pem` — local only, gitignored, **not** committed |

A signed document has the shape `{ payload, signature: { algorithm: "ed25519", keyId, value } }`. The signature is over the UTF-8 bytes of the canonical JSON of `payload` (object keys sorted recursively, arrays in order; implemented in [`src/registry/registry.ts`](../src/registry/registry.ts) and mirrored in the SDK). The server verifies at startup:

1. the signature against the pinned public key;
2. that `keyId` equals the key ID derived from that public key;
3. that every entry matches one of the eight pinned addresses, all eight are present, there are no duplicates, and every entry carries the “not a personal deposit address” warning.

Any failure refuses the registry (the API returns 503 `registry_unavailable`). Lookups then run in memory against the verified entries.

**This is a community key, not a Kinesis key.** The signature proves the list has not changed since this project signed it; it does not make the list official. For a production version, the organisation publishing the list (ideally Kinesis) should generate and hold its own key, publish the public key/fingerprint through an independent channel, and sign a schema agreed with them.

### Rotating or rebuilding

```powershell
npx tsx scripts/registry-tool.ts keygen --force   # new Ed25519 pair: .signal private key + registry public key
npm run registry:build                            # re-sign registry/kinesis-addresses.signed.json (new keyId)
npm run registry:verify                           # verify signature + pinned-account rules
```

Rotating the key changes every trust anchor: commit the new public key + signed document together and tell consumers who pinned the old key. Entries are intentionally generated from the pinned accounts, not hand-edited; adding new address types requires changing the payload schema/validator deliberately.

## Lookup behaviour

Pasted input is first classified **in the browser** by `classifyAddressInput`:

| Input | What happens |
|---|---|
| empty / invalid G-address | local explanation; **no request** |
| valid public key (checksum, 56 chars, `G…`) | looked up via `GET /api/v1/addresses/{address}` |
| secret-seed-shaped (`S…`, 56 base32 chars) | refused locally: warning that it looks like a secret key, it was **not sent anywhere**, and advice to revoke it if exposed |
| lowercase valid G-address | accepted and normalised to uppercase for lookup |

The server performs the same classification and refuses secret-shaped input without echoing it. The API request is a GET; the address is not a secret. A valid unknown address returns `verdict: "not-in-registry"` with a notice that absence is not a safety verdict. A known address returns all matching entries and their deposit warning.

## Static build, browser verification and permalinks

`npm run build:static` produces a backend-free copy under `dist-static/` (see [STATIC_AND_EMBEDS.md](STATIC_AND_EMBEDS.md)). In that build the page loads `data/address-check.json` and verifies the signed registry **in the browser** with WebCrypto Ed25519 before answering anything (`src/registry/browser.ts`):

- the SPKI public key PEM is decoded, SHA-256 hashed, and checked against the snapshot's `fingerprint` and `keyId` (and the signature's `keyId`);
- the detached Ed25519 signature is verified over the canonical JSON of `payload` using `crypto.subtle.importKey('spki', …, { name: 'Ed25519' })` and `crypto.subtle.verify`;
- the payload is checked against the pinned eight-account rules with the same `validateRegistryPayload` used by the server.

Any failure fails closed (error shown, no lookups). Lookups then run locally with `lookupInVerifiedRegistry`, producing the same known/unknown notices as the server. `tests/address-registry.test.ts` runs this same browser-path code under Node 24 WebCrypto against the committed registry and a tampered copy. The static page cannot fetch `/api/v1/addresses`, so secret-shaped input has nowhere to go; it is still refused locally.

**Trust anchor:** the public key ships with the static snapshot, so verification proves consistency with that key, not that the host served the genuine key. Pin the repository fingerprint out of band for a stronger anchor. Embeddable badges use the same in-browser verification (see STATIC_AND_EMBEDS).

**Permalink:** `/address-check.html?address=<G…>` fills the input and runs the lookup once the registry is verified. A successful lookup updates the URL via `history.replaceState` to the validated public address; “Copy link to this result” copies it. Only validated public address values are ever placed in the URL — never a secret-shaped value. Unknown addresses are shareable neutral results too.

## API

See the discovery document at `GET /api/v1` on a running server. Endpoints:

### `GET /api/v1/addresses`

Returns `{ name, generatedAt, scope, disclaimer, sourceUrl, keyId, fingerprint, publicKeyPem, document, counts: { entries: 8 } }`. `document` is the full signed document; `publicKeyPem` lets a caller verify the signature itself. Public and CORS-enabled.

### `GET /api/v1/addresses/{address}`

Returns:

```json
{
  "address": "GDIENN…JCCS",
  "verdict": "known-core-account",
  "entries": [ { "address": "GDIENN…JCCS", "metal": "KAU", "role": "emission", "label": "Emission account",
                 "summary": "Kinesis Gold (KAU) · Source of native KAU/KAG mints in the published circulation rule.",
                 "warning": "Protocol mint account — not a personal deposit address. Do not send funds here expecting a credit." } ],
  "notice": "This is a known Kinesis protocol account, derived from the pinned core accounts. It is not a personal deposit address.",
  "registry": { "name": "…", "generatedAt": "…", "scope": "…", "disclaimer": "…", "keyId": "registry-key-…", "fingerprint": "…", "verified": true }
}
```

Unknown valid address → `verdict: "not-in-registry"`, `entries: []`, explanatory notice. Invalid public key or secret-shaped input → HTTP 400 with `{ "error": { "code": "invalid_request", "message": "…" } }`; the secret-shaped message never includes the input. CORS is enabled for both routes and their `OPTIONS` preflight.

## Zero-dependency SDK

[`sdk/kinesis-address-registry.mjs`](../sdk/kinesis-address-registry.mjs) (Node 18+; only `node:crypto`):

```js
import { readFileSync } from 'node:fs';
import { loadRegistry, lookup } from './sdk/kinesis-address-registry.mjs';

const publicKey = readFileSync('registry/registry-public-key.pem', 'utf8'); // pin out-of-band
const { payload } = await loadRegistry('http://127.0.0.1:4173/api/v1/addresses', publicKey);
const result = lookup(payload, 'GDIENNQ3BXCTB74ZYCQAGXCY7KTGFBZGHRMUVF3ZLIW6SMAZIGX2JCCS');
// result.verdict === 'known-core-account'
```

The SDK canonicalises with the same algorithm, verifies the detached signature and the key ID, and returns the payload. It accepts the API wrapper or a bare signed document. Pass the public key from a separate trusted channel, not from the fetched body. `lookup` does not validate StrKey syntax; validate addresses in your wallet/UI layer (the web tool uses `classifyAddressInput`/`normalizePublicKey` from `src/domain/strkey.ts`).

CLI equivalents:

```powershell
npm run registry:verify
npm run registry:lookup -- GDIENNQ3BXCTB74ZYCQAGXCY7KTGFBZGHRMUVF3ZLIW6SMAZIGX2JCCS
```

## Security notes

- No cookies, analytics, wallet connection, or storage of lookups. The lookup GET appears in server access logs only if you enable request logging (the stock server does not log reads).
- If a user pastes an `S…` key, the browser never sends it. Treat any secret pasted elsewhere as compromised and revoke it in KMS; this tool cannot and does not want to derive anything from it.
- The registry signature is integrity for this list, not proof of Kinesis endorsement. Display the key ID/fingerprint so users can pin it.
- A registry hit is **not** payment approval. Protocol accounts (Root/Emission/Hot Wallet/Fee Pool) should not receive customer deposits. Other legitimate Kinesis addresses are not listed.
- The server holds only the public key at runtime; the private signing key stays in `.signal/` locally and never ships in the bundle, image, or repository.

## Tests

`tests/address-registry.test.ts` (8 tests) covers StrKey validation, deterministic payload building, signature verification and tampering/wrong-key/non-pinned-entry rejection, the committed registry against its pinned key, known/unknown/invalid/secret-shaped lookups (including “no echo”), the SDK, and the **WebCrypto browser verification path** used by the static build (valid signature, fingerprint/keyId checks, tampered payload/wrong fingerprint/malformed algorithm rejected, in-browser lookups). API tests live in `tests/backing.test.ts` and check CORS, lookup responses and the 503-without-registry case. The browser smoke additionally ran the static build with no API server: in-browser signature verification, known and unknown lookups, permalink update, local secret refusal, zero `/api/` requests and no 390 px overflow.
