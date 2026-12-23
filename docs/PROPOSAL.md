# Handoff proposal — “Circulation — Verify”

**Status:** draft, not posted or sent. This file is for the owner to edit, add a public demo/repository URL, and share with Uchiki / the Kinesis team.

## 1. One-line position

The Explorer already publishes the current supply answer. Add a read-only **“Verify circulation”** view that shows the answer's history, its event-level audit trail, and an independent bottom-up match check — without presenting duplicate current totals as a new feature.

## 2. What is already in the live Explorer

Observed on 23 December 2026:

- current Minted, Redeemed and Total Circulation for KAU and KAG;
- the formula in words (Emission → non-Root, minus Hot Wallet → Emission/Root);
- a clickable well-known-accounts list;
- an “As of ledger number …” reference and automatic refresh.

So this project deliberately does **not** claim to add a new supply figure. Its value is the evidence around the figure.

## 3. What the prototype adds

| Gap in the current Explorer UI | Proposed addition |
|---|---|
| Only the latest snapshot is displayed | Quick October 2026 audit snapshots plus any historical ledger input |
| `/ledger/{sequence}` history is not exposed in the UI | Load any official audit ledger, between-events ledger or daily historical row |
| Horizon's answer has no derivation shown | Independent replay from every raw successful operation, with explicit Match / Match / official-only states |
| Current UI formats to four decimals | Four decimals by default, one-click seven-decimal precision |
| Generic transaction feed, not accounting events | Reconciliation table with each qualifying mint/redemption, ledger, UTC timestamp, amount, running Minted, Redeemed and Circulation |
| The formula is explanatory text | Method panel listing the pinned four core accounts, exact rule, data sources, and the accounting-vs-physical boundary |
| No direct history browsing | Full official daily history table with a “Check” action for each row |

Working prototype: this repository. Screenshots are in [screenshots](screenshots). Reproducible evidence for the October 2026 audit and latest anchors is in [VERIFICATION.md](VERIFICATION.md).

## 4. Forum reply to Uchiki

The ready-to-post reply, placeholder checklist and attachment guidance are in [FORUM_REPLY_UCHIKI.md](FORUM_REPLY_UCHIKI.md).

## 5. Issue / change proposal for the Kinesis Explorer team

### Title

Add a read-only “Circulation — Verify” route for historical snapshots and independent reconciliation

### Problem

The current Circulation panel answers “what is circulation now?” It does not let an auditor answer “which operations produced this answer at ledger N, and does it agree with Horizon's stored snapshot?” The official API already exposes historical snapshots, so the missing piece is presentation and an independently derived cross-check, not another ingestion pipeline.

### Proposed first release

1. Add a top-level route (suggestion `/circulation/verify`) to the current Vite/React/Bulma Explorer, wrapped by the existing shell. No wallet connection.
2. Reuse the accompanying page/components and design tokens: white `.box` panels, `.title.is-5` hierarchy, `.table.is-fullwidth`, navy `#0d1d2c`.
3. Call the official origin endpoints directly:
   - `GET /coin_in_circulation` — latest daily records;
   - `GET /coin_in_circulation/ledger/{sequence}` — state after the last qualifying event at or before the ledger;
   - `GET /coin_in_circulation?from=…` — daily history.
4. Ship a compact proof JSON produced by the raw-operation reproducer. Show an explicit match only when the just-read official snapshot's event ledger exists in that proof and all amounts/timestamp equal at seven decimals. If new supply has occurred since generation, show “Official snapshot only” and retain proof for older anchors.
5. Link from the existing Circulation panel: `Verify / history →`.

The final front end is deliberately standalone in this repository so it can be lifted into the Explorer's current codebase rather than forking the older public React/Parcel repository.

### Event-level trail options

The existing Go rollup already ingests `kinesis_ledger_ops_rollup` rows (mint/redemption, operation type, source, destination, amount, ledger, timestamp, transaction ordering). A native Kinesis version can expose a paginated read-only route over that table, for example `GET /circulation/events?beforeLedger=…&limit=…` or an equivalent, enabling the reconciliation table for any historical ledger and removing the bundled-recent-window limit. For the community build, the CLI exports the full event CSV and embeds the last N events per anchor in the proof bundle.

Optional later work:

- a scheduled job (or self-hosted Horizon) producing proof JSON and checking for divergence, with an alert;
- cross-node comparison between the two official nodes or a community watcher;
- a diagnostic count for legacy-style account merges;
- explicit handling of any future non-native or merge operations involving core accounts.

### Acceptance criteria

- [ ] `npm run typecheck`, `npm test`, `npm run build` pass in the current Explorer monorepo.
- [ ] KAU/KAG audit snapshots and a fresh latest snapshot match Horizon at seven decimals; network errors and pre-history ledgers do not render as zero.
- [ ] A deliberately altered proof shows both Horizon and independent values prominently (the mismatch state is exercised by tests).
- [ ] Full-precision toggle updates displayed values without changing stored arithmetic.
- [ ] Metal switch, audit shortcut, custom ledger and historical row selection keep ledger/timestamp semantics clear (“last qualifying event at or before”).
- [ ] No wallet, cookies, analytics, credentials or writes; endpoints are GET only.
- [ ] Desktop and mobile screenshots are checked against the Explorer's header/shell and theme.
- [ ] Data-source and verification limits are visible in the page (“not a physical bullion audit”).
- [ ] If hosted outside `explorer.kinesis.money`, a narrow same-origin read-only proxy or an explicit CORS change is in place before launch.

## 6. Suggested shipping sequence

1. **Review prototype** — owner and Uchiki/Kinesis read the [verification record](VERIFICATION.md) and test the local demo.
2. **Publish the standalone reference** — neutral repository name such as `kinesis-circulation-verifier`, MIT licence, README with verified date/exact figures and the limit that it is not affiliated/endorsed.
3. **Community preview** — deploy the included Node static build + allow-listed read-only proxy (or a Kinesis-hosted preview). Put a live URL and screenshots in the forum reply / audit thread.
4. **Offer the patch** — take the page and shared TypeScript core into the live Explorer codebase; reuse existing header assets and replace the neutral wordmark. Host direct on the Explorer origin, so no new backend is needed for the MVP.
5. **Adopt operationally** — add the events/rollup read endpoint if Kinesis wants arbitrary live event pagination; schedule the verifier and retain its proof output as a regression artifact.

## 7. What to say about independence

Suggested wording for repository/forum:

> Circulation Verifier is an independent, read-only project and is not affiliated with or endorsed by Kinesis. It checks the accounting identity defined in Kinesis Horizon's source: native mints from Emission minus native redemptions to Emission/Root, excluding Root and Fee Pool as specified. It does not verify physical bullion backing, external ownership of addresses, or the Bureau Veritas audit. Figures reproduced here are for the stated ledgers and timestamps only.

## 8. Files a reviewer should open first

- [README.md](../README.md) — what it is, screenshots, how to run.
- [VERIFICATION.md](VERIFICATION.md) — exact figures, counts, hashes, limitations.
- [src/domain/classify.ts](../src/domain/classify.ts) — the rule, isolated and tested.
- [src/domain/ledger.ts](../src/domain/ledger.ts) — exact accumulation and ledger snapshots.
- [scripts/recompute.ts](../scripts/recompute.ts) — independent reproducer.
- [src/components/SummaryPanel.tsx](../src/components/SummaryPanel.tsx) — matched/mismatch/official-only states.
