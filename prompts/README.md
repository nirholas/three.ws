# prompts/

Internal work-order documents for Claude agents: self-contained prompts, each written to be pasted
into a fresh Claude Code chat and executed to 100% without further input. These are operator
documents, not a product surface. Nothing here ships to users.

**Everything an agent can still finish lives in one folder: [incomplete/](incomplete/).** Open a
work order there, paste it, run it. That folder is the whole agent queue (it was `finish/` until
2026-12-04, when the [queue audit](finish/_context/queue-audit-2026-12-04.md) moved every partial
and not-started order into it; `finish/` now holds only the shared `_context/` files). Orders whose code is
finished and that wait only on an owner step (a deploy, a key, a spend, a listing, a decision)
live in [awaiting-owner/](awaiting-owner/) since 2026-11-27. Nothing outstanding is filed
anywhere else.

**The filenames are the running order.** Since 2026-09-07 every order is numbered by priority,
so sorting the folder by name gives you the sequence to work through: open the first file, run
it, open the next. As of 2026-10-25 the live ranges are
`067` to `095` (`best3d-` and `partners-`), `401` to `499` (written by the evolve scout lane,
[../docs/ops/evolve.md](../docs/ops/evolve.md), which also runs this queue unattended), `506`
to `549` (`integrate-`), `605` to `627` (`beat-`), and `902` and up (blocked on an owner action,
so read one before you start it). A retired order moves to [archive/](archive/) and its number is left as a gap, so a
link to a numbered order keeps pointing at the same work.

**Why the order is what it is: [RUN-ORDER.md](RUN-ORDER.md).** It ranks the queue into tiers
against live production measurements. The numbers carry the sequence; that file carries the
reasoning, and it is the one to re-derive when the measurements change.

Campaign indexes, briefs, runbooks and progress logs are not tasks and live in
[finish/_context/](finish/_context/), unnumbered, so they are never opened as the next thing to
run. Read the one your order names.

## Layout

| Path | What it holds |
|---|---|
| [incomplete/](incomplete/) | Every open work order, flat, one file each. The filename is `<campaign>-<order>.md`, so `911-okx-ai-08-forge-relisting.md` is the relisting order of the OKX.AI campaign. Sorting the directory groups each campaign together. A campaign's index (`<campaign>-00-INDEX.md`, `-00-CONTEXT.md`, `-README.md`) and its handoff log (`<campaign>-PROGRESS.md`) live in [finish/_context/](finish/_context/) under the same prefix. `scripts/work-orders.mjs` and the evolve loop read this folder as the queue. |
| [awaiting-owner/](awaiting-owner/) | Work orders whose code, tests and docs are committed and whose only remaining step is the owner's. Moved out of the queue by the [2026-11-27 queue audit](finish/_context/queue-audit-2026-11-27.md), which names each order's remaining step. An order goes to `archive/` once that step is done and its definition of done is verified, or back to `finish/` if agent work turns up. See [awaiting-owner/README.md](awaiting-owner/README.md). |
| [archive/](archive/) | Finished work orders, moved out of `incomplete/` (or `finish/` before 2026-12-04) or `awaiting-owner/` once every definition-of-done line was verified. Read-only record; never run one. See [archive/README.md](archive/README.md). |
| [masters/](masters/) | The nine reusable master prompts. They take a supplied TARGET instead of fixed tasks and never retire, so they are not part of the finish queue. |
| `<campaign>/_generated/`, `okx-ai/assets/`, `okx-ai/e2e-evidence/` | Machine-written evidence (JSON captures, screenshots, transcripts) produced by scripts. These stayed at their original paths because scripts read and write them by hardcoded path; see **Runtime consumption** below. |
| [bnb-chain/](bnb-chain/), [robinhood-chain/](robinhood-chain/) | Two fully shipped campaigns kept as reference: their context and progress files carry adversarially-verified chain facts that other work still cites. No open orders. |

## Conventions

- A campaign's index or shared-facts file carries the facts every one of its orders needs. Each order names its index in its own opening lines; read it first.
- Orders keep their original numbering (`01-`, `02-`) after the campaign prefix when run order matters.
- `<campaign>-PROGRESS.md` is the cross-chat handoff log: the only memory between sessions. Agents append to it when they finish. When it nears the size limit below, `node scripts/split-progress-log.mjs <log>` moves its oldest entries verbatim into `<campaign>-PROGRESS-archive-N.md` parts; keep appending to the same path.
- **Every `prompts/**/*.md` file stays under 50,000 characters**, the prompt paste limit. `npm run check:rules` (and the pre-push hook) fails any changed file over it. A work order references long source docs by repo path instead of inlining them; a big table or log is split into linked parts.
- **A finished order is archived**: `git mv` it to [archive/](archive/) in its own closing commit, only after every line of its definition of done is verified, and repoint inbound links. `incomplete/` shrinking is the progress ledger; `archive/` is the record of what shipped. Orders retired before 2026-11-06 were deleted and live only in git history.

## The work-order standard (every open work order follows it)

A work order is a paste-and-run document. Pasting the whole file into a fresh Claude Code chat
in this repo must be enough for an agent to finish the job without asking the owner anything.
Each one carries, in this order:

1. **A how-to-run line**: paste this file, or name its path.
2. **A binding operating clause**: finish 100%, never end with a question or an unexecuted plan,
   plus the CLAUDE.md hard rules that bite most often (no mocks, no TODOs, no em-dash, explicit-path
   commits, deploys and pushes are owner-gated).
3. **Step 0, re-derive the current state**, with the exact commands. This is the load-bearing
   part: a work order's own status claims rot within weeks, so the agent measures first and
   skips whatever already shipped. Never trust a status line, including the ones in these files.
4. **Tasks** with real file paths, real endpoints and real commands.
5. **A definition of done** whose every line is mechanically checkable.
6. **A "never blocked" table** pre-answering the blockers that have historically stalled this
   work, so the answer is in the file instead of in the owner's inbox.
7. **A report format**, so the session ends with evidence rather than a recap.

The only interruptions a work order may contain are the CLAUDE.md stop-and-ask gates: spending
real funds, an irreversible on-chain write, a push or production deploy, a commit that
references a crypto project other than `$THREE`, and destroying unrecoverable data. Where one is
unavoidable, the work order batches every human touchpoint into a single message and does
everything else around it.

## The queue

Every campaign with open work, and what its files under [incomplete/](incomplete/) cover. Counts are the
state measured on 2026-10-25 (82 open orders across six active campaigns plus the evolve-lane
`auto-` orders and six standalone closeouts), plus the 149 `plan-` orders filed 2026-11-03; trust the directory, never this table. For the
order to run them in, see [RUN-ORDER.md](RUN-ORDER.md).

| Prefix | What it is |
|---|---|
| `auto-` (`401` to `436`) | Written by the evolve scout lane ([../docs/ops/evolve.md](../docs/ops/evolve.md)) from dated measurements, runnable with no gate. Four open: [restore a green `test:core`](finish/401-auto-restore-green-vitest.md) (52 failing files, 108 failing tests), [drain the docs-freshness backlog](finish/403-auto-drain-docs-freshness.md) (127 docs describing code that moved), [fix the `account_link_codes` table-name collision](finish/433-auto-fix-account-link-codes-schema-collision.md) breaking every phone/desktop/CLI/Telegram account-link call in production, [give `/api/social/sentiment-pulse` a last-known-good fallback](finish/435-auto-sentiment-pulse-lkg-fallback.md), and [decouple the forge-finalize TTL reap from its live poll](finish/436-auto-forge-finalize-ttl-reap-decoupling.md) (780 `forge_creations` rows stuck in `generating`, 96% of the last 24h never finished). |
| `backlog-` | The open backlog, two items: [x402 settle runway](awaiting-owner/902-backlog-01-x402-settle-runway.md) (code half done; needs the sponsor-wallet funding in `production-100-OWNER-ACTIONS.md` row 2) and [the OKX chat-bot always-on fix](awaiting-owner/907-backlog-08-okx-chat-bot-always-on.md). |
| `beat-` | Closing the gaps found in the 2026-10-09 survey of open-source crypto and agent repositories. 12 open, runnable, on-chain steps devnet/simulation only: `605`, `606`, `610`, `614`, `615`, `616`, `619`, `621`, `622`, `623`, `626`, `627` (on-chain allowance budgets, a burner wallet with owner confirmation, the hire-escrow evaluator and disputes, the orders engine with ratcheting exits, perps venues, Solana prediction markets in shadow mode, token due diligence and a funding graph, agent CLI automation and HTML reports, Solana agent registry registration, a skill supply-chain scanner, a metered OpenAI-compatible router, and launch-fee/holder-reward features). Context: [finish/_context/beat-00-CONTEXT.md](finish/_context/beat-00-CONTEXT.md). |
| `best3d-` | Closing the gaps found by the 2026-10-09 sweep of open-source and commercial 3D ([docs/research/3d-landscape-2026-10.md](../docs/research/3d-landscape-2026-10.md)). 10 open: `067`, `068`, `069`, `070`, `074`, `081` runnable (TRELLIS.2 default lane, Pixal3D multi-view, non-humanoid rigging, editable parts, the WebGPU TSL path, splat parity) plus `932` to `935` owner-gated (pricing preview and pay-to-keep, SAM 3D Objects, the orphaned-avatar campaign, engine store publishing). Shared facts: [finish/_context/best3d-00-CONTEXT.md](finish/_context/best3d-00-CONTEXT.md). |
| `forge-hardening-` (`101` to `187`) | Making Forge as strong as possible ahead of the NVIDIA Accelerated Apps Catalog listing (filed 2026-11-26, from live production testing that day). 87 independent orders, one task each, that can all run at once, each with its own dev port (4101 to 4187): the reference-image step and its provider ladder, honest throttle and error messages, every 3D lane that is not the working one, every tool (rig, motion, remesh, stylize, segment, texture, exports, print, AR, share), every surface (Studio, MCP, the developer API, the ChatGPT clone), then accessibility, mobile, speed, security, content safety, operations and deploy readiness. Every order inlines the protected-lanes rule ([../docs/ops/forge-protected-lanes.md](../docs/ops/forge-protected-lanes.md)): the working lane is never changed. Index, wave plan and owner actions: [finish/_context/forge-hardening-00-INDEX.md](finish/_context/forge-hardening-00-INDEX.md). |
| `grok-fix-` (`451` to `458`) | Fixing what the 2026-11-27 xAI takedown request and the first live xAI key run found (filed 2026-11-27). Run 451, 454, 456, 457 and 458 at once (independent, one task each): deploy the tool-schema fix that took every three.ws tool offline for Grok and prove it live (451, running it is the deploy approval), one schema-portability gate across every MCP server (454), the Grok columns of the LLM eval (456) and of the reference-image eval (457), and all six Grok examples plus a Grok Build model turn passing live (458). Then run 452 last: it assembles the repost thread (the original thread minus the co-marketing clause, plus the new Grok posts) from their results. 453 and 455 were withdrawn on 2026-11-27 by the owner's decision to keep the rest of the original thread. The xAI key is read from `~/.config/three-ws/xai-local.key`, never from the repo. Orders that need GCP or the database name the one `gcloud auth login` line if the tokens are still expired. Map: [finish/_context/grok-fix-00-CONTEXT.md](finish/_context/grok-fix-00-CONTEXT.md). |
| `grok-world-` (`001`) | Grok Voice builds a 3D world around its own avatar while the visitor talks (filed 2026-12-18, owner focus on Grok / SpaceXSI). One order: [001](awaiting-owner/001-grok-world-01-talk-a-world.md), built and proven 2026-12-19; the deploy and the launch clip are owner steps. Log: [finish/_context/grok-world-PROGRESS.md](finish/_context/grok-world-PROGRESS.md). |
| `studio-` (`002` to `065`) | One order per open row of [docs/3d-studio-roadmap.md](../docs/3d-studio-roadmap.md), the full 3D studio map, plus its Grok build-queue items (filed 2026-12-18). 64 independent orders, one task each, safe to run all at once (dev port 5000 plus the order number). Numbered by phase: `002` to `021` Now (including Grok lip sync `019`, the Grok critique loop `020` and the full-install Forge suite run `021`), `022` to `052` Next, `053` to `065` Later. Shared pieces (scene components, inspector, VR, behaviors, workflow store) are named at fixed paths so whichever order runs first builds them. Log: [finish/_context/studio-PROGRESS.md](finish/_context/studio-PROGRESS.md). |
| `coinbase-` (`550` to `570`) | One order per buildable item of [docs/partners/coinbase-todo.md](../docs/partners/coinbase-todo.md) (filed 2026-12-18): Wallet MCP listing and plugin draft, Agent Tab (tests, server, billing hook, signing button, Sepolia run, demo), the meeting brief and asks, the Priority 4 products, and a recurring watch-list check (`570`, never archived). Independent; shared contracts in [finish/_context/coinbase-00-CONTEXT.md](finish/_context/coinbase-00-CONTEXT.md). Log: [finish/_context/coinbase-PROGRESS.md](finish/_context/coinbase-PROGRESS.md). |
| `x402-sdk-` (`628` to `634`) | The runnable follow-ups of [docs/ops/x402-sdk-upgrade-2026-12.md](../docs/ops/x402-sdk-upgrade-2026-12.md) (filed 2026-12-18): hood-api mirror port to v2, its paid leg on Base Sepolia and CDP mainnet check, the root suite on a full install, the metaplex range decision, the 2.35 bump (ends cleanly until 2.35 is published) and the `@x402/base` evaluation. Log: [finish/_context/x402-sdk-PROGRESS.md](finish/_context/x402-sdk-PROGRESS.md). |
| `owner-` (`986` to `995`) | Owner runbooks in [awaiting-owner/](awaiting-owner/) (filed 2026-12-18): pasting one is the owner's approval for exactly the action in its title. Deploy main with pending migrations (`986`), redeploy the x402 facilitator (`987`), npm and Marketplace publishes (`988` to `991`), the Coinbase Wallet MCP test spend and plugin PR (`992`, `993`), awesome-list PRs (`994`), one GitHub issue per studio Now row (`995`). |
| `grok-startups-` (`871` to `886`) | Building on three.ws's admission to xAI's Grok for Startups program (filed 2026-11-20). All 16 orders archived on 2026-11-21 with every agent-side line verified; what remains (the xAI key, the deploy, public plugin repositories, marketplace submissions, the co-marketing email and posts) is tracked in [finish/_context/grok-OWNER-ACTIONS.md](finish/_context/grok-OWNER-ACTIONS.md). Map: [../docs/partners/xai-grok-startups-plan.md](../docs/partners/xai-grok-startups-plan.md). Shared facts: [finish/_context/grok-startups-00-CONTEXT.md](finish/_context/grok-startups-00-CONTEXT.md). |
| `insta360-` (`331` to `347`) | Letting people who shoot on Insta360 (and any 360 camera) turn their footage into 3D they own on three.ws (filed 2026-11-21, from [docs/research/insta360-360-capture-2026-11.md](../docs/research/insta360-360-capture-2026-11.md)). 17 orders: `331` to `346` are independent and can all run at once, each with its own dev port (3331 to 3346), joined only by the HTTP, CLI and file-format contract in the context file: a 360 photo as the avatar's world, a panorama depth worker and "step inside your 360 photo", the three `model-pano2splat` stages (raw `.insv` stitch, 360 rig camera solve, splat training with a flythrough video) and their GPU service, an 8 GiB resumable upload API, the capture job API, `/capture` 360 mode, 360 motion capture in the worker and the UI, the Blender extension, a Premiere Pro UXP panel, MCP tools and CLI, and the `/insta360` landing page. `347` runs last: end to end on real Insta360 footage, seams fixed, a one-command ship script and the campaign's single owner message. Context and contract: [finish/_context/insta360-00-CONTEXT.md](finish/_context/insta360-00-CONTEXT.md). |
| `integrate-` | Bringing the owner's other repositories into three.ws. 11 open, runnable: `506`, `512`, `530`, `534`, `536`, `539`, `540`, `544`, `545`, `548`, `549` (the pump.fun claims listener, the native-lane anti-snipe fee, MCP registry cleanup, news reader lanes, the $THREE-post impact tracker, coin intel signals, a memo/inscription reader, chains turnover, a 3D funder graph, Robinhood Chain launch venues, and the hookforge catalog). Context: [finish/_context/integrate-00-CONTEXT.md](finish/_context/integrate-00-CONTEXT.md). |
| `microsoft-` (`801` to `847`) | Building out the Microsoft partnership (801 to 825 filed 2026-11-11, 826 to 847 filed 2026-11-16). 47 independent orders that can all run at once, each with its own dev port (3101 to 3147): the `/microsoft` partner hub, Forge to PowerPoint, Teams Live Share review, Adaptive Card Universal Actions, Windows and Edge native app features, Minecraft Bedrock export, Office files as agent knowledge, a Power BI 3D visual, ONNX on-device photo prep, Entra sign-in and SCIM, a trust center, accessibility conformance, Copilot Chat tools in VS Code, Semantic Kernel and Agent Framework plugins, a .NET SDK, a Microsoft 365 Copilot connector, Power Platform certification and templates, a Phi brain lane, Florence-2 captions, the TRELLIS.2 lab, an internal partnership dashboard, Marketplace leads, Bing and IndexNow, a listing media kit, and the co-marketing and programs pack; then the enterprise distribution track: SaaS emulator E2E, one-command Azure provisioning, Microsoft billing self-service, SaaS free trials, an /enterprise procurement page, a Copilot declarative agent, Outlook and Microsoft 365 hosts, a Teams store preflight, responsible AI bot compliance, a SharePoint web part, the OneDrive picker, a winget CLI package, share to Teams and LinkedIn, a Microsoft 365 Certification evidence pack, the Defender for Cloud Apps catalog, the Entra app gallery, A2A for Copilot Studio and Foundry, PnP community samples, an IT admin deployment kit, an OData usage feed, Teams activity feed notifications, and agent approvals in Teams. Runnable; each order batches its owner steps into one message. Shared facts and parallel-run rules: [finish/_context/microsoft-00-CONTEXT.md](finish/_context/microsoft-00-CONTEXT.md). |
| `nvidia-` (`851` to `879`) | Turning the NVIDIA Inception membership into things NVIDIA can see and reshare (filed 2026-11-16). 29 independent orders (orders 870 to 879 added 2026-11-26) that can all run at once, each with its own dev port (3251 to 3279): a live lane-health and GPU benchmarks section on `/nvidia`, a Nemotron vision lane, a measured Nemotron embeddings migration, a revived NVIDIA reranker, a day-0 NIM adoption autopilot, NemoGuard guardrails on agent chat, an NVIDIA translation lane for i18n, NeMo Retriever PDF extraction for agent knowledge, a Cosmos Reason judge in the Forge quality gate, current Cosmos models on `/cosmos`, TensorRT on the busiest GPU worker, Triton serving for small models, Run:ai Model Streamer cold starts, validated OpenUSD and SimReady export, an Omniverse Kit extension, a conference-grade digital human demo, talking-avatar clip export, an NVIDIA Brev Launchable, Audio2Face-3D emotion on the face, our own reference-image engine, and the nine builds from [the showcase research](../docs/nvidia-showcase-research.md): a self-hosted Audio2Face-3D service from NVIDIA's open SDK, a Kimodo motion engine, a scene kit from one prompt, a NemoClaw and OpenShell integration, physics-checked SimReady exports, a 3D face for the Nemotron Voice Agent blueprint, a contest and event watch, an avatar that speaks one line in every supported language, and an open pack of simulation-ready props. Each leaves one measured number behind. Runnable; each order batches its owner steps into one message. Shared facts, the technology-claim rule and parallel-run rules: [finish/_context/nvidia-00-CONTEXT.md](finish/_context/nvidia-00-CONTEXT.md). |
| `realism-` (`887` to `899`) | Making avatars look and move like real people (filed 2026-11-21), from a licence-checked sweep of new open-source projects. 13 orders, each with its own dev port (4887 to 4899): a verified licence register and `/avatar-engines` entries, screen-space skin subsurface scattering on WebGL2 and on WebGPU, pore-level skin detail, eye parallax and limbal ring, anisotropic card hair, an MHR (Apache-2.0) avatar template, `RECON_TEMPLATE=mhr` on staging, a SAM 3D Body GPU worker (photo to MHR parameters), identity head and body shape fit in reconstruction, skinned splat avatars on Spark, a splat scan to avatar creator, and a final integration, measurement and owner-batch order. 894, 896 and 898 do their own prerequisite first if it has not landed. The only owner click is accepting the SAM License on Hugging Face, batched into 899 with push, deploy and flag flips. Shared facts, licence table and parallel-run rules: [finish/_context/realism-00-CONTEXT.md](finish/_context/realism-00-CONTEXT.md). |
| `okx-ai-` | Taking the three.ws 3D Studio listing (agent #2632) to approved status on OKX.AI. Three open orders, owner-gated: [the real-payment gauntlet](awaiting-owner/913-okx-ai-04-e2e-real-payment-test.md), [forge relisting](awaiting-owner/911-okx-ai-08-forge-relisting.md), and [the final audit and watch](awaiting-owner/914-okx-ai-07-final-audit-and-watch.md), plus a runbook. |
| `parity-` | Closing the gaps a teardown of a leading agent launchpad found ("Competitor X", [docs/research/competitor-teardown-2026-09.md](../docs/research/competitor-teardown-2026-09.md)). Seven open, owner-gated: `919` to `925` (shipping and publishing, a community skill registry, directory listings, a "why three.ws" page, a builder competition, pricing levers, and a mention-to-launch flow). Shared facts: [finish/_context/parity-00-CONTEXT.md](finish/_context/parity-00-CONTEXT.md). |
| `partners-` | Working the 2026-10-09 partner prospects list ([docs/partners/prospects.md](../docs/partners/prospects.md)). 13 open: `085`, `087`, `088`, `091` to `095` runnable (the Mixamo-clip animation library license, LiveKit and Pipecat avatar plugins, a Discord Activity, a Shopify product-media app, VRoid Hub import, agent-framework tool packages, site-builder embeds, the HACS package) plus `936` to `940` owner-gated (the Tripo reply and house key, sponsorships, third-party submissions, program applications, a Sketchfab re-tag). Shared facts: [finish/_context/partners-00-CONTEXT.md](finish/_context/partners-00-CONTEXT.md). |
| `plan-` | Every tracked markdown file in the repo (2969 on 2026-11-03) reviewed against the code, with all outstanding work turned into 149 self-contained orders that each carry a verbatim copy of their source docs (or, where that would push an order past the 50,000-character paste limit, a list of the source paths to read): `249` to `257` P0 (including the database storage cap, withdrawal idempotency, the $THREE gate failing open, and five orders for the 2026-11-06 meetup), `258` to `286` P1, `700` to `756` P2, `757` to `790` P3, and `966` to `985` gated on an owner step. Ranked list: [finish/_context/plan-00-INDEX.md](finish/_context/plan-00-INDEX.md). What became of each doc: [finish/_context/plan-COVERAGE.md](finish/_context/plan-COVERAGE.md). |
| `roadmap-` | Two open, runnable: [pump.fun trading](awaiting-owner/917-roadmap-pumpfun-trading.md) and [the pump.fun trading arena](awaiting-owner/918-roadmap-pumpfun-trading-arena.md); the sniper-arming and capital steps are owner-gated per `production-100-OWNER-ACTIONS.md` row 19. [The reuse map](finish/_context/roadmap-REUSE-MAP.md) still carries license-vetted OSS notes. |
| `simulation-ready-` | The physics-grade asset campaign: turning generated 3D into assets a rigid-body simulator can consume unedited. Retired 2026-09-03: the architect pass ran and all 8 of its build tasks shipped, so both files are gone and the surface is documented in [docs/sim-readiness.md](../docs/sim-readiness.md) and its `STRUCTURE.md` row. |
| standalone closeouts | Six fully-built orders with no shared campaign prefix, each owner-gated on its last step: [the Google OAuth connector](awaiting-owner/954-oauth-connector-google.md) (create the OAuth client), [the Uniswap lane](awaiting-owner/957-uniswap-lane-and-launch-status.md) (deploy the launcher contract), [creator-fee payouts](awaiting-owner/958-creator-fee-payouts.md) (deploy, browser-check, flip `CREATOR_PAYOUTS_LIVE`), [the desktop agent runtime](awaiting-owner/961-desktop-agent-runtime.md) (code-signing certificates), [the Telegram approvals inbox](awaiting-owner/962-approvals-inbox-telegram.md) (a throwaway bot token), and [the revenue ledger](awaiting-owner/965-revenue-ledger-reinvest.md) (browser check, deploy, first live reinvest rule). |
| `x-grok-` | three.ws inside Grok Bot and on X. No open orders: `023`, `024` and `039` retired, and the owner-gated `927` to `931` and `941` (the Grok API key, going live with the mention bot, connector directory listings, the launch announcement, player-card approval, the live xAI MCP proof) archived on 2026-11-21 with their owner steps in [finish/_context/grok-OWNER-ACTIONS.md](finish/_context/grok-OWNER-ACTIONS.md). Shared facts: [finish/_context/x-grok-00-CONTEXT.md](finish/_context/x-grok-00-CONTEXT.md). |

Fully completed campaigns leave the queue once every order is verified shipped (x402-catalog and
x402-overhaul were retired 2026-07-28; agent-briefs, whose world-online program shipped through
Phase 3, and user-value, all seven of whose orders shipped, were retired 2026-07-30); their orders,
progress logs, and evidence remain readable in git history. Open items they still carried were
re-homed into [docs/ops/ISSUES.md](../docs/ops/ISSUES.md) and then into the `backlog-` orders.

As of 2026-10-25, `event-`, `fix-queue-`, `gcp-credits-`, `home-`, `materialize-`, `openai-pr-`,
`production-100-`, `quality-bar-`, `store-submissions-` and `swarm-100-` carry zero files under
[finish/](finish/) (the old `015` to `022` and `100` to `313` ranges are now entirely empty gaps)
and are removed from this table on that basis alone, per the directory-over-prose rule above; this
is not a claim that every one of them shipped, only that nothing under that prefix is left to run.
Each one's history, including whether it shipped or was abandoned, is in its own
`finish/_context/<prefix>-PROGRESS.md` or `-CONTEXT.md`. `production-100-00-INDEX.md`,
`-OWNER-ACTIONS.md` and `-PROGRESS.md` are still live and cross-referenced by other rows in this
table; they just carry no open order files of their own today.

Individual orders retire the same way. Retirement policy, unchanged: archive only after the
deliverables are verified shipped in the codebase, never merely because a progress log claims done.

On 2026-09-01 a repo-wide sweep re-verified every open order against code and production and
retired fourteen (event 01/03/04/05/07, backlog 02/03/04/06, the OpenAI pack's briefs 01 to 05)
plus the fable-audit index, and rewrote the production-100 map from the measurements; the
per-order evidence is in each campaign's log and in
[production-100/PROGRESS.md](finish/_context/production-100-PROGRESS.md).

On 2026-09-08 the `fable-audit-` pack retired entirely: its last file (the residuals order) was
verified line by line and deleted. The cron guard sweep and its four negative fixtures, the
payment-outcome board and page, and the regenerated skills seed are all in the codebase; the one
step this machine cannot take (attaching the Cloud Scheduler OIDC identity, which needs a live
`gcloud auth login`) is a runbook in [../docs/ops/cron-auth.md](../docs/ops/cron-auth.md), not a
work order.

On 2026-09-02 every open order moved out of its per-campaign directory into [finish/](finish/) so
the queue is one folder instead of fourteen. Nothing was rewritten beyond link paths; the campaign
is now the filename prefix.

## Runtime consumption

The server does not read this directory. Two kinds of code references exist:

1. Comments across `api/` and `scripts/` may cite prompt files as the design source for a feature. Before retiring a prompt file, grep for inbound references and rewrite them to name the campaign + work order instead of the path (the robinhood-chain pack was once wiped by cleanup without this step and had to be restored). Retirement policy (owner directive 2026-07-28): a work order is retired only after its deliverables are verified shipped in the codebase (archived to [archive/](archive/) since 2026-11-06, deleted before that); partial or blocked work orders stay.
2. A few evidence scripts write output here, by hardcoded path. That is why the evidence directories did NOT move into `finish/` when the work orders did: `scripts/tokenize-3d-devnet-e2e.mjs`, `scripts/embodiment-evidence.mjs`, `scripts/persona-identity-evidence.mjs`, `scripts/agent-hire-settle.mjs` and `scripts/sync-studio-openapi.mjs` write into `store-submissions/_generated/` (the last one keeps `openai-actions.yaml` byte-identical to the served schema, and `tests/api/3d-studio-openapi.test.js` reads it), `scripts/mobile-perf.mjs`, `scripts/mobile-touch-audit.mjs`, `scripts/avatar-likeness-audit.mjs` and `scripts/irl-realism-check.mjs` write into `quality-bar/_generated/`, and `scripts/export-satellites.mjs` reads from `roadmap/_generated/`. Moving one of these means updating its script in the same change.

## Adding a file

- A new work order for an existing campaign goes in [incomplete/](incomplete/) as `<campaign>-<nn>-<slug>.md`, following that campaign's numbering and its index file's format.
- A new campaign starts with its own `<campaign>-00-CONTEXT.md` (or `-00-INDEX.md`) in the same folder, plus a `<campaign>-PROGRESS.md` if the work spans multiple chats, both in [finish/_context/](finish/_context/). No new directory.
- Evidence a script writes goes in `<campaign>/_generated/`, not in `incomplete/`, and the script names that path.
- One-off machine reports do not belong here; script-written sweep reports go in [../tasks/](../tasks/).
