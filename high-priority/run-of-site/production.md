# Production notes

How [Run of Site](README.md) gets made: the order of work, the budget, the risks, and what the owner decides before anything is generated.

## Order of work

1. **Approve** the plan and the decisions at the end of this page.
2. **Capture** every page ([Claude prompt 1](prompts/claude.md#1-capture-every-page)). Pick replacements for any shot page that is not working.
3. **Grey-box film.** The whole 90 seconds with real pages, plain materials and sound. Judge speed and story here, while changes cost nothing.
4. **Bake-off.** The same 5-second foundry shot on Seedance, Kling and Omni, scored on the sheet in [finishing.md](prompts/finishing.md#bake-off-scorecard). The winner gets the long plates.
5. **Plates,** cheap drafts first, then finals.
6. **Composite,** then critique rounds with Gemini 4 Neon and a human watching at full speed with sound.
7. **Vertical, loop and teasers,** then posting, which is an owner action.

## Cost

Runway's API serves Seedance 2.5, Kling 4.0, Omni 1.2 and Aleph 2.0 on one key at $0.01 per credit, so one account covers every video model here. Going direct to each vendor also works.

| Item | Basis | Estimate |
| --- | --- | --- |
| Seedance plates | 55 s of film, 3 drafts at 480p and 2 finals at 1080p, with blockout input | $162 |
| Kling plates | 24 s, 3 drafts at 720p and 2 finals at 1080p, with blockout input on P3 and P10 | $26 |
| Omni plates | 25 s, 4 drafts at 720p and 2 finals at 1080p | $12 |
| Aleph finishing pass | 90 s, optional | $25 |
| **Total** | | **about $225** |

Set a hard cap of $300 to cover the bake-off, stills, critique calls and retakes. Rates are from [Runway's price list](https://docs.dev.runwayml.com/guides/pricing/) on 2026-12-15. Kling is priced without its launch discount, which ended in November. Recheck before paying.

## What could spoil it

| Risk | Plan |
| --- | --- |
| **Live boards may be stale.** The site moved to a new server this month and some background services are still being reconnected ([open items](../../docs/ops/oracle-production.md#open-items)). Pages respond, but a live board could look empty on camera | Capture acts 1 to 5 first. Film the live boards in acts 6 to 8 after those services return. Never fill an empty board with made-up data |
| **A line on screen is not true.** "Give it a wallet" and "Keep the last word" depend on the wallet service | Test both flows on the day of the final render. Cut the line if the flow fails |
| **Other projects and partner brands on screen.** Some pages name other crypto projects or carry partner marks | Those pages appear only as tiles, never as a shot, in a plate or in copy. `/play`, `/x402` and the live boards can show them too, so frame those shots on our own content |
| **Private data in captures** | Use the QA account. Check every signed-in shot for emails, keys and balances |
| **Wrong sign language** | The signing shot uses only our real avatar renderer. Never ask a video model to sign. Have a fluent signer check it |
| **AI labels** | Omni output carries a SynthID watermark. Turn on the AI-content label where a platform asks for it |
| **Cloud Shell** | It reboots often and its home disk is full. Render somewhere with a persistent disk. Every frame stands alone, so a stopped render resumes |

## Decisions for the owner

| Decision | Recommendation |
| --- | --- |
| Concept and title | Approve "Run of Site" |
| Paid account | One Runway API account with a $300 cap. Repo rules require approval before adding a paid API |
| Live-data pages | Wait for wallets and scheduled jobs, rather than film stale boards |
| The runner | Mannequin, then Michelle, for continuity with the two earlier films |
| Other crypto projects | Tiles only, as above |
