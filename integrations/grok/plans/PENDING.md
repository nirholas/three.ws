# Pending owner steps: index (xAI / X / Grok builds)

Tell Claude **"done: <ID>"** with anything the step produced. Claude ticks it in that repo's PENDING.md
and updates its README/LEDGER. Full checklists: [pending/](pending/). The same lists sit in each repo's PENDING.md.

| Repo | Checklist |
|---|---|
| 01 prompt-to-3d-animation (P3A) | [pending/prompt-to-3d-animation.md](pending/prompt-to-3d-animation.md) |
| 02 photo-to-printable-part (PTP) | [pending/photo-to-printable-part.md](pending/photo-to-printable-part.md) |
| 03 three-ws-3d-toolkit (TK) | [pending/three-ws-3d-toolkit.md](pending/three-ws-3d-toolkit.md) |
| 04 three-ws-video-to-motion (V2M) | [pending/three-ws-video-to-motion.md](pending/three-ws-video-to-motion.md) |
| 05 xchat-forge (XCF) | [pending/xchat-forge.md](pending/xchat-forge.md) |
| 06 x-playground-xchat (XPG) | [pending/x-playground-xchat.md](pending/x-playground-xchat.md) |
| 08 xai-sdk-work (SDK, SDK-1 done 12-19: branches signed) | [pending/xai-sdk-work.md](pending/xai-sdk-work.md) |
| 09 grok-bot-3d-studio (STU) | [pending/grok-bot-3d-studio.md](pending/grok-bot-3d-studio.md) |
| three.ws iOS app (IOS): build Mac + Grok Build agents + App Store | [pending/ios-app.md](pending/ios-app.md) |
| sperax (SPX) | SPX-1: live check of Grok web/X search citations with an xAI key |
| three.ws on Grokipedia (GKP) | GKP-1: sign in at https://grokipedia.com/suggest?q=three.ws and submit the brief in [docs/grokipedia.md](../../../docs/grokipedia.md#the-suggestion-paste-ready); reply "done: GKP-1" with the article URL once live |

## Status (2026-12-19)

- SDK-1 done: the 5 xai-sdk-python branches are signed and Verified. The 4 PRs (py-03, py-05, py-02, py-01) are ready; py-04 is held, because no current model returns logprobs.
- Live runs in progress on the owner's xAI key, each with a hard cap: TK $2, PTP $10, P3A $15, XCF $15, V2M $3, STU $5.
- Going public = one clean single-commit release per repo (no ledgers, pending lists, drafts or pitches), with the full history kept in a private backup. Check first with `scripts/public-dryrun.sh <repo>`.
- forge-xchat is archived (superseded by xchat-forge).

## By account (do once, unlocks many)

- **xAI API key** (on the build box since 2026-12-19): P3A-1, PTP-1, XCF-2, TK (Grok Build run), SPX-1
- ~~GitHub signing key~~: SDK-1 done 2026-12-19
- **X developer portal** (https://developer.x.com): XCF-1 (app bearer)
- **X CLA**: XPG-1
- **xAI account sign-in on grokipedia.com**: GKP-1
- **Grok Bot** (create bots): V2M-5, STU-3
- **grok-bot.directory / grok-build.directory / Cursor Marketplace**: V2M-4/6/7, STU-5/6, TK
- **Cloudflare**: V2M-2
- **fal** (https://fal.ai/dashboard/keys): XCF-3
- **Cookbook maintainers' go-ahead** gates P3A-5/6 and PTP-6
- **Apple Developer Program (organization)**: IOS-1, then IOS-6 to IOS-9

## Claude can do these on your word

Make repos public · Oracle deploys (V2M-1, XCF-6, TK) · STU-1 cron · fork + push for XPG-2
