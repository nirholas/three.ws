# Run order: which work order to paste next

Everything open lives in [finish/](finish/) as 227 work orders (78 from the older campaigns plus
149 `plan-` orders filed 2026-11-03), and since 2026-09-07 the
filenames carry the ranking: sort the folder by name and you are reading it in priority order,
so you can open one, run it, and open the next without consulting anything. Every file in
`finish/` is runnable; the context and log files that must never be run were moved out to
[finish/_context/](finish/_context/).

**2026-12-04:** the [queue audit](finish/_context/queue-audit-2026-12-04.md) moved every partial and
not-started order (105) into [incomplete/](incomplete/), which is now the agent queue; `finish/`
keeps only `_context/`. The ranking below still applies; its `finish/` links predate that move.

**2026-11-27:** the [queue audit](finish/_context/queue-audit-2026-11-27.md) moved the 103 orders
whose code is finished and that wait only on an owner step to [awaiting-owner/](awaiting-owner/),
and archived 13 orders verified complete. The counts in this file predate that move; trust the
directory.

| Band | What it is | Count |
|---|---|---|
| `023` to `039` | The `x-grok-` campaign. Runnable, no gate. | 1 |
| `067` to `092` | The `best3d-` and `partners-` campaigns. Empty since 2026-11-04: every remaining order was built and waits only on an owner deploy or publish, so it moved to `941` to `949`. | 0 |
| `101` to `187` | The `forge-hardening-` campaign: 87 independent one-task orders that test, fix and harden every part of Forge, safe to run all at once (one dev port each, hot shared files edited in small diffs). Runnable; the deploy, the push and the reply to NVIDIA stay with the owner. Run in waves because live generations share one GPU: [finish/_context/forge-hardening-00-INDEX.md](finish/_context/forge-hardening-00-INDEX.md). | 87 |
| `249` to `286` | The `plan-` campaign's P0 and P1 orders (live defects, then unshipped fixes and half-built features), from the 2026-11-03 sweep of every markdown file in the repo. Runnable; any gated step is named per order. See [the plan- section](#plan--the-planning-corpus-as-work-orders). | 27 |
| `331` to `347` | The `insta360-` campaign: 360 camera footage to owned 3D (splats, depth shells, motion, plugins). `331` to `346` are independent and safe to run all at once (one dev port each, hot shared files edited last); `347` runs last and holds the single owner message. Context: [finish/_context/insta360-00-CONTEXT.md](finish/_context/insta360-00-CONTEXT.md). | 17 |
| `401` to `434` | Written by the evolve scout lane ([docs/ops/evolve.md](../docs/ops/evolve.md)), each from a dated measurement. Runnable, no gate. | 5 |
| `506` to `549` | The `integrate-` campaign: bringing the owner's other GitHub repositories into three.ws. Runnable; gated steps are named per order. | 13 |
| `605` to `627` | The `beat-` campaign: closing gaps found in the open-source crypto and agent landscape survey. Runnable; on-chain steps are devnet or simulation only. | 12 |
| `700` to `790` | The `plan-` campaign's P2 and P3 orders (new capabilities, then polish, developer experience and exploratory work). Runnable. | 91 |
| `801` to `847` | The `microsoft-` campaign: 47 independent orders building out the Microsoft partnership, safe to run all at once (one dev port each, hot shared files edited last). Runnable; owner steps are batched per order. Context: [finish/_context/microsoft-00-CONTEXT.md](finish/_context/microsoft-00-CONTEXT.md). | 47 |
| `851` to `879` | The `nvidia-` campaign: 29 independent orders (orders 870 to 879 added 2026-11-26, the last nine from [the showcase research](../docs/nvidia-showcase-research.md)) building on the NVIDIA Inception membership, safe to run all at once (one dev port each, hot shared files edited last). Runnable; owner steps are batched per order. Context: [finish/_context/nvidia-00-CONTEXT.md](finish/_context/nvidia-00-CONTEXT.md). | 28 |
| `871` to `886` | The `grok-startups-` campaign: 16 independent orders building on the Grok for Startups membership, safe to run all at once (one dev port each, hot shared files edited last). Runnable; no xAI key exists until order 927, so each builds behind the key; owner steps are batched per order. Map: [../docs/partners/xai-grok-startups-plan.md](../docs/partners/xai-grok-startups-plan.md). Context: [finish/_context/grok-startups-00-CONTEXT.md](finish/_context/grok-startups-00-CONTEXT.md). | 16 |
| `887` to `899` | The `realism-` campaign: 13 orders that make avatars look and move like real people (skin subsurface scattering on WebGL2 and WebGPU, skin micro-detail, eye depth, anisotropic hair, an Apache-2.0 MHR body template, a SAM 3D Body photo-to-shape worker, identity shape fit in reconstruction, animated splat avatars and a scan-to-avatar creator). Parallel-safe (one dev port each, 4887 to 4899, hot shared files edited last); 894, 896 and 898 run their own prerequisite first if it has not landed; 899 runs last and writes the single owner batch. Context: [finish/_context/realism-00-CONTEXT.md](finish/_context/realism-00-CONTEXT.md). | 13 |
| `902` and up | Blocked: the last step is an owner action or an outside party. Read before running. Includes the `plan-` campaign's 20 gated orders at `966` to `985`, and `941` to `949` (moved 2026-11-04 from `039`, `067` to `070`, `087`, `263`, `270` and `276`: each is fully built and its only remaining step is an owner deploy, publish, key or migration, so keeping it below `900` made the evolve loop spend whole sessions re-verifying it). | 63 |

The number is a position, not an identity. When an order retires its file is deleted and a gap
is left rather than renumbering the folder, so a link to a numbered order keeps meaning the same
thing. This file explains WHY that order is where it is; the tiers below are the reasoning
behind the numbers.

**Measured 2026-10-25**, not copied from any pack's status text:

| Probe | Result |
|---|---|
| `curl -s https://three.ws/api/version` | `660b5ad97` on revision `three-ws-api-00504-xnh` (built 2026-10-24 05:10 UTC) |
| `git rev-parse --short main` | `b51a3f102` |
| commits on `main`, not yet in production | **74** (`git log --oneline 660b5ad97..main \| wc -l`) |
| `curl -s https://three.ws/api/healthz` | `subsystems.status: down` (8 ok, 3 degraded, 4 down, 2 unknown) |
| down | `x402_settle` **0.0%** (0 of 128 paid attempts, 3h; 128 `http_402` rail faults, 22 settles refused at the fee-wallet floor); `object_storage` (R2 bucket unreachable: "Please enable R2 through the Cloudflare Dashboard"); `agent_index` (56m median Solana lag across 1,971 agents, 216 erroring; EVM Base cursor 66h40m stale with a 120,131-block backlog); `three_token_rail` (`THREE_TREASURY_WALLET`/`THREE_REWARDS_WALLET` unset, every $THREE-priced purchase fails closed) |
| degraded | `rate_limiter` (Redis circuit open, serving from Postgres), `rpc_lanes` (both paid Solana lanes exhausted, 0 free lanes left), `sniper` (6 of 11 wallets tradeable, needs 0.2827 SOL, funding master holds 0.0250 SOL) |
| changed since the last map (2026-09-06) | Production itself caught up: `three-ws-api` is now 0 commits behind `threews/main` (was 17 behind on 2026-09-06), confirmed 2026-10-24 by the triage-lane deep sweep. But the queue under it turned over almost completely: the route-audit swarm (149 orders), the Home campaign (14 orders), and the `fix-queue-`, `gcp-credits-`, `quality-bar-`, `openai-pr-`, `store-submissions-`, `materialize-` and `event-` campaigns all now carry zero files in `finish/`. Six new campaigns were filed since then (`integrate-`, `beat-`, `best3d-`, `partners-`, `x-grok-`, `parity-`) plus the evolve scout lane's `auto-` orders and six standalone owner-gated closeouts. Two new live defects surfaced that did not exist on 2026-09-06: `three_token_rail` down (OWNER-ACTIONS row 23, the $THREE receiver wallets were never set) and `remesh-service` running a 2026-07-16 revision that predates a crash fix already on `main` (row 69). |

Re-run those four commands before trusting this file. Ranking rule used throughout: a live
production defect outranks an unshipped fix, an unshipped fix outranks a new feature, and
anything that unblocks many other orders outranks anything that unblocks one.

The tier is the priority. Inside a tier, the order of the rows is the order to run them.

---

## P0. Owner actions (collect, do not run as agent sessions)

`finish/_context/production-100-OWNER-ACTIONS.md` carries roughly 35 open rows; nothing here
multiplies the other tiers because none of it is unblocked by writing code. Row 1 (ship
production) cleared 2026-10-24: `three-ws-api` is fully current. The rows below are the ones
today's `healthz` directly corroborates as live, so they are worth batching into one owner
message before starting P1.

| Row | Why now (measured) | Who clears it |
|---|---|---|
| OWNER-ACTIONS row 2 | Fund the x402 settle sponsor wallet `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`. `x402_settle` reads down at **0.0%** (0 of 128 paid attempts in 3 hours), 22 settles refused at the fee-wallet floor. Needs about 1 SOL. | Owner (~1 SOL) |
| OWNER-ACTIONS row 23 | Name `THREE_TREASURY_WALLET` and `THREE_REWARDS_WALLET` on the `three-ws-api` Cloud Run service. `three_token_rail` reads down; every $THREE-priced purchase (Forge paid tiers, spins, scarcity mints, marketplace sales, copy-trading fees) fails closed. Setting the two vars moves no funds by itself. | Owner (two addresses, one `gcloud run services update --update-env-vars`) |
| OWNER-ACTIONS row 36 | Check Cloudflare's own R2 dashboard for the bucket behind `S3_BUCKET`. `object_storage` reads down: "Please enable R2 through the Cloudflare Dashboard," reproduced live with production's own credentials, 135ms latency so the bucket itself answers fine. Flapping since 2026-09-08. | Owner (Cloudflare dashboard) |
| OWNER-ACTIONS row 24 | Top up the paid Solana RPC plans (Helius and the second paid lane). `rpc_lanes` reads degraded with both paid lanes exhausted and 0 free lanes left; this is the root cause feeding `agent_index` down (56m median lag, 216 of 1,971 agents erroring). | Owner (billing) |
| OWNER-ACTIONS row 19 | Refill the sniper fleet's trading capital (0.2827 SOL; the funding master holds only 0.0250 SOL and cannot self-refill) and decide when to arm `SNIPER_RISK_OFFICER=enforce` once shadow evidence justifies it. 6 of 11 armed wallets can still trade. | Owner (~0.28 SOL, then a later decision) |
| OWNER-ACTIONS row 69 | Redeploy `remesh-service` (`gcloud builds submit --config workers/remesh/cloudbuild.yaml .`). It is running a 2026-07-16 revision, five weeks older than the crash fix (`59d9aa9cd`) already on `main`, and is segfaulting in production as a result. No code change needed, just a rebuild. | Owner (one `gcloud builds submit`) |

Everything else in `production-100-OWNER-ACTIONS.md` (credential rotations, stranded-fund
decisions, GitHub org creation, Apple/Play signing, marketplace-listing OTPs, and more) is real
but not corroborated by today's `healthz`; read the file directly before batching the owner
message, since a row can clear itself between sweeps.

## P1. Runnable now, no gate

Grouped by campaign; inside a campaign, file order is run order unless the campaign's own
context file says otherwise.

| Order | Why now |
|---|---|
| [101](archive/101-forge-hardening-01-reference-step-stated-wait.md) through [187](awaiting-owner/187-forge-hardening-87-operator-reports.md) | The `forge-hardening-` campaign. Measured 2026-11-26: text prompts on Forge were failing before a job existed (the image ladder was down to one rung at one image per 45 seconds), while the main 3D lane ran at 93.3%. NVIDIA's catalog reviewer will open `/forge`. Start with 184, 101, 102, 103, 182, 177, 105 and 106; the rest in waves per [finish/_context/forge-hardening-00-INDEX.md](finish/_context/forge-hardening-00-INDEX.md). |
| [436](finish/436-auto-forge-finalize-ttl-reap-decoupling.md) | Measured 2026-10-25: 96% of forge 3D generations in the last 24h never finished; 780 `forge_creations` rows stuck in `generating`, some over a day old against a documented 45-minute timeout. The core 3D-generation feature is effectively down for most users. |
| [401](finish/401-auto-restore-green-vitest.md) | `npm run test:core` has 52 failing files and 108 failing tests on `evolve`. Every other order's "tests pass" line is unverifiable until this is green. |
| [433](finish/433-auto-fix-account-link-codes-schema-collision.md) | A table-name collision in `account_link_codes` is breaking every phone/desktop/CLI/Telegram account-link call in production right now. |
| [403](finish/403-auto-drain-docs-freshness.md) | 127 docs describe code that has since moved; the remainder of order 402's partial drain. |
| [434](finish/434-auto-fix-stale-structure-status-claims.md) | STRUCTURE.md still claims some shipped surfaces as "not yet applied / not yet deployed." Cheap, mechanical, no owner action. |
| [023](finish/023-x-grok-01-connector-compat-probe.md), [024](finish/024-x-grok-02-cloud-agent-rate-limits.md), [039](archive/941-x-grok-17-xai-remote-mcp-e2e.md) | The `x-grok-` campaign's runnable orders: the connector compatibility probe, cloud-agent rate limits, and the xAI MCP end-to-end proof. Shared facts: [finish/_context/x-grok-00-CONTEXT.md](finish/_context/x-grok-00-CONTEXT.md). |
| [067](awaiting-owner/942-best3d-01-trellis2-default-lane.md) through [081](finish/081-best3d-15-splat-parity.md) | The `best3d-` campaign's six runnable orders (067, 068, 069, 070, 074, 081): TRELLIS.2 default lane, Pixal3D multi-view, non-humanoid rigging, editable parts, the WebGPU TSL path, splat parity. Run 067 first, 068 and 069 after it, 070 before any later part work. Shared facts: [finish/_context/best3d-00-CONTEXT.md](finish/_context/best3d-00-CONTEXT.md). |
| [087](awaiting-owner/946-partners-04-livekit-pipecat-avatar.md) | The `partners-` campaign's remaining runnable order: LiveKit and Pipecat avatar plugins (085, the animation library license, and 092, VRoid Hub import, are retired). Shared facts: [finish/_context/partners-00-CONTEXT.md](finish/_context/partners-00-CONTEXT.md). |
| [506](finish/506-integrate-07-pump-claims-listener.md) through [549](finish/549-integrate-50-hookforge-catalog.md) | The `integrate-` campaign's 12 runnable orders (506, 510, 512, 530, 534, 536, 539, 540, 544, 545, 548, 549): pump.fun claims listener, per-coin earnings source, native-lane anti-snipe fee, MCP registry cleanup, news reader lanes, $THREE-post impact, coin intel signals, memo/inscription reader, chains turnover, 3D funder graph, Robinhood Chain launch venues, hookforge catalog. Shared facts: [finish/_context/integrate-00-CONTEXT.md](finish/_context/integrate-00-CONTEXT.md). |
| [605](awaiting-owner/605-beat-05-onchain-allowance-budgets.md) through [627](finish/627-beat-27-launch-fee-and-holder-reward-features.md) | The `beat-` campaign's 12 runnable orders (605, 606, 610, 614, 615, 616, 619, 621, 622, 623, 626, 627): on-chain allowance budgets, a burner wallet with owner confirmation, hire-escrow evaluator and disputes, orders engine with ratcheting exits, perps venues, Solana prediction markets in shadow mode, token due diligence and funding graph, agent CLI automation and HTML reports, Solana agent registry registration, skill supply-chain scanner, metered OpenAI-compatible router, launch-fee/holder-reward features. On-chain steps are devnet or simulation only. Shared facts: [finish/_context/beat-00-CONTEXT.md](finish/_context/beat-00-CONTEXT.md). |

## plan-. The planning corpus as work orders

On 2026-11-03 all 2969 tracked markdown files were reviewed against the code, and every piece of
outstanding work became a self-contained order: paste the file into a fresh chat and it runs with
no other context, alongside any number of other sessions. The full ranked list is
[finish/_context/plan-00-INDEX.md](finish/_context/plan-00-INDEX.md); the per-file record of what
happened to each doc is [finish/_context/plan-COVERAGE.md](finish/_context/plan-COVERAGE.md).

**Run first, before the 2026-11-06 meetup:** [251](finish/251-plan-play-meetup3-event-day-runbook.md),
[252](finish/252-plan-play-meetup3-net-economy-audit.md),
[253](finish/253-plan-play-forge-props-hologram-size-limits.md),
[254](finish/254-plan-play-event-config-live-override.md) and
[256](finish/256-plan-play-meetup3-client-ux-audit.md). Each carries the deadline; after that date
re-scope it to the next event or close it as moot.

| Order | Why now |
|---|---|
| [249](finish/249-plan-ops-db-storage-cap-archive-and-reclaim.md) | The production database is past its retention mark (16,758 MB against 16,384 MB), so write-heavy crons are skipping work. Archive to cold storage, verify, then prune. |
| [250](finish/250-plan-payments-withdrawal-send-idempotency.md) | A withdrawal that fails after broadcast can be paid twice. |
| [255](finish/255-plan-three-gate-fail-closed-on-rpc-failure.md) | The $THREE balance gate answers `eligible: true` whenever the RPC throws, an access-control bypass on a live path. |
| [257](finish/257-plan-payments-x402-audit-ledger-durability.md) | The x402 payment audit ledger is not durable or unique per transaction. |
| [258](finish/258-plan-mcp-unified-endpoint-serve-and-publish.md) to [286](finish/286-plan-notifications-page-category-tab-parity.md) | P1: built-but-unwired features and unshipped fixes, in score order (unified MCP endpoint, self-custody routes, the October security audit, memory settings, the language picker, stale GPU worker images, and more). |
| [700](finish/700-plan-x402-self-hostable-solana-facilitator.md) to [790](finish/790-plan-docs-avatar-regenerate-api-reference-refresh.md) | P2 then P3, in score order. |
| [966](awaiting-owner/966-plan-token-rail-receiver-wallets-preflight.md) to [985](finish/985-plan-drive-open-head-unit-carplay-lane.md) | Gated: everything up to the owner step is runnable now; the order names the gate. |

## P2. Owner-gated distribution, listings and closeouts (batch the human touchpoints)

Every row here stalls on an owner action, so run them as a batch and collect the asks in one
message rather than one per session. Some reference third-party projects and carry the CLAUDE.md
commit gate; that content stays uncommitted (a named stash) until the owner approves it.

| Order(s) | Owner gate |
|---|---|
| [902-backlog-01-x402-settle-runway.md](awaiting-owner/902-backlog-01-x402-settle-runway.md) | Code half done; the sponsor-wallet funding is P0 row 2 above. |
| [907-backlog-08-okx-chat-bot-always-on.md](awaiting-owner/907-backlog-08-okx-chat-bot-always-on.md) | Getting the bot off this codespace onto a durable host; owner decides the host. |
| [911](awaiting-owner/911-okx-ai-08-forge-relisting.md), [913](awaiting-owner/913-okx-ai-04-e2e-real-payment-test.md), [914](awaiting-owner/914-okx-ai-07-final-audit-and-watch.md) | OKX.AI listing pack: relisting, the real-payment gauntlet (real spend, a CLAUDE.md stop-and-ask gate by definition), then the final audit. Run 913 before 914; 911 is independent. Runbook: [finish/_context/okx-ai-RUNBOOK.md](finish/_context/okx-ai-RUNBOOK.md). |
| [917](awaiting-owner/917-roadmap-pumpfun-trading.md), [918](awaiting-owner/918-roadmap-pumpfun-trading-arena.md) | Pump.fun trading and the trading arena; the sniper's `enforce` arming and capital refill are P0 row 19. |
| [919](awaiting-owner/919-parity-09-ship-and-publish.md) through [925](awaiting-owner/925-parity-15-mention-to-launch.md) | Shipping and publishing, a community skill registry, directory listings, a "why three.ws" page, a builder competition, pricing levers, a mention-to-launch flow. Each needs a listing account, npm publish approval, or an X mention-bot go-live. Shared facts: [finish/_context/parity-00-CONTEXT.md](finish/_context/parity-00-CONTEXT.md). |
| [926](finish/926-x-grok-45-owner-x-api-tier.md) through [931](archive/931-x-grok-50-player-card-approval.md) | The owner's X API tier, the owner's Grok API key, going live with the mention bot, connector directory listings, the launch announcement, player-card approval. Shared facts: [finish/_context/x-grok-00-CONTEXT.md](finish/_context/x-grok-00-CONTEXT.md). |
| [932](awaiting-owner/932-best3d-05-pricing-preview-pay-to-keep.md) through [935](awaiting-owner/935-best3d-08-engine-store-publishing.md) | Pricing preview and pay-to-keep, SAM 3D Objects, the orphaned-avatar campaign, engine store publishing. Shared facts: [finish/_context/best3d-00-CONTEXT.md](finish/_context/best3d-00-CONTEXT.md). |
| [936](awaiting-owner/936-partners-13-tripo-reply-and-house-key.md) through [940](finish/940-partners-17-sketchfab-retag.md) | The Tripo reply and house key, sponsorships, third-party submissions, program applications, a Sketchfab re-tag. Shared facts: [finish/_context/partners-00-CONTEXT.md](finish/_context/partners-00-CONTEXT.md). |
| [954-oauth-connector-google.md](awaiting-owner/954-oauth-connector-google.md) | Create a Google Cloud OAuth client and store its secret. Code and tests already ship. |
| [957-uniswap-lane-and-launch-status.md](awaiting-owner/957-uniswap-lane-and-launch-status.md) | Owner deploys the launcher contract on Base, then runs the first real launch through the confirmation table. An irreversible on-chain action. |
| [958-creator-fee-payouts.md](awaiting-owner/958-creator-fee-payouts.md) | Deploy, a real-browser check, then flip `CREATOR_PAYOUTS_LIVE=true` only after reviewing the first recorded distributions. A real spend path. |
| [961-desktop-agent-runtime.md](awaiting-owner/961-desktop-agent-runtime.md) | Apple Developer ID certificate and a Windows code-signing certificate to produce signed installers. |
| [962-approvals-inbox-telegram.md](awaiting-owner/962-approvals-inbox-telegram.md) | A throwaway Telegram bot token from @BotFather to exercise the approve/deny flow live. |
| [965-revenue-ledger-reinvest.md](awaiting-owner/965-revenue-ledger-reinvest.md) | A real-browser check, a deploy, then the first live reinvest rule confirmed in the browser (a CLAUDE.md spend gate). |

---

## Not tasks

- [masters/](masters/): nine reusable master prompts. They take a supplied TARGET and never retire.
- [finish/_context/](finish/_context/): the campaign indexes, briefs, runbooks and progress
  logs (`-00-INDEX.md`, `-00-CONTEXT.md`, `-README.md`, `-PROGRESS.md`, `-RUNBOOK.md`,
  `quality-bar-_shared.md`, `roadmap-REUSE-MAP.md`, `production-100-OWNER-ACTIONS.md`). They are
  unnumbered and live outside the queue precisely so they are never opened as the next task.
  Read the one your order names; never run one.
- [finish/_context/production-100-00-INDEX.md](finish/_context/production-100-00-INDEX.md) is the campaign map this
  file ranks. It carries the per-order evidence; this file carries the sequence.

## Keeping this file true

It is a ranking of measurements, so it rots the moment the measurements change. Re-run the four
probes at the top before using it, and rewrite the tiers when a P0 row clears. A finished order is
deleted in its own closing commit, so its row here goes with it.
