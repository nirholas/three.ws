# studio: progress log

Handoff log for the `studio-` campaign: one work order per open row of [docs/3d-studio-roadmap.md](../../../docs/3d-studio-roadmap.md) (orders `002` to `065` in [../../incomplete/](../../incomplete/)), plus the Grok build-queue items in that page. The orders are independent: none needs another to run first. Append a dated entry when you stop, finished or not: the order, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## 2026-12-18: filed

One order per roadmap row and Grok queue item, written from the roadmap as of commit 1bb54d9d. Nothing built yet by these orders.

## 2026-12-19: order 019, Grok exact lip sync (done)

Shipped on main (none of it is live until the owner deploys):

- `4732683092` catalog: `XAI_TTS_URL`, `XAI_TTS_MODEL` (ledger key `xai-tts`; `POST /v1/tts` takes no model id), $15 per 1M characters from docs.grok.com/developers/models, read 2026-12-19.
- `3c813c852c` `api/_lib/xai-tts.js`: `synthesizeXaiSpeech`, `XaiTtsError` kinds, speech-tag stripping, ledger on the `voice` lane. Fixture `tests/fixtures/xai/tts-with-timestamps.json` (docs example plus the live no-key bodies).
- `97843ec1cd` `POST /api/tts/grok` (zod, TTS rate limits, 503 `grok_tts_unavailable` with `fallback`), Grok provider row on a new `xai` billing rung, `/api/tts/voices` reports the lane.
- `66abfe00c8` `src/voice/timed-visemes.js`: timeline from xAI timings on the shared letter table, `playTimedSpeech` on the audio clock minus output latency (`outputLatencySec` now shared with `StreamSpeechPlayer`).
- `998667c6bc` `<agent-3d voice-provider="grok">` (`src/runtime/grok-tts.js`, `tts-voice`, `voice:lane`, browser-voice fallback).
- `b145f8d89d` `/lipsync` gains "Grok (exact timing)" and an honest lane line; the demo avatar never loaded (meshopt GLB through a bare GLTFLoader), fixed test-first.
- `a978aebaa6` docs (voice-grok, web-component, grok-sdk, voice README, roadmap tick) and changelog.

Measured: Step 0 both `api.x.ai` and `api.grok.com` answer 401 without a key; a dummy bearer gets 400 "Incorrect API key provided" (the client reports `auth`). Local `node server/index.mjs` with no key: `POST /api/tts/grok` 503 with the documented shape, validation 400 with `issues`, Grok row unavailable in `/api/tts/catalog`. Browser on Vite 5019: the option is listed, the Grok request gets 503 and the page names the next lane. On 2026-12-19 production `/api/tts/speak` answered Cloudflare 502 after about 30 s, and headless Chromium has no speech voice, so no lane could make sound in that run. Order tests: 8 files and 77 tests pass, plus 2 in `tests/lipsync-tts-demo-meshopt.test.js`.

Left: owner deploy. Outside this order: the production `/api/tts/speak` 502, and the red files in the full suite listed in the run report.

## 2026-12-19: order 028, P6 image nodes in Forge Workflows (built; production deploy left)

Shipped on main (none of it is live until the owner deploys):

- `741373548f` `POST /api/forge-image-edit`: the shared Grok image-edit endpoint (sign-in, SSRF-checked image URLs, own limiter `forge:image-edit` 40/h, 503 `image_edit_unavailable` without Grok).
- `10852ec9fc` `POST /api/forge-image` and `api/_lib/forge-image-steps.js`: `generate` (the same text-to-image ladder Forge uses, or Grok), `edit`, `guided`, `inpaint` (Grok answer blended back only inside the mask, unmasked pixels byte-identical), `upscale` (Lanczos resize labelled "Resize (not AI)", 4096 px cap). Limiter `forge:image-step` 60/h; provider pacing answers 429 `queued: true`.
- `188ca4c7ac` the Image palette group (Text to image, Edit image, Inpaint, Upscale, Guided image), page executors, the Inpaint mask painter, image previews with Download on cards, the `grok_image` catalog tool, the `text-image-model` template, and the same nodes in headless runs (`api/_lib/workflow-runner/image-steps.js`).
- `1b35fdeb11` docs (`docs/forge-workflows.md#image-steps`, node and template rows, code map) and changelog. `7bee1290cb` roadmap P6 ticked.
- `d52a219c29` fix found in the browser proof: a painted mask left Re-run from here disabled until something redrew the inspector (test-first).

Measured: upscale models on this devbox under load, onnxruntime-node CPU: Real-ESRGAN General x4v3 (BSD-3-Clause, 4.8 MB) 0.74 CPU-s per 128 px tile, Swin2SR lightweight x2 (Apache-2.0, 8 MB) 1.9 CPU-s per tile, so about 75 CPU-s for a 1024 px image; shipped as a resize. Live calls: one keyless text-to-image (Pollinations 200 in 4.5 s), one local resize (1.9 s); keyless `POST api.x.ai/v1/images/edits` and `/generations` both 401 `unauthenticated:no-credentials`. Zero 3D generations. Browser proof on 5028 (template run 19 s, inpaint 13.6% of pixels changed for a 14% mask, edit, Grok-offline palette, phone list): no console errors. Scoped suites 13 files, 251 tests green.

Left: owner production deploy (`deploy/oracle/up.sh`), after the staging check of main `837fc1d03c` on the Oracle host.

## 2026-12-19: order 038, R4 material node canvas, library and materials by prompt (built; owner migration and deploy left)

Shipped on main (none of it is live until the owner deploys):

- `26f022923a` `src/shared/node-canvas/view.js`: zoom, fit, pinch and wire maths moved out of Forge Workflows and shared by both node editors.
- `c6e38edfb8` `src/scene-studio/tsl-graph-schema.js` (typed ports, ranges, `validateGraph`, `migrateGraph` for version 1 graphs, `toJsonSchema`), the three presets and the canvas core.
- `8a9b96ad6c` `POST /api/material-graph` (`api/_lib/material-graph-llm.js`: xAI Responses API with a strict json_schema on `GROK_BUDGET_MODEL`, free chain otherwise or on any xAI failure, one repair round, 422 with the errors) and `/api/material-library` with migration `20261219152245_material_graphs.sql` (not applied).
- `ac5166ca6f` the Nodes tab: canvas, List view, presets, live preview, describe box, library panel.
- `f7e297e6ba` MCP `build_material_graph` on `/api/mcp-3d` ($0.01). `4b37697996` Agent tab `build_material`.
- `257f5ce8fb` fix found in the browser: the viewport's classic WebGLRenderer threw on a node material (Apply and Undo broke), and a saved scene holding one could not load after a reload. Apply now switches Project > Renderer to WebGPU; node materials save as a plain stand-in carrying the graph and are compiled back on load (test-first).
- `216ed13d3f` fix: Export and Share wrote node materials as matte white; the live material now carries the graph's constants for GLTFExporter (test-first).
- `0851fde513` docs, `7f0661f0be` changelog, `81d5e54ee4` e2e budget, `4591c336fe` stale `three://models` price test fixed (outside the order, red on main since the 2026-12-17 billing commit).
- Independent review, then fixes (each test-first): `45d812fe07` hostile kinds (`constructor`, `__proto__`) gave 500s and crashed the canvas, model output could carry a texture URL, the MCP tool pasted texture data URLs into prompts; `d26a29ba3f` the library list returned every full graph (hundreds of MB per call possible), now graph-free with `GET ?id=`, a read limit and a 50 MB per-account budget; `0924e831f5` one unrestorable material no longer stops the rest.

Measured: the one live xAI call (exact route request, 26324 bytes, dummy key) got HTTP 400 "Incorrect API key provided", which the lane treats as auth_failed and falls back. No-key path, 3 prompts on the free chain (kilo:super nemotron), all valid with no repair: rusty iron 14 nodes in 20.4 s, purple lava veins 21 nodes, green jade 3 nodes. Tests: 14 vitest files (227 tests) plus `test:gate-3d` (951) green; Playwright `tests/e2e/scene-studio-node-canvas.spec.js` 3 of 3 (wire, refuse a wrong type, apply, undo, redo, reload; every preset compiles on WebGL 2; List view and 400 px). Dev server notes: `node_modules` is shared, so run Vite with a private `cacheDir` under `.cache/`, and the editor takes about 160 s to boot on a cold cache.

Left: owner applies migration `20261219152245_material_graphs.sql`, then deploys (`deploy/oracle/up.sh`). Until the deploy, the describe box and the library say they are not available yet; after it and before the migration, only the library does (503).

## 2026-12-19: order 021, Grok Forge suites on a full install (done)

Ran the multi-view and Forge API suites in a fresh clone under `/tmp` after a clean `npm ci` (Node 24.24.0, npm 11.21.3, exit 0). Nothing in them was red, so there was nothing of this campaign's to fix.

- First run, commit `62f7595fd`: `tests/forge-multi-view-fail-open.test.js`, `tests/forge-turnaround-xai.test.js`, `tests/xai-image.test.js` 3 files, 57 of 57 in 25 s. `npx vitest run tests/api/forge-` 107 files, 3,235 of 3,235 in 290 s. None failed or skipped.
- Final run, commit `d19760e74` (second clean `npm ci`): multi-view 57 of 57; `tests/api/forge-` 110 files, 3,314 of 3,314 in 291 s. One vitest-pool warning, "Timeout terminating forks worker" for `tests/api/forge-retention-rules.test.js`, appeared while two other sessions ran full suites; alone the file passed 24 of 24 twice with no warning, so it is machine load, not a test fault.
- `tests/api/forge-protected-lanes.test.js` 41 of 41. `npm run forge:lanes` at 15:17 UTC: only `trellis_selfhost` protected (by name); `trellis_nvcf` 405 done, 113 failed (78.2%), open. Production `fc91e3dd5` already contains c593d3b and 6de32f7.
- Full `npx vitest run` (context only): stopped at 18:27 UTC when the host shut the session down, so no totals. Reds it reached, each re-run alone: `tests/api/agent-memory.test.js` "accepts bearer token when session is absent" (403, expected 200) is already fixed on main by `8e9ab3254c`; `tests/x402-batch-settlement.test.js` has 4 failures, still red on `207f1d9fdd` (lines 326, 472, 567, 603: no redemption, channel balance '0' not '4000', cron pass not ok, 7 rows not 6). That is x402 payment code, outside this campaign: reported, not fixed.

Commits: `14a4ad497e` (verified line in `docs/grok-sdk.md`, roadmap item ticked and its stale "undeployed" note corrected), `00f20f8f44` (`grok-sdk` and `3d-studio-roadmap` registered as internal docs in `scripts/audit-docs.mjs`, which cleared the two audit findings on files this order touched). Left: nothing for this order. `npm run audit:docs` still reports 6 findings in other sessions' new docs (5 missing from `data/pages.json`, one dead link in `ios/docs/MAC-SETUP.md`).

## 2026-12-19: order 028, staging check and follow-up fixes

Main `837fc1d03c` was built with `BUILD_ONLY=1 deploy/oracle/up.sh` on the Oracle host and run as a separate staging container behind a quick tunnel (production untouched; container and release removed afterwards). On staging, signed out: `/forge/workflows` and the new template load, the Grok nodes read Offline (`grok_image` unavailable), a template run stops at Text to image with the sign-in action, the phone list shows the image steps, and `/api/forge-image` and `/api/forge-image-edit` answer 401 `sign_in_required`. The desktop page audit of the first 120 routes found four confirmed errors; three are already on production (listed below), the fourth was Office's telemetry host failing DNS from the audit machine.

Fixes pushed since the entry above, each test-first:

- `0b2cdd3bd9` a signed-out image step shows the sign-in action without sending a request that can only answer 401 (no console error).
- `191a009e9a` an image too large or damaged to decode answers 422 `image_unreadable` with the reason instead of a 500.
- `b96d69ebe3` a headless image step stops after five busy answers or twenty pacing waits instead of staying pending forever.
- `5c5b86d105` the mask painter's screen-reader label and the docs name E (erase) and the undo shortcut.
- `c1184c431c` `/api/gateway/discord-activity-config` answers 200 `configured: false` when unwired, so `/discord-activity` stops logging a failed 503.

Found, not fixed (outside this order): `/wardrobe` reads its catalog from the `three-ws-garments` Google Cloud bucket, which answers 403 since that billing account closed, and no copy exists on R2; `/temporary` gets 503 from `/api/community/worlds` because its third-party integration is not configured; `tests/mcp-workflows.test.js` and `tests/mcp-unified-registry.test.js` fail because `list_workflows` and `run_workflow` have no MCP tool policy row yet (P2 work in flight).

Left: owner production deploy of a main that includes these commits (production serves `abea5ea3`, which has none of them).

## 2026-12-19: order 022, G7 edit one part of a generated model (first slice built; owner deploy of the panel left)

Shipped on main:

- `d6c84d32ab` `api/_lib/glb-region-replace.js`: face selections (faces, named part, world box), the cut (index lists only, so vertex arrays stay byte-identical; shared meshes un-shared first), the oriented-box fit (yaw-only PCA, four yaws, per-axis scale, thin axes protected) under node `edited_<n>`, region renders. 17 tests, including the byte-identical assertion.
- `abea5ea38c` `POST/GET /api/forge-region-edit` over `api/_lib/region-edit-job.js`: one step per GET (reference via Grok edit of three region renders with a key, the keyless text-to-image ladder otherwise; one `/api/forge` image-to-3D job with the caller's credentials; fit, validate, store, append to the lineage with `refKind: "region"`), R2 state with an If-Match lease, HMAC job tokens, one hourly tool use refunded on failure. 21 tests.
- `451022f802` MCP `regenerate_region {mesh_url, part_name|bbox, instruction}`, polled through `generation_status`; catalog, pricing, policy table, golden fixture and count markers. 5 tests. `614da57aee` count corrections for another agent's mcp-studio tool, committed apart.
- `08a4e67019` the panel (`src/forge-region-edit.js`): brush, pick part, keyboard part list, tap-to-pick on touch (said in the UI), server stages and elapsed time, before/after, Undo through the Iterate strip (`forge:version-adopt`, `forge:lineage-changed`), designed failed state. Selection logic DOM-free in `src/shared/region-select.js` (8 tests). Renders on demand. Panel copy and the Iterate kind copy go through the Forge i18n bridge.
- `d3e00f89a3` fix found on the way: the Forge i18n coverage test was red on main (Asset Studio header link, nine new Reel strings from the Video node).
- `78bea1449f` docs (`docs/forge-region-edit.md`, `docs/forge.md`, STRUCTURE row, page index) and changelog.

Measured: production serves `abea5ea3`, so `/api/forge-region-edit` is live: `?health=1` answers `available: true, drawer: text-to-image`, an unsigned POST answers 401. No signed-in live run: this machine has no QA session, so zero live generations were spent. Browser proof on Vite 5022 with only `/api/forge-region-edit` intercepted, on real public models: nothing selected, selecting (brush, 4,431 faces sent as the file's own triangle numbers), working (server stages), done (version strip Original then v1 Part, before/after, Undo back to the source), failed (stage named, model unchanged, Try again and Change the selection), phone (tap picks a piece, brush hidden with the note). No page errors; console warnings only from the existing `cinematic-render.js` (RGBELoader) and software GL. Tests: the 19 files that import the changed modules, 385 tests, green, with `forge-protected-lanes` 41/41. The full `npx vitest run` was cut off three times by session restarts on a host at load 50 to 90, so no full-suite comparison was recorded.

Remaining slices:

1. Weld the seam between the kept surface and the new part (CSG or a stitched boundary).
2. Blend textures across the seam.
3. Several regions in one edit.
4. A generator conditioned on the surrounding shape, not only a picture of the part.
5. Edit a part on `/m/<id>` model pages.
6. Register the edited model as its own creation row (gallery, share).
7. Pick the forward axis by silhouette match, not only the smallest yaw.
8. A signed-in live proof once the panel is deployed (at most 2 generations).

Left: owner production deploy of a main that includes `08a4e67019` (`deploy/oracle/up.sh`), which puts the panel and `regenerate_region` live.

## 2026-12-19: order 006, P2 run saved Forge workflows by API and MCP (built; production deploy and migrations left)

Shipped on main (none of it is live until the owner deploys and applies the two migrations):

- `7b2c40b6f3` saved workflows: migration `20261219152500_forge_workflows.sql`, `api/_lib/forge-workflows-store.js` (graph screened by the page's own parser, private/unlisted/public, 200 per account), `api/workflows.js` list/read/save/delete.
- `6f623bf9a6` headless runs: migration `20261219160000_forge_workflow_runs.sql`, `api/_lib/workflow-runner/` (server executors, leased advance that replays the page runner, idempotent submits, crash resume from cache, deadline per check), `POST /api/workflows/<id>/run`, `GET /api/workflows/runs/<run_id>`, `.../cancel`, vercel.json rows. `65a50bf824` the Video node headless (Grok only).
- `941ad82101` `list_workflows`, `run_workflow`, `workflow_run_status` on /api/mcp-studio, /api/mcp-grok and /api/mcp-3d from one handler (`agent-tools.js`); `ebd7fb206f` golden and safety audits guard them; `473d80df4a` catalog, tool history and counts.
- `131ad93bd4` `npm run e2e:xai-mcp -- --workflow <id>`: three.ws key in the remote MCP tool's documented `headers`; without an xAI key it sends the exact request and stops at xAI's 401.
- `2a8b605eff`, `7b6de78c59` Save to account and the Run by API panel on /forge/workflows (copyable curl, poll, MCP and Grok examples, saved list with open and delete, `?workflow=<id>`, signed-out and refused-save states).
- `849888e3da` `scripts/workflow-run-live-check.mjs` and `scripts/forge-workflows-account-check.mjs`. `c93960defc` docs and changelog.
- `207f1d9fdd` fix found on the way (test-first): a triangle Repair-and-simplify or Simplify-only Remesh was refused although api/forge-remesh.js runs it in process; it now runs with the worker down, other settings say what needs the worker.

Measured: migrations apply clean on a fresh isolated PGlite (no skipped statements in either). Tests: workflows-store 12, workflow-runs 17, mcp-workflows 12, forge-workflows suites 164 together, MCP suites 149, protected lanes 41, all green. Live run through the real handler with every step call to three.ws: run `2c4f64d0-e579-4387-bbab-18ce92399822` done on the first call, output `https://three.ws/avatars/fox.glb` HEAD 200 `model/gltf-binary`, zero generations, zero edit calls; a quad Remesh graph gets the live catalog's 422. xAI no key: `HTTP 401 {"code":"unauthenticated:no-credentials"}`. Browser on port 5006: 24/24 account-panel checks, no console errors from the page. The full `vitest run` was started twice and killed both times with the session, so there is no whole-suite comparison against Step 0.

Found, not fixed (other orders' work): /api/mcp-studio/teams is in `.well-known/mcp.json` but not in the MCP census (tests/tool-schema-portability.test.js red); `render_model_video` lacks a when-to-use sentence (tests/mcp-tool-quality.test.js red); the /forge page still hides Optimize when the remesh worker is down although triangle optimize runs in process.

Left: the production deploy and applying `20261219152500_forge_workflows.sql` and `20261219160000_forge_workflow_runs.sql`, when the owner decides. Owner, 2026-12-19: nothing goes to staging or to users until every feature is tested internally, and users get no xAI usage before then. BYOK is fine, the platform key is not. One path here would spend the platform key once it is installed: the headless Video node's Grok engine calls /api/v1/models/hero-clip, which uses GROK_API_KEY (as the page's Grok Video node and render_model_video do). With the key held it answers 503 and the step says Grok is unavailable; before the key is installed, those Grok paths need to move to the user's own key or stay off. The Grok proof command runs only locally. Until a deploy, /api/workflows answers 404 on three.ws.

## 2026-12-19: order 020, Grok quality critique loop (built; production deploy left)

Shipped on main (none of it is live until the owner deploys):

- `3c872254b1` critic `api/_lib/model-critique.js`: one rubric, one schema (verdict, issues with view, region, severity 1 to 3, evidence, fix), fixes limited to real studio tools (unknown ones dropped and counted), Grok through the Responses API with a strict JSON schema, else the platform vision chain on a labelled contact sheet, else `unavailable` with the frames. Tests `tests/model-critique.test.js`.
- `5bc1379700` fix runner `api/_lib/critique-fixes.js`, region box to UV mask `api/_lib/critique-region-mask.js` (silhouette IoU 0.97 to 0.98 against real renders, all six views), loop `api/_lib/model-critique-loop.js` (safe fixes only, stops clean, no improvement, max rounds, pending, deadline; lineage kept). Tests `tests/model-critique-loop.test.js`, `tests/critique-region-mask.test.js`.
- `c9b4193020` `POST /api/3d/critique` + GET discovery, daily caps for reviews (40) and fix runs (10), MCP `critique_model` on the full and Grok studio surfaces with the frames as image blocks labelled per view; kept off the reviewed ChatGPT listing. Deadline-aware critic so a host never drops the call. Tests `tests/api-3d-critique.test.js`, `tests/mcp-studio-critique.test.js`.
- `dab2c6e3cc`, `2fb8b46041` owner "Review this model" panel on `/m/<id>` (`src/model-review.js`): skeleton grid, issues pinned to views, a button per fix, Apply safe fixes. Test `tests/model-review-panel.test.js`.
- `55d1f01bbc` `docs/3d-critique.md`, `scripts/critique-model.mjs`, links from the MCP, studio, Grok, Grok SDK (new vision row) and 3D Vision docs, roadmap ticked, changelog, pages and STRUCTURE entries.
- `dc0f9ed9b8`, `68fa38a10f` owner rule of 2026-12-19: Grok reviews only on the caller's own saved xAI key; the platform key serves internal accounts only (`api/_lib/critique-grok-key.js` over the shared `hostXaiAllowed`).

Measured: the six critique test files pass (61 tests). Local `POST /api/3d/critique` on https://three.ws/avatars/default.glb returned six real frames, geometry stats and a schema-valid answer naming its critic, in 119 s; local studio and Grok `tools/list` include `critique_model`, ChatGPT does not. Browser check on vite 5020 (a real public creation, harness marked it owned): idle, skeleton and result states render, console clean apart from the comments endpoint the local API cannot serve without a database. Grok with no key, real six-image request (386 KB): no credentials 401 `unauthenticated:no-credentials`, dummy bearer 400 `invalid-argument`.

Not proven live: a platform-vision review. The only keyless lane (Kilo, Nvidia free models) answered 503 "content safety screening is temporarily unavailable" all afternoon, and production `/api/vision` answers a Cloudflare 502 to every POST. When either recovers: `node scripts/critique-model.mjs https://three.ws/avatars/default.glb --critic platform-vision`.

Found, not fixed: production `/api/vision` POST 502 after about 18 s (GET is fine); the Magic Brush texture worker is down in production, so `retexture_region` answers unavailable there.

Left: the owner's production deploy (and resubmitting the ChatGPT listing if `critique_model` should join it).

## 2026-12-19: order 015, W3 navmesh and walk_to (built; owner migration and deploy left)

Shipped on main (none of it is live until the owner deploys):

- `bbb2a5c648` shared scene-component registry and runtime (`src/shared/scene-components/`), the contract later orders build on.
- `3bf30a9d94` `src/shared/navmesh/`: Recast bake (`@recast-navigation/core` + `/generators` 0.44, MIT, about 2 MB WASM, lazy-imported), worker above 50 ms, `findPath` / `closestPoint`, `walkTo`, bytes round trip, the `navigable` component and NavGraph upgrade.
- `24dff36a0b` `/walk` control: `place` moves, `nav_state` reporting, `api/_lib/walk-control.js`, MCP `walk_session_open` / `walk_to` / `walk_state` on `/api/mcp`, migration `20261219120000_walk_control_nav_state.sql` (not applied; polls tolerate its absence). Fixed test-first: `controlUrl` pointed at the `/walk` landing page instead of `/temporary`.
- `c3d3ddedd4` fix (test-first): static parts of a skinned model baked as floor.
- `7d25d4840b` `/walk` bakes each world in a worker and plans every tap, control move and voice walk; Talk with GrokRealtime function tools `walk_to`, `list_places`, `stop_walking`; Type instead.
- `f206630059` Scene Studio Navigation tab, Play click-to-walk through an `APP.Player` `runtimeFactory` (both copies, vendor README), Agent tab `bake_navmesh` / `walk_to`.
- `48c67cf2f9` docs (`docs/navmesh.md`, links from scene-studio, voice-grok, grok-sdk, mcp), `f09cec5fca` changelog and `/docs/navmesh` + `/docs/grok-sdk` in pages.json.
- `8beac37156` fix (test-first): Play only offered click-to-walk for scenes already baked. `8b0eb9d627` `nav_state` written only when it changes.
- `0df6ae471a` fix from the browser proof: on screens up to 640 px the touch action cluster covered Talk; Talk now sits first, and its no-key message offers the visitor's own xAI key (the broker on main is BYOK). `9ef77a3e59` docs and changelog say the same.

Measured: bakes (Node 24, warm WASM) wall scene about 120 ms, flat 23 m disc 230 ms, `/walk` gallery 300 to 630 ms in the page's worker, rolling terrain 1.6 to 3.6 s; cost follows cells and relief. No-key live proof 2026-12-19: `mintClientSecret` with a dummy key got xAI's 400 "Incorrect API key provided"; no header got 401 "No credentials presented". Unit suites: 11 files, 132 tests, plus MCP golden, catalog, counts, safety and tools gates. Browser on 5015 (this devbox at load 40 to 110, 0.15 to 0.8 fps in software GL): `/temporary?control=` move behind the gallery pedestal planned (0,0) (-0.7,3.16) (-0.8,3.96) (-0.4,4.36) (0,4.7), kept 0.75 m from its centre, polls reported walking then arrived; Type instead with the broker and xAI socket stubbed at the network boundary from the documented fixtures produced `function_call_output` {status walking, eta_s 6} then `response.create`, and the avatar walked toward the old shade tree; `/scene` bake, overlay, Play, click behind a wall: "Arrived: 6.1 m" (straight across is 4 m). Screenshots in `studio-shots/w3/`. MCP `tools/list` through the dev server (API from this tree) lists the three walk tools with their annotations.

Left: owner applies migration `20261219120000_walk_control_nav_state.sql`, then deploys (`deploy/oracle/up.sh`). Grok voice on `/walk` stays internal or BYOK per the owner's rule; no platform key anywhere user-reachable.

## 2026-12-19: order 030, P9 video node in Forge Workflows (built; production deploy left)

Shipped on main (none of it is live until the owner deploys):

- `e499e32346` the **Video** node (`src/forge-workflows/video.js`, executor, card player, Save to three.ws), Forge Reel's headless `renderReelVideo` and the `orbit_rise` and `push_in` moves, the "Model to turntable video" template.
- `89f757d61d` `render_model_video` on the 3D Studio MCP (own engine: the server APNG turntable and six stills; grok engine through `api/_lib/hero-clip-start.js`, the hero-clip core moved out of the endpoint). `9369184b46` catalog, history and counts.
- `39a3fff3e7` docs (`docs/forge-workflows.md#video`, hero-clips cross-link, MCP doc) and changelog. `95715846ba` roadmap P9 ticked.
- `4c074fc7ae`, `54f4faf344` hero clips spend the platform key only for internal (admin) accounts. Then, after the owner's rule that no user gets the platform xAI key yet, staging included: `d6de943c74` the key gate on every Grok lane (`api/_lib/xai-key-gate.js`: the server holds the key out of `process.env` and opens it per request for admins only; BYOK untouched) and `3dcc9cf9c2` its doc with the internal live check.

Measured: browser proof on Vite 5030, headless Chromium 1260 with WebCodecs H.264: own turntable 4 s and push-in 4 s, each H.264 1280x720, 30 fps, 120 frames, 4.000 s (1,346,789 and 648,432 bytes); with an intercepted 503 `clips_unavailable` the Grok path rendered the reveal on the device (905,215 bytes, same format) and the card said "Grok video is not available here; rendered on your device." With an internal key (owner-provided, held in a mode-600 file, never in env or git): one live lite clip through the hero-clip path in 23 s, 736x400, 24 fps, 97 frames, a clean 360 degree turn, $0.08; and one live call per other Grok lane, all working (table in `docs/ops/xai-credits.md#internal-live-check-2026-12-19`). Order tests green; full unit suite run in ten shards, red files are all outside this order (named in the run report).

Found, not fixed: the turnaround-view instruction ("Same camera distance and framing") makes Grok drop the body and tail of a long subject seen from the front; it feeds the protected TRELLIS lane, so the fix needs the owner's yes.

Left: owner production deploy (`deploy/oracle/up.sh`).

## 2026-12-19: order 015 follow-up, live Grok run on the walk voice tools (internal)

The owner's internal xAI key (mode 600 on the devbox, never in git, app.env, staging or production) drove the W3 voice walk against `grok-voice-latest`: typed and spoken sessions in Node on the product's own `GrokRealtime`, walk tools and place matcher, then `/temporary?env=park` in Chromium from a 127.0.0.1 Vite with only the broker POST answered by a freshly minted secret. About nine minutes of voice.

Fixed on main: `afc9fc4f2d` (Grok ignored "walk finished" news sent as a system item, so `GrokRealtime#reportEvent` sends it as a marked user item, also used by `/voice/grok/world` model notes; a `response.create` xAI never started is asked for once more after 8 s; `completed` transcripts with `status: in_progress` are partials, so a spoken line shows once), `1df0fbea2a` (walk companion excluded from `/temporary`, the open Talk panel hides the corner stack, the log follows a streaming reply), `3711815248` (docs/navmesh.md live-run section, voice docs, changelog). Final live page run: walk_to the far benches, avatar walked the baked path, "We've made it to the far benches" 1.6 s after arrival, no page errors. 125 tests across 10 suites green after rebase.

Left: nothing for this follow-up. Owner gates unchanged: migration `20261219120000_walk_control_nav_state.sql`, then deploy.
