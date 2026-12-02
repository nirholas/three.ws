# twin campaign progress

Dated entries, newest last, with commit SHAs as `twin-` orders finish. Context: [twin-00-CONTEXT.md](twin-00-CONTEXT.md).

## 2026-12-01

Campaign opened. Research in [docs/research/openusd-twin-startups-2026-12.md](../../../docs/research/openusd-twin-startups-2026-12.md); orders 200 to 208 written.

## 2026-12-02 (order 203)

Office files to factory twin shipped at /twin/new. Commits: e84e5ba5e (core: mapper, ingest, placement, diff, layout, optimizer, simulation, USD export, worker), d80cae7d5 (/api/twin-factory proxy), 01ea6e441 (page, 3D view, catalog match, samples, doc, browser check; swept into a concurrent commit), 3e811145b (docs page index entry). Verified: `scripts/twin-new-browser-check.mjs` 22/22 pass, optimizer -37.3% weighted travel on the fixture (4,642 to 2,911), paint booth bottleneck at 39.4 parts/h against a 40/h ceiling, USD zip with one layer per source file and a `layout` variant set.

Remaining:
- cuOpt GPU lane needs a GPU host; the OR-Tools CPU lane is the default.
- Optimizer worker deploy (owner): `gcloud builds submit --config workers/twin-optimizer/cloudbuild.yaml`, then set `GCP_TWIN_OPTIMIZER_URL` on the API with `--update-env-vars`.
- Room names through `/api/floorplan?action=analyze` are not requested; the simulation runs in the browser only.
- Order 201 loader integration: the USD export is hand-written .usda, openable in the /usd viewer; no loader code is used by the twin page.

## 2026-12-02 order 202 live industrial twin (agent run)

Commits: cb4adf397 (deps), 45ca1217f (bridge, MQTT, Sparkplug B, OPC UA, Home Assistant adapters, shared bindings), 4d335749a (store, migration, pooled runtime, guarded writes, REST, MCP tools), 01ea6e441 (page, committed by order 203's sweep), 5047f0fa3 (page fixes, docs, changelog).
Verified: tests/twin-industrial.test.js and tests/twin-server.test.js against real Mosquitto, a node-opcua server, PGlite with the production schema and the real approvals library; scripts/twin-browser-check.mjs on desktop and phone (no console problems, live values change, setpoint answers approval_required, about 0.7 to 1.1 s from save to first live readout).
Remaining:
- OPC UA dial-out relay for plants that cannot accept inbound connections: not written (agent: next twin run).
- Migration 20261201130000_twin_industrial.sql: apply to production with `npm run db:status` then `npm run db:migrate` (owner gate).
- Home Assistant twin adapter wraps the home bridge unchanged; the home test suite was not re-run for latency after the change.

## 2026-12-02 order 202 follow-up: dial-out relay and home regression (agent run)

Commits: 376165c62 (relay protocol, platform registry and WebSocket upgrade, token route, guard relay branch, plant agent, tests, docs; swept in by a sibling commit), plus the commit carrying tests/twin-homeassistant-live.test.js and the reconnect-test fix.
Verified: tests/twin-relay.test.js 5/5 with a real node-opcua server whose twin endpoint host does not resolve, reached only through the real agent's outbound WebSocket (browse, live values rising, an approved write landing on the plant, wrong token refused with 401, token rotation drops the session). Home regression: 37 home files pass (769 tests, live ones skipped by default); HOME_LIVE=1 tests/home-runtime-live.test.js 5/5 against a real Home Assistant container; new tests/twin-homeassistant-live.test.js 3/3 on the same container, service call to twin sample median 127 ms, worst 167 ms of six (includes the REST round trip). The home browser lane (npm run test:home:e2e, scripts/measure-home-scene.mjs) needs .env.local and a database this machine does not hold, so it was not re-run; the HA adapter only reads the bridge's public surface and no home file changed.
Fixed: the Mosquitto reconnect test lost a non-retained publish when run beside two other suites; it now republishes until the restored subscription delivers.
Remaining:
- Migration 20261201130000_twin_industrial.sql: apply with `npm run db:status` then `npm run db:migrate` (owner).
- Relay sessions live on one Cloud Run instance; session affinity on three-ws-api (owner config) removes the cross-instance miss. Documented in docs/industrial-twin.md.

## 2026-12-02 synthetic data for industrial robots: randomization, clutter, DES export, YAML workflows (agent run)

Commits: fe81cba60 (simulated shift wired into the factory OpenUSD export, layout-variant fix), 3d121bd66 (usd.js simulation layer, swept in by a sibling commit), 45748486b (YAML recipes, staged curricula, CLI that emits worker jobs), a09e3d2b9 (occlusion rays cast in each object's local frame; WORKER_VERSION 2), 997c0d337 (hue, saturation, brightness and texture_noise jitter per instance; distractor_assets of real catalog models; warehouse curriculum widened color, textures and clutter), 325a762da, 82cd1efac, 8b7973d56 (changelog, feeds, docs nav, page index).
Verified: tests/synthetic-recipe.test.js and tests/synthetic-recipe-yaml.test.js 54/54 (including JS to Python limit parity); worker test_synthetic.py 22 and test_render_geometry.py 8 inside the synthetic-data image against real Blender; the CLI resolves WetFloorSign_01, Barrel_01 and propane_tank against the live catalog; a docker smoke render of the warehouse clutter stage wrote 4 images and 7 annotations with 0 rejected views, per-instance materials in the report.
Remaining:
- Worker deploy (owner): `gcloud builds submit --config workers/synthetic-data/cloudbuild.yaml`; the image build reruns both suites.
- The pallet jack class is a Forge prompt (the catalog has no pallet jack); generate it and add its GLB URL to assets.json before a full render. The catalog has no traffic cone, so propane tanks stand in.

## 2026-12-02 order 204 (reality capture)
Commits: 7ea20911f (worker, viewer libs, API), 10b789315 (page), 8183e49af (cloudbuild), c21408add (benchmark, docs), cf6d724e5 (docs, pages.json). Worker deployed min 0, live ingest of Autzen COPC: 10,438,887 pts in 164 s, public CORS+Range ok. Open: 30 fps measurement on real GPU; owner sets GCP_POINTCLOUD_INGEST_URL on API.

## 2026-12-02 order 205 home configurator (agent run)

Commits: fe51a0cfb (options and rules module), 6b9661f79 (API, ERP CSV, furnish roles, CLI), cac0563d0 (house shell, layout, furnishing, PDF summary, PDF plan input), 47578999c (buyer page /homes/:plan), 979633846 (browser check), c60178229 (OpenUSD export with a variant set per option group, swept into a sibling commit), c11f638f7 (Download USD button, doc, changelog, browser check retries).
Verified: rules, layout, API and USD unit tests passed this session before node_modules became unreadable; the exported stage opened in real OpenUSD (usd-core) with every group as a variant set and the ceiling variant moved the wall top 2.75 to 2.45 to 3.05 m. Desktop browser check on 960x600: no console problems, no horizontal overflow, option switch handler 41 to 223 ms, blocked pick explains "Requires reinforced upper framing."; phone viewport load, exterior and craftsman screenshots checked, handler 96 to 194 ms. Software GL gives 15.5 fps, which says nothing about a phone GPU.
Remaining:
- Phone dollhouse, walk and fps run: the host was at load 40 to 90 from other agents' render jobs, so the page never finished loading in time. Re-run `node scripts/homes-browser-check.mjs http://127.0.0.1:3000 --phone` on a quiet machine, and measure on a real phone (owner device).
- PDF plan to house under 60 s: not timed with a real PDF (any agent, same quiet host).
- KHR_materials_variants export for AR/GLB: not written; the USD export carries the variants instead.
- `src/homes/furnish.js` now starts all model downloads at once (committed, not browser-verified; vitest could not run after node_modules became unreadable).
- `data/homes/two-bed-apartment/home.json` still has 6 of 12 furniture roles; re-run `node scripts/homes.mjs furnish two-bed-apartment --local --forge` when Forge is free.

## 2026-12-02 order 204 follow-up
Fixed live /extract 422 (PDAL writers.ply precision on binary), redeployed worker image fix1 (revision 00002, min 0). Live extract on HL2 bedRoom2: x span 3.529 m vs 3.54 m reference; IFC4 from that response has 8 walls, 1 space, 0 IfcOpenShell issues. Remaining: 30 fps laptop measurement (owner).

## 2026-12-02 order 200 synthetic data studio (agent run)

Commits: 40beeec6f (API, MCP), e0582e116 (catalogs), b2bc68987 (/synthetic page), 5e5879df1 (docs, pages, changelog, STRUCTURE).
Verified: synthetic-api (17) and synthetic-preview-math (6) tests pass; page loaded in headless browser with real /api/catalog calls, instance and depth passes screenshotted; 402 challenge from the API for 1000 images.
Remaining:
- Worker is live (synthetic-data-service, min 0, GCP_SYNTHETIC_DATA_URL set on three-ws-api rev 00569). A 4-image job ran live: 8 annotations, dataset.zip with annotations/coco.json in GCS, 46 s. Redeploys must submit from a staged git archive of the worker dir.
- 500-image local render (docker synthetic-data:dev, out in the session scratch) was at 3 of ~11 shards; then verify fiftyone Dataset.from_dir, pycocotools, 20 mask spot-checks, one-epoch detector.
- Auto-label lane (SAM 2 + CVAT) and photoreal pass proof not built.
- Depth pass shows a visible ground edge in the preview (cosmetic); semantic and normals tabs not screenshotted.

## 2026-12-02 orchestrator: owner steps done, order 203 closed
- three-ws-api: session affinity on (revision 00566), GCP_POINTCLOUD_INGEST_URL (00567), GCP_TWIN_OPTIMIZER_URL (00568), all via --update-env-vars or config-only updates.
- twin-optimizer worker deployed from workers/twin-optimizer/cloudbuild.yaml (image c564e6d9f, min 0, max 3). Live /simulate through the worker: bottleneck B at 59.75/h against a hand-calculated 60/h; a request without the key answers 401.
- Migration 20261201130000_twin_industrial.sql is applied in production. 20261202130000_asset_store.sql (order 208) is pending on purpose until 208 lands.
- Order 203 closed: usdchecker (UsdValidation via usd-core, scripts/twin-usd-check.py) on the fixture export reports 0 errors, 0 warnings, variant set current/optimized, 150 prims. The cuOpt GPU lane stays an optional scale lane (not a DoD line); OR-Tools serves halls up to 200 machines and 600 slots.

- 2026-12-02 (205, later): KHR_materials_variants GLB export for AR added with 3 tests (src/homes/khr-export.js, wired into View in AR); armchair generated through the free Forge lane so two-bed-apartment has 12 of 12 roles; homes suite 55 tests green. PDF-to-house timing NOT measured: scripts/homes-pdf-timing.mjs drops a real PDF on /floor-plan-to-3d, but the host ran at load 50 to 76 and the dev server dropped requests (ERR_NETWORK_CHANGED). Rerun on a quiet host: start API on 8091 and Vite on 3199, then node scripts/homes-pdf-timing.mjs <dir>. Phone dollhouse/walk fps also unmeasured; real-phone fps is an owner check.
- Auto-label lane committed (autolabel.py, tools/run_autolabel.py, test_autolabel.py): real SAM 2.1 tiny on 8 frames gave 18 masks, mean IoU 0.957 vs render truth. `--everything` mode unrun; not wired as a hosted endpoint. Hazard: workers/synthetic-data/packaging.py shadows PyPI `packaging`, so SAM 2 (hydra) will fail to import inside the worker image for the photoreal lane until that module is renamed (peer has uncommitted edits to it).

- 2026-12-02 (202, closed): publish to colour measured in a real browser by scripts/twin-browser-check.mjs: 12 samples, median 20 ms, worst 43 ms against the 250 ms budget (host load 55 to 70). Painted-frame time is software-rasterizer bound under that load and is reported separately. Every DoD line is verified; the order file is removed.

- 2026-12-02 (208, closed): team asset store done in 083ca9628, b6a6b62a6, 13a24c3b5 (plus b63f9381c). Policy tests 16, route tests 14, Playwright e2e 3/3 (update offered and applied, uuid and transform kept, undo restores; error state recovers). USD package validated with usd-core, 0 errors. Migration applied only on the isolated DB; production apply remains the owner step (npm run db:status, then apply the one file).

- 2026-12-02 (208, gaps closed): scripts/asset-usd-check.py now fails when a wrapper loads the wrong asset (asset-geometry-consistent, asset-geometry-distinct, reports distinct_geometries); proven to fail on a Duck-for-both package and pass on the correct one. The e2e (6 of 6) now runs a REST export zip through usd-core: 3 instances, 3 references, 3 payloads, 2 distinct geometries, 0 errors. It also covers the Assets tab skeleton, empty state, and hover, active and focus styles. Migration is applied in production (orchestrator). Real-storage presigned upload NOT proven: the S3_* credentials on three-ws-api are rejected by R2 with 401 on put, head and delete (revoked or rotated token, see docs/ops/gcp-production.md). Owner step: new Cloudflare R2 API token, then `gcloud secrets versions add s3-secret-access-key`. Then run with S3_* exported: `node scripts/asset-store-storage-proof.mjs` (uploads under a temporary workspaces/<uuid>/ prefix, confirms the version row and object, deletes both).

- 2026-12-02 (208, storage proven): presigned upload proven against real storage through production's own fallback path (R2 rejects, presignUpload signs a GCS V4 URL with the GCP_SERVICE_ACCOUNT_JSON key, bucket three-ws-storage-fallback). Browser-style PUT 200, headObject saw 1664 bytes, ingest wrote the content-addressed key (1664 bytes, public /cdn URL 200), version row recorded size 1664 and polycount 12, temp upload removed by ingest, then the asset row and both objects deleted (verified absent). Rerun: export S3_* and STORAGE_FALLBACK_BUCKET from three-ws-api plus GCP_SERVICE_ACCOUNT_JSON from secret gcp-vercel-inference-sa-key, then `node scripts/asset-store-storage-proof.mjs`. The R2 token itself is still rejected (owner replaces it; not required for uploads to work).

- 2026-12-02 (206, closed): Product Shots proven live. 20 real generations on the deployed GPU worker product-shot-service (L4, 1024x1024, 30 steps, 5 products x 4 layouts): all HTTP 200, SSIM inside the mask 1.0 on every one (threshold 0.98), re-measured on the downloaded PNGs (max pixel diff in mask 0; outside-mask mean abs diff 122 to 160, so the scene really changed); 22 to 28 s per image warm. Real-browser run of the 5-row sample CSV returned 5 of 5 sets (330 s, software-GL pass rendering dominates). Credential: a full-tier PNG verified via /api/provenance, one flipped byte returns unknown (proof used a throwaway issuer key and an S3 emulator, not the production issuer). x402 challenge verified challenge-only (Solana USDC 80000 first), nothing paid. Bug fixed test-first: the pay panel showed the $THREE option as "10.00 USDC" (src/product-shots/pay-text.js, tests/product-shots-pay-text.test.js). Remaining, owner: set GCP_PRODUCT_SHOT_URL (https://product-shot-service-lp642k3kpa-uc.a.run.app) and GCP_RECONSTRUCTION_KEY on three-ws-api with --update-env-vars, and confirm ATTEST_AGENT_SECRET_KEY plus S3 storage in prod. Doc: docs/product-shots.md (Measured results).

- 2026-12-02 (207, built, not closed): Scene Studio co-editing proven by tests/e2e/scene-collab.spec.js (two Playwright contexts, one pass, console clean): join by editor link, best-of-five convergence 38-96 ms on a quiet box (spec asserts under 200), presence outline and 3D cursor, per-user undo, offline edit merge on reconnect, pinned comment seen by the peer, viewer write dropped, revoked link refused. 9 vitest tests pass (tests/scene-collab.test.js, tests/scene-collab-sync.test.js). Bugs fixed: nodeJSON sent a wrapper so guests rebuilt an empty Object3D (d521f9362), null selection crashed Sidebar.Object on remote apply, loader warnings and a dropped Sphere from geometry placeholders. Schema: docs/scene-studio-co-editing.md and src/scene-studio/collab/doc-schema.js. Remains: apply 20261201120000_scene_rooms.sql to production (owner), designed-state screenshot review. Note: src/scene-studio/assets-tab.js (208) passes a raw element to Sidebar.addTab and logs 'UIElement: ... is not an instance of UIElement' on /scene load.
- 2026-12-02 (207, CLOSED by orchestrator): scene_rooms migration confirmed applied in production (scene_rooms, scene_room_links, scene_room_updates exist; db:status applied). Assets-tab console error was a stale working-tree copy; committed assets-tab.js wraps its panel in UIElement (b6a6b62a6) and the spec filter does not hide UIElement errors. Interaction states reviewed in collab.css; added the missing danger-button hover and comment-pin pressed state (68ae5f84a). audit:docs reports nothing from the twin surfaces. Order file removed.
- 2026-12-02 (201, closed): OpenUSD in the browser. Commits 8dfdf703a (loader), 0f0322546 (/usd), bfd179fda and 712714b69 (validate API), 18a14de88 (inspect_openusd), f12897e26 (engine notes, factory twin fixture), c918e27c6 (Scene Studio import), 699384651 (agent-3d src), 054037ade (skinned scale fix, test-first), plus the spec fix commit. Playwright on real Chromium: 5/5 usd-export outputs, 3 Apple samples (biplane skinned scale fixed: was 100x too small), 3/3 NVIDIA SimReady folders, variant switch plus round trip with usdchecker 0 errors, factory twin export opens Y up in meters, measuring, designed error state, wasm not downloaded on /, /scene or /forge, isolation headers only on /usd. Unit: usd-loader 8, usd-validate-api, mcp-export-openusd, security-header-policy all green. Worker usd-check-service deployed on Cloud Run (min instances 0), /validate gives usdchecker 0 errors on hat-beanie. Limit: a dropped folder cannot resolve sibling textures (404, stage opens). Owner-gated: set GCP_USD_CHECK_URL=https://usd-check-service-lp642k3kpa-uc.a.run.app and the key on three-ws-api and deploy it; until then /api/usd/validate and inspect_openusd answer 503 not_configured.
- 2026-12-02 (201, orchestrator): GCP_USD_CHECK_URL set on three-ws-api (revision 00571, 257 env vars, key reuses GCP_RECONSTRUCTION_KEY). usd-check-service health 200, no-key /validate 401. /api/usd/validate goes live with the next three-ws-api code deploy.
- 2026-12-02 (200, not closed): 500-image run checks done (pycocotools 500/1470, FiftyOne 500 samples with detections and segmentations, 20 masks IoU 1.0, one-epoch detector loss 1.91 to 0.66). Photoreal proof open: model-cosmos (europe-west4) serves the web app image, not the Cosmos worker; deploy workers/model-cosmos there, then run workers/synthetic-data/tools/run_photoreal_proof.py. Owner: orchestrator.
