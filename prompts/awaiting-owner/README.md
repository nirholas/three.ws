# prompts/awaiting-owner/

Work orders whose code, tests and docs are finished and committed, and whose only remaining step
belongs to the owner: a production or worker deploy, a key or OAuth app, a funding transfer or
other spend, a store or directory listing, a licence, or a product decision. Nothing an agent can
do on its own is left in any of them.

They were moved here from [../finish/](../finish/) on 2026-11-27 by the
[queue audit](../finish/_context/queue-audit-2026-11-27.md), which checked every order against
the code rather than against its own status line. Keeping them out of `finish/` means agents and
the evolve loop ([../../docs/ops/evolve.md](../../docs/ops/evolve.md), which reads only
`finish/`) stop spending sessions re-verifying finished work.

The [2026-12-04 audit](../finish/_context/queue-audit-2026-12-04.md) moved in 187, 204, 205, 451, 456, 702, 744, 942 and 977, and found that the 2026-12-04 deploy put the code of 20 orders here live. Those 20 now need only their own live check (listed in that audit), which an agent can run.

On 2026-12-07 eight more moved in from [../incomplete/](../incomplete/) after their agent work landed on 2026-12-05 and 2026-12-06. Commits were checked as ancestors of `main`, and the 25 Forge, arena and splat test files they name pass (366 tests), as do 7 realism files (74 tests). The Python worker suites were not re-run (no pytest on the devbox). What each still needs from the owner:

- 112 (Forge limits): two decisions. One is a refund in `api/cron/forge-finalize.js`, which touches how the protected `trellis_selfhost` job is finalized. The other is whether to resize the free bucket and world window to what one L4 serves.
- 918 (trading arena): arm the Risk Officer to `enforce`, refill sniper capital (a SOL spend), add `strategy-battle-tick` and `trader-hot-streak` to `CRON_EXTRA`, and confirm migration `20261114220000_strategy_battle.sql` is applied.
- 943 (Pixal3D multi-view): a paid billing account so `three-ws` gets L4 quota, the `model-pixal3d` deploy and `MODEL_PIXAL3D_URL`, then one real 3-view request.
- 889 (WebGPU skin SSS) and 890 (skin micro-detail): the frame-time benches and live WebGPU renders on GPU hardware, which the devbox and `three-ws` (no GPU quota) do not have.
- 895 (SAM 3D Body worker) and 896 (identity shape fit): accept the SAM License on Hugging Face, stage the weights, deploy the worker and set `SAM3D_BODY_URL` on staging, then run the likeness table. 896 also needs a Firestore TTL on `avatar_reconstruction_jobs.expires_at`.
- 898 (splat scan to avatar): the production deploy only. The full end-to-end run passed on 2026-12-06.

On 2026-12-08 order 756 moved in from [../incomplete/](../incomplete/). It is the one order here whose code is not yet committed: the agent work is finished and verified, but the coin commit gate holds it until the owner approves the saved patch (`.git/work-orders/held/756-plan-robinhood-hood402-x402-payment-rail.patch`). The steps are row 71 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 138 (Forge splats) moved in on 2026-12-08, also from [../incomplete/](../incomplete/). Its fixes, tests, docs and changelog entry are committed and its viewer was measured in a browser. What remains: the owner decides whether to switch the image-to-splat worker back on, which needs two config commands. An agent then spends the order's one live generation, and the fixes ship with the next deploy. The steps are row 72 of the same file.

Order 870 (Forge's own image engine on an NVIDIA L4) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its worker, last-rung wiring, shadow runs, `/nvidia` lane, bench, docs and changelog entry are committed and tested. What remains: staging the weights and deploying the worker (two Cloud Builds), the three-hour bench that measures it, then the API deploy, `MODEL_IMAGE_URL`, and your decision on promoting it ahead of the keyless rung. The steps are row 73 of the same file.

Order 871 (our own Audio2Face-3D service on an NVIDIA L4) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its worker, the API lane behind the hosted function, the streamed digital-human rescue, the `/nvidia` lane probe, docs and changelog entry are committed and tested. What remains: staging the weights, the worker secret and deploy (Cloud Build), the eval run that measures cold, warm and parity, then `A2F_SELFHOST_URL`, the API deploy and your call on which lane serves first. The steps are row 74 of the same file.

Order 750 (x402 batch-settlement on Solana) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The Postgres voucher stores, the `paidEndpoint` `batch` option, the 5-minute redeem cron, the devnet proof script, the tests and the docs are committed, and it ships switched off. What remains: the owner applies migration `20261208120000_x402_batch_settlement.sql` and runs the devnet proof (it signs devnet transactions, which the unattended runner may not do). The steps are row 75 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 872 (NVIDIA Kimodo as a second text-to-motion engine) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its worker, the wiring that takes Kimodo only after the current engine fails, the backup gate, the eval runner with the rig check and the current engine's side of the 40-prompt comparison, docs and changelog entry are committed and tested. What remains: the Meta Llama 3 license click on Hugging Face, staging the weights and deploying the worker (two Cloud Builds), the latency, comparison and rig runs on the live worker, `GCP_KIMODO_URL`, the API deploy and your decision on which engine serves first. The steps are row 76 of the same file.

Order 873 (one scene idea becomes a matched kit of 3D objects, `/forge/kit`) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The brainstorm on Nemotron, the kit runner with its fairness gate, the page, the zip, OpenUSD and Blender deliveries, docs and changelog entry are committed and tested, and one real 4-object kit ran end to end on the dev server. What remains: push, the API deploy, and the Inception portal edit once real kits have finished in production. The steps are row 78 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 897 (skinned splat avatars on Spark) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its real-GPU frame time (Tesla T4), the `<agent-3d clip>` screenshots and clip description, and a test-first fix for avatars freezing on `clip="walk"` are committed. What remains is the production deploy only, item 1 of [realism-OWNER-ACTIONS.md](../finish/_context/realism-OWNER-ACTIONS.md).

Order 876 (NVIDIA's Nemotron Voice Agent blueprint with a three.ws face) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The overlay example, the browser face, the sync harness, the tests on real Magpie fixtures, the plugin's RTVI mode and sentence spacing, the README, developer doc, forum draft and changelog entry are committed, and sync, latency and frame rate were measured on hosted endpoints. What remains: push, the `pipecat-threews` 0.2.1 publish, posting the forum draft, and your decision on the avatar player's lip-sync easing. The steps are row 81 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 874 (a NemoClaw agent makes 3D models with three.ws inside an OpenShell policy) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The tested example in `integrations/nvidia/nemoclaw/`, its test, the community copy, the guide, the PR text and the changelog entry are committed. `verify.sh --live` passed 15 of 15 in both harnesses, and two complete worked-example runs were recorded. What remains: the push, then the maintainer discussion and pull request on `NVIDIA/nemoclaw-community` from `docs/nvidia-nemoclaw-community-pr.md` ([OWNER-ACTIONS row 79](../finish/_context/production-100-OWNER-ACTIONS.md)).

Order 888 (screen-space skin scattering on WebGL2) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its Tesla T4 measurement (0.18 to 0.32 ms per frame, down from 0.52 ms after two optimisations), a test-first fix that stops hair and glasses over the face being blurred as skin, the avatar-swap texture leak fix, hardware and backlit screenshots, the doc and the changelog entry are committed. What remains is a decision: whether its 8% frame-time budget means a 60 Hz frame (the pass is 1.1% to 1.9%) or the bench's near-empty 1 ms frame (17% to 28%). That is item 6 of [realism-OWNER-ACTIONS.md](../finish/_context/realism-OWNER-ACTIONS.md); the fixes ship with the deploy in item 1.

Order 768 (webcam ASL word signs, 250 PopSign words) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its worker endpoint, proxy mode, browser client, both UI switches (hidden until a word model answers), the training and eval code, the docs and a camera Permissions-Policy fix are committed, and the whole path was driven in headless Chromium with a real validation clip through a 12-sign plumbing model. What remains is row 77 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md) ([full record](../finish/_context/production-100-OWNER-ACTIONS-HISTORY-4.md#row-77)): push and deploy, let the PopSign extraction finish, run the L4 training (Vertex AI refused it over the billing account, and unattended sessions may not create a Cloud Run GPU job), and install the model only if it clears 80% signer-disjoint top-1. Then an agent writes the results and runs the live checks.

Order 877 (a watch that pages ops the day an NVIDIA contest, hackathon or call for submissions opens) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its source readers, rule classifier, dedupe, GTC page watch, cron, 68 tests on real-feed fixtures, tracker and runbook are committed, and two live local runs read 11 of 11 sources with no repeat alerts. What remains: push, the API deploy, and naming the cron in `CRON_EXTRA`. The steps are row 82 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 878 (one line spoken in every language the voice supports, with the 3D face following each) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The `/api/tts/speak-in-language` endpoint with its back-translation check, the client, the language switcher, the `<agent-3d>` `speak-languages` attribute and `speakIn()` method, the demo page, the clip export, tests, docs and changelog entry are committed, and all nine supported languages were spoken and timed in a browser. What remains: push, the API deploy, the Inception portal edit, and your decision on mapping Korean, Arabic and Portuguese in the protected Magpie voice table. The steps are row 80 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 892 (anisotropic hair highlights and order-independent card transparency) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its Tesla T4 measurement (about 20 µs a frame on WebGL2, down from roughly twice that after two optimisations, and below the bench's resolution on WebGPU), the live WebGPU render, test-first fixes for stale MSAA after a backend change and for blended hair cards sorting, five-angle off/on sheets of three hair styles and a tint, the doc and the changelog entry are committed. What remains is the production deploy only, item 1 of [realism-OWNER-ACTIONS.md](../finish/_context/realism-OWNER-ACTIONS.md).

Order 143 (Forge share pages, embeds and link previews) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The never-blank JPEG share card, the `<model-viewer>` snippet that opens compressed GLBs, the iframe embed without the language picker, the walk companion snippet that shows on a first visit, their tests, docs and changelog entry are committed, and every snippet was rendered from a blank local page. What remains: push and the API deploy, row 83 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 137 (Game-Ready export produces a package a game engine opens as it is) moved in on 2026-12-08 from [../incomplete/](../incomplete/). A test per engine preset pinning its axes, units, names, collision and packing, the FBX read-back of its up and front axes, an honest GLB fallback readme, the panel's engine, name and height fields with the zip download and measured facts (walked in a browser at desktop and phone width), the Forge Workflows node, docs and the changelog entry are committed. What remains: your decision to let the remesh worker take public traffic again (production removed `GCP_REMESH_URL` on 2026-12-08, so Game-Ready is hidden), two config commands, push and deploy. The steps are row 84 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 174 (Forge "tell me when it is ready") moved in on 2026-12-08 from [../incomplete/](../incomplete/). Once-only notices per channel, no failure notice for a finished model, the failure email with a Try again link, per-model push tags, one-click email unsubscribe, deterministic webhook event ids and the signed-out sign-in path from a ready link are committed with tests that failed first, documented, and the page and unsubscribe screens were checked in Chromium. What remains: push and the API deploy, row 86 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 172 (every finished model keeps its files and a thumbnail, and cleanup never eats live work) moved in on 2026-12-08 from [../incomplete/](../incomplete/). Retention holds with a test per protected category, the shared-object rule for deletes and the purge drain, the expired-preview and checksum fixes in persistence, the bounded thumbnail backfill, the corrected failover doc and the changelog entry are committed. What remains: push and deploy, then mint a new R2 token and install it, both in row 85 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

## What each order still needs

The audit's **CODE-DONE/OWNER** section lists every order here with its exact remaining step,
grouped by the owner action that clears it:

- A. One production deploy (`npm run deploy:gcp:full`).
- B. Worker or service deploys.
- C. Credentials, env vars and OAuth apps.
- D. Funding and on-chain actions (every one needs the owner's yes).
- E. Migrations, already applied in production; a follow-up check remains.
- F. Publishing, listings, store submissions and outreach.
- G. Owner decisions and licences.
- H. The GCP billing hold.
- I. Owner checks, hardware and outside inputs.

All 103 owner-waiting orders the audit found are here. Ninety moved in the first commit. The
other 13 (902, 911, 913, 914, 917, 954, 957, 958, 961, 962, 965, 970 and 978) followed once the
owner approved the move under the CLAUDE.md commit gate, because their links sit on lines that
name other crypto projects. Orders 113 and 114 joined later the same day, once their last code gaps
were closed; the audit lists them under A.

## Using an order here

1. The owner does the step the audit names for that order (or tells an agent to, where the step
   is a deploy or config change an agent can run once approved).
2. Paste the order into a fresh Claude Code chat to run it. Its step 0 re-measures the current
   state, and its definition of done is the check that the owner step worked.
3. When every definition-of-done line is verified, `git mv` the order to
   [../archive/](../archive/) and add its row to [../archive/README.md](../archive/README.md).
   Some orders still say "delete this file" or name their old `finish/` path: archive them
   anyway, the same way as every other retired order.
4. If running it turns up agent work that is not done, `git mv` it back to `../finish/` with a
   dated line saying what is missing.

Filenames keep their numbers, so a link or note that names an order by number still identifies
the same work.

Order 155 (Teams and Copilot "Create a 3D model") moved in on 2026-12-08 from [../incomplete/](../incomplete/). Its end-state cards, orphaned-card sweep, duplicate-activity guard, token check and bounded cards were already live in 0759dcbb3. The run found the sweep held off by the default essentials cron profile, and a test-first fix that makes it essential is committed. What remains: push, the API deploy, and one live `scripts/teams-forge-e2e.mjs` run that makes one real model, row 87 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 159 (a photo into a scene of objects) moved in on 2026-12-08 from [../incomplete/](../incomplete/). AR Studio already offers Scene from a photo only when `/api/forge-scene-objects?status` says it can serve, and production says it cannot: the SAM 3D Objects worker was never deployed. A test-first fix that turns a failed start into a plain message with Try again and a refund is committed. What remains: the GPU decision, the SAM License, staging the weights, building the worker, `MODEL_SAM3D_URL`, push and the API deploy, row 88 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 875 (every simulation-ready OpenUSD export checked in NVIDIA ovphysx, Newton and ovrtx) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The `workers/sim-validate` GPU service, the export job's `simulation` state, the download-menu panel, the checker v2 rule, an opt-in 64-vertex hull cap in the exporter and the Newton baseline over 395 real exports (155 of 365 dropped exports pass) are committed and tested. ovphysx and ovrtx are licensed only for NVIDIA hardware, so their numbers need the deployed L4 service. What remains: push, the image repository and worker build, `GCP_SIM_VALIDATE_URL`, the API deploy, the service eval run, your decisions on the hull-cap default and the held camera-framing classifier patch, and the Inception portal edit. The steps are row 89 of the same file.

Order 879 (an open CC0 pack of simulation-ready props made by Forge) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The license decision, the 319-object list, the resumable builder, the quality gate, `/simready/props` and the Hugging Face assemble script are committed and tested, and 21 validated assets are in the pack (77.8% pass, $0.143 of GPU per included asset). The build stopped short of the order's 25 when this machine's `gcloud` login expired. What remains: `gcloud auth login`, one resume command, push, deploy, the Hugging Face upload and the image-rung label decision, row 90 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 171 (the daily Forge smoke run) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The rebuilt run is committed and tested: a text prompt answered without a reference image now fails at the reference step instead of passing, every run stores one outcome with the step, provider and response, failures and last-fallback passes page, an evening slot alternates a photo and an editing check, and smoke rows stay out of the lane stats and galleries. Production holds the cron off under the essentials profile. What remains: push, the API deploy, and adding `forge-smoke` to `CRON_EXTRA`, row 91 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 454 (one tool schema portability gate for every MCP server) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The rule module with each provider's cited rules (`api/_lib/tool-schema-portability.js`), the probe that now applies every xAI rule, the sweep test over all 11 hosted servers and 47 stdio packages, the fixes for the two packages it caught (`@three-ws/avatar-mcp` published a root `anyOf`, `@three-ws/blender-mcp` published tuple `items` arrays; both now enforce the same constraint in the handler or the SDK), the docs section and the changelog entry are committed and tested. What remains: the API deploy for the probe change and `npm run publish:mcp -- --only threews-avatar-mcp,blender-mcp`, the 454 row of [grok-OWNER-ACTIONS.md](../finish/_context/grok-OWNER-ACTIONS.md).

Order 162 (Forge on phones and tablets) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The run measured /forge at 360, 430 and 820 wide in both orientations, fixed seven phone problems test-first (Generate under the keyboard, a restored job off screen, no native share sheet, a blank viewer while the model loads, a hover-only cinema exit, sub-44px viewer buttons and links, inputs that zoom) and stopped the first-creation card covering an opened model. What remains: push and the deploy, row 92 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).

Order 337 (the `model-pano2splat` 360 splat worker service) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The service shell for contract C1, the per-stage-venv Dockerfile, both Cloud Build configs, the `verify.py` GPU job harness, the README and 49 service tests are committed and pass; this attempt fixed, test-first, a cancel that landed on another instance and left the GPU training, and a final state shown before it was saved. What remains: `gcloud auth login` (gcloud and ADC both need reauthentication), then the one Cloud Build that builds the image and runs the GPU verify job, row 94 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md). The service deploy is order 347's.

Order 161 (Forge with a keyboard and a screen reader) moved in on 2026-12-08 from [../incomplete/](../incomplete/). The run measured /forge and /forged with axe (including the finished-model state the anonymous audit never reaches) and fixed seven problems test-first: Reset view did nothing for the keyboard, the viewer description sat where focus never lands, the /forged turntables were dead Tab stops, the format menu stayed open over Download GLB, the rig timer and the walk companion links failed contrast and target size, Generate covered the engine buttons on a phone, and "/" on /forged swallowed the character in text fields. The dev-server audit is 0 serious or critical and the 18-test browser suite passes. What remains: push and the deploy, row 95 of [production-100-OWNER-ACTIONS.md](../finish/_context/production-100-OWNER-ACTIONS.md).
