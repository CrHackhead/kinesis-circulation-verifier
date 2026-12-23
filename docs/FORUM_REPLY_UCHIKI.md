# Forum reply to Uchiki — ready to post

**Where:** reply in Uchiki's thread [“How you can validate Circulation from the Kinesis blockchains”](https://forum.kinesis.money/t/how-you-can-validate-circulation-from-the-kinesis-blockchains/2079).

**Before posting:**

- Replace `{{DEMO_URL}}` and `{{SOURCE_URL}}` with public URLs. Do not use `127.0.0.1` or a local file path. If you have not published yet, delete that sentence. A screenshot post asking for a sanity check is fine without a demo link.
- Upload the two screenshots listed under “What to attach” through the forum's uploader so they appear inline. Do not post local file paths or link to this workspace.
- Do not lead with a ZIP or the full event exports. Prefer a repo/release link. The full handoff archive is 14.8 MB and may hit forum upload limits.
- The reply is ready in Uchiki's language (English). Check it in Preview before posting.

---

Hi Uchiki,

Your step-by-step validation guide was the starting point for a small read-only prototype I have been testing. I wanted to make the accounting inspectable without replacing the Explorer's current supply display.

The prototype walks the official KAU and KAG Horizon operation history in ledger order, applies the published rule in integer stroops, and compares the result with Horizon's `/coin_in_circulation/ledger/{sequence}` response. No Horizon circulation total is used as an input.

At the 23 December 2026 run it reproduced the October 2026 audit ledgers exactly:

- **KAU at ledger 46,115,280:** 134,016,199.8726000 − 131,277,569.7802000 = **2,738,630.0924000 KAU**
- **KAG at ledger 46,138,190:** 10,708,075.6627000 − 7,035,935.2151000 = **3,672,140.4476000 KAG**

The full scan processed 369,176 successful KAU operations (178,677 qualifying mint/redemption events) and 50,898 KAG operations (10,593 events). Both audit snapshots and the latest qualifying snapshots then matched Horizon at all seven decimals. No qualifying merge cases appeared.

The Explorer already shows the latest totals, so this is not meant to duplicate it. What it adds is a “Verify circulation” view for the things that currently require a spreadsheet: historical ledger lookup, a recent window of qualifying events with running Minted / Redeemed / Circulation totals, full seven-decimal display, the pinned core accounts, and a clear independent match/mismatch status. A ledger without a bundled raw-operation proof says “Official snapshot only” rather than implying it was independently recomputed.

Two limits are stated in the page: this verifies Kinesis's published accounting rule, not that every non-core address is external or that vaulted metal matches supply; and it follows the current rollup rule, which does not count account merges (no qualifying merges occurred in this history).

The two screenshots show the October 2026 KAU snapshot and the method/accounts view. {{DEMO_URL_AND_SOURCE_LINKS}}

I am treating this as a prototype and would really value your sanity check: does this agree with your understanding of the calculation, and would a “Verify circulation” link from the Explorer's Circulation panel be useful to the Kinesis team? I am happy to hand over the code for review or integration.

Thanks,
[your name]

---

## Link sentence — choose ONE before posting

**If you have public URLs:**

The prototype is read-only. Live demo: [{{DEMO_URL}}]({{DEMO_URL}}) · Source: [{{SOURCE_URL}}]({{SOURCE_URL}})

**If you have only a repository URL:**

Source code and screenshots: [{{SOURCE_URL}}]({{SOURCE_URL}})

**If you have no public link yet (delete the placeholder sentence entirely):**

The two screenshots show the October 2026 KAU snapshot and the method/accounts view.

Do not leave `{{DEMO_URL}}`, `{{SOURCE_URL}}`, `{{DEMO_URL_AND_SOURCE_LINKS}}`, or `[your name]` in the posted reply.

## What to attach

Attach these two PNGs directly to the post using the forum uploader. They are small, readable at desktop width, and already include the important evidence in the image itself.

1. **[desktop-audit.png](screenshots/desktop-audit.png)** — the October 2026 KAU summary, independent match badge, proof metadata and recent reconciliation events with running totals. This is the main attachment.
2. **[desktop-method.png](screenshots/desktop-method.png)** — the accounting rule, pinned core accounts, scope caveat and official source links.

Optional third image, only if you want to show the history feature immediately:

- **[desktop-history.png](screenshots/desktop-history.png)** — the full official daily history table with the audit row marked as viewing.

Do **not** attach by default:

- `kinesis-circulation-verifier-0.1.0.zip` (14.8 MB) — likely over a typical forum upload limit and more than Uchiki needs for a first read. Prefer a tagged release/repository link.
- `artifacts/events-kau.csv.gz` / `events-kag.csv.gz` — large full-history exports, unnecessary for the first post. Point to a release asset if someone asks for the raw event list.
- `artifacts/recompute-*.json` or `public/evidence/*.json` — useful if Uchiki wants to verify the numbers directly, but better linked from the repository than dumped into the post.
- Your local HTML files or a ZIP of this workspace.

If you have nowhere to publish the source yet, post the text without the link sentence and the two screenshots; offer to share the code when Uchiki replies. Avoid uploading a big archive just to have an attachment.

## Suggested first follow-up, only if asked for the raw evidence

> The machine-readable report is in the repository under `public/evidence/` (one small JSON per metal), with the full raw-operation reproducer in `scripts/recompute.ts`. The full event exports are in `artifacts/` as gzip CSVs. The exact checksums and counts are in `docs/VERIFICATION.md`. The independent replay took about 28 minutes for KAU and 37 seconds for KAG because it reads every raw operation from the official nodes; the webpage itself only reads the compact proof bundle and Horizon snapshots.

## Tone and accuracy notes

- Lead with Uchiki's method; this is an independent implementation and cross-check, not a correction of their guide.
- Say “current rollup” when mentioning merges — the older SQL view also considered `account_merge`; that is already documented in the repository. Do not bring it up in the first forum post unless asked.
- The figures are historical (audit ledgers) or as of the 23 December 2026 run (latest snapshots). Do not describe them as permanently current.
- Keep the “prototype / would value a sanity check” framing; the project is independent and not affiliated with or endorsed by Kinesis.
