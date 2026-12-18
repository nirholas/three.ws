# Studio M5: Bake high-poly detail into a low-poly model (normal map, ambient occlusion, vertex color to texture) after decimate

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/009-studio-m5-texture-baking-step.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/009-studio-m5-texture-baking-step.md`.

**Priority:** P1. **Area:** mesh processing. **Dev port:** 5009. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row M5 ("Texture baking: high-poly detail to a low-poly normal map, vertex color to texture, AO bake. Bake step after decimate so game-ready models keep their detail", size M, phase Now).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-009` (not a branch) and delete it (`git push threews :refs/wip/studio-009`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), run `git diff --staged` before each commit, never `git stash`, reset or revert files you did not change, re-read a file right before editing it, and commit your own finished work promptly. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: the test fails for the reported reason, then passes.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commit messages).
- Stop-and-ask gates (do everything else around them and batch every ask into ONE message at the end): production deploys, publishing packages or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and any commit whose diff references a crypto project other than $THREE.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. When the checkout has no room, work in a worktree or a fresh `git clone --filter=blob:none` under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Own the stack: open-source code in our bundle or on our own servers. A new npm or pip dependency must carry a permissive license (MIT, BSD, Apache-2.0, ISC, MPL-2.0), be pinned, and be justified in the commit message.
- Public copy and docs promise only what the product really does. Every three.ws page honors Global Privacy Control.
- Production runs on the Oracle server `three-ws-amd`, deployed only through `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, and only by the owner. Nothing you push is live until the owner deploys; `curl -s https://three.ws/api/version` names the live commit. Say so in the report.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration gets a fresh UTC timestamp and is listed as an owner step.
- No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` plus every doc the change makes stale; run `npm run build:pages` after a changelog edit and stage what it regenerates).
- UI work meets a senior design review: hover, focus and active states, designed empty, loading and error states, keyboard accessible, usable at 400 px wide, verified in a real browser (headless Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` when there is no GPU).
- Start a dev server only on this order's port: `npx vite --port 5009 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `009` (M5), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

## Forge protected lanes (binding)

Owner directive 2026-11-26; the full rule is `docs/ops/forge-protected-lanes.md`. **A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

- **Measure first:** `npm run forge:lanes` (reads `https://three.ws/api/nvidia/stats`). A lane with 20 or more finished jobs and 85% or better success in the last 7 days is protected.
- **Protected by name:** `trellis_selfhost`. Do not edit `workers/model-trellis/`, its entries in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the body the API sends it, or how its job is polled.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a lane, and fixes before or after a lane that leave the request it receives unchanged for inputs that worked before.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask the owner in the final message. Keep working on everything else.
- **Hosting facts (measured 2026-12-18 about 18:20 UTC; re-measure):** production is the Oracle server `three-ws-amd`. Google Cloud and Cloud Run are gone (billing closed 2026-12-10), so older docs and orders that say "Cloud Run" or "`npm run deploy:gcp:full`" are out of date on hosting. `/api/nvidia/stats` showed `trellis_nvcf` at 393 done and 109 failed in 7 days (78.3%) and `trellis_selfhost` at 0 jobs (no GPU host). `GET https://three.ws/api/forge?health=1` reported every editing worker (`remesh`, `lato2`, `stylize`, `segment`, `rembg`, `text2motion`, `rig`, `texture`) as `unconfigured`. The only workers re-homed on Oracle are CPU containers: the OpenUSD exporter (`https://usd.three.ws`, `deploy/oracle/usd-export.sh`, commit `41b57980`) and the multiplayer server.
- **Hot Forge files:** `api/forge.js`, `api/gpt-forge.js` (a deliberate clone of `api/forge.js`), `api/_lib/forge-tiers.js`, `src/forge.js`, `api/forge-remesh.js`. Prefer a new module plus a one-line call site.

**Live budget (binding):** **no generations and no server GPU.** Baking here is CPU ray casting with `three-mesh-bvh` (in a module worker in the browser, in a worker thread in Node). Inputs are public models from `GET https://three.ws/api/forged` and fixtures built in tests. Do not call production editing endpoints.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "M5 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/mesh-ops/ api/_lib/glb-bake.js api/_lib/glb-unwrap.js src/mesh-ops/bake.js src/mesh-ops/uv-unwrap.js 2>&1
grep -n "bake\|normalMap\|aoMap\|occlusion" src/mesh-ops/*.js api/_lib/glb-optimize.js api/forge-remesh.js api/forge-gameready.js src/forge-workflows/node-types.js 2>/dev/null | head -30
grep -n "def _bake_texture\|def _unwrap\|def _dilate" workers/remesh/main.py
grep -n '"three-mesh-bvh"\|"meshoptimizer"\|"mikktspace"\|"@gltf-transform' package.json
npx vitest run tests/mesh-ops.test.js tests/api/forge-remesh-optimize.test.js 2>&1 | tail -5
```

**UV unwrap dependency.** Baking needs a UV atlas on the low-poly mesh. If `src/mesh-ops/uv-unwrap.js` exists (roadmap row M4, order 008), use its `unwrapMesh({ positions, indices, normals? }, { resolution, padding }) -> { positions, indices, uvs, vertexRemap, charts, stats }`. If it does not exist, build the smallest version of exactly that module and signature (xatlas compiled to WASM from a permissively licensed npm package, loaded lazily from our origin), commit it on its own first, and leave its metrics, server step, node and MCP tool to that order. Never create a second unwrapper.

## What is known (re-verify)

- **Browser mesh tools:** `src/mesh-ops/core.js` (repair, weld, Taubin smooth, meshoptimizer decimate), `worker.js` (module worker), `client.js`, `panel.js` (`mountMeshTools`, mounted by `src/forge-optimize.js` and `src/model-page.js`), `gltf.js`. Decimating today throws the high-poly detail away; nothing bakes it back.
- **Server:** `api/forge-remesh.js` runs a GLB triangle optimize in-process via `api/_lib/glb-optimize.js` (keeps UVs, materials, rig), everything else goes to `workers/remesh` (`unconfigured` in production). The worker's `_bake_texture` in `workers/remesh/main.py` transfers base color from the source texture onto an xatlas atlas by barycentric lookup on the nearest source face, with `_dilate` edge padding. It bakes color only: no normal map, no AO, no vertex color.
- **Game-ready export:** `api/forge-gameready.js` (engine presets in `api/_lib/gameready-package.js`) depends on the remesh worker for retopology and FBX; its `topology: "tri"` is "smart low-poly".
- **Libraries already in `package.json`:** `three-mesh-bvh` 0.10.1 (CPU BVH raycasting, also used by `src/viewer.js`), `meshoptimizer`, `@gltf-transform/core|extensions|functions`. three.js ships `BufferGeometryUtils.computeMikkTSpaceTangents`, which needs the `mikktspace` WASM module.
- **Workflows:** `src/forge-workflows/node-types.js` (`NODE_TYPES`, `PALETTE` `process` group), `executors.js`; docs `docs/forge-workflows.md`. **MCP:** `api/_mcp3d/catalog.js`; the per-file pattern is `api/_mcp3d/tools/openusd.js`.

## Tasks

1. **Isomorphic baker.** Create `src/mesh-ops/bake.js` (no DOM): `bakeMaps({ high, low, maps, size, samples, cage? }) -> { normal?, ao?, color?, stats }` where `high` and `low` are `{ positions, indices, normals, uvs?, colors?, texture? }` and `low.uvs` is the atlas. For each texel covered by a low-poly triangle in UV space, cast along the interpolated low-poly normal (both directions, from a cage offset sized from the bounding box diagonal) into a `three-mesh-bvh` BVH of the high-poly mesh, and write:
   - **normal:** tangent-space normal map in the MikkTSpace basis of the low-poly mesh (the basis glTF viewers use), 8-bit RGB;
   - **ao:** cosine-weighted hemisphere rays against the high-poly mesh (default 32 samples, deterministic seeded sequence), stored in the R channel of an occlusion texture;
   - **color:** base color from the high-poly's vertex colors or its own texture at the hit point.
   Dilate every map past island borders (port the idea of `_dilate`), and report coverage, miss rate and time.
2. **Run it off the main thread.** In the browser, run through the existing `src/mesh-ops/worker.js` (chunked rows, real progress events, cancel). In Node, run in a `worker_threads` worker so a request never blocks the event loop. Bound the work: a measured cap on `size` x `samples` x high-poly triangles with a clear error past it.
3. **GLB wrapper.** `api/_lib/glb-bake.js`: `bakeGlb(highBytes, lowBytes | null, opts)`. With only one input, decimate a copy first (reuse `glb-optimize.js`, keep its limits), unwrap it (task 0 module), bake, and write the maps into the low-poly material (`normalTexture`, `occlusionTexture` using the atlas channel, `baseColorTexture`), encoded PNG or WebP. Keep the rig.
4. **Server step.** `POST /api/forge-remesh` accepts `bake: { normal?: true, ao?: true, color?: true, size?: 1024 }` alongside triangle `simplify`/`full` for GLB input and runs in-process after the optimize (smallest diff in this hot file; logic in `api/_lib/glb-bake.js`). Same auth, rate limit, idempotency, refund and storage path as the in-process optimize.
5. **Mesh tools.** In `src/mesh-ops/panel.js`, after Decimate, a "Keep detail (bake)" option with the three map toggles and a size select, a progress bar fed by real worker progress, before and after comparison, and undo.
6. **Workflow node and MCP tool.** `bake` node ("Bake detail") in the `process` group taking two mesh inputs (`high`, `low`, where `low` may be left empty to decimate in place); MCP tool `bake_textures` in `api/_mcp3d/tools/mesh-bake.js`, registered in `api/_mcp3d/catalog.js`.
7. **Prove it keeps detail.** `tests/mesh-ops-bake.test.js`: a bumpy high-poly sphere and its smooth low-poly twin (the normal map is non-flat exactly where the bumps are), a box inside a box (AO darker in the crevice), a vertex-colored mesh (color map matches the vertex colors within a tolerance), seeded and deterministic. Then on your dev server, decimate three public Forge models to 5% and render each three ways (high-poly, low-poly unbaked, low-poly baked) from the same camera with the headless SwiftShader browser; report the mean pixel difference to the high-poly render for unbaked vs baked. Baked must be closer; put the numbers and the screenshot paths (scratchpad) in the report.
8. **Docs:** a "Bake detail" section in `docs/forge-workflows.md` and the mesh tools part of `docs/forge.md`, `docs/mcp.md` for the tool, changelog entry, tick M5 in the roadmap.

## Definition of done

- `npx vitest run tests/mesh-ops-bake.test.js tests/mesh-ops.test.js tests/api/forge-remesh-optimize.test.js` plus your new API test pass.
- The three-model before and after pixel-difference numbers are in the report, and baked beats unbaked on every model.
- `bake_textures` is listed by `api/_mcp3d/catalog.js` and a vitest runs it end to end on a local GLB.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-009*'` prints nothing.
- The progress-log entry is appended to `prompts/finish/_context/studio-PROGRESS.md` and pushed.
- This file is moved with `git mv` to `prompts/archive/` in its own closing commit, or carries a dated `**Status (YYYY-MM-DD):**` line naming the owner step that remains.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Work in `/tmp` (a worktree or `git clone --filter=blob:none https://github.com/nirholas/three.ws`), `npm ci --cache /tmp/npm-cache`, push after every piece. |
| Push rejected (non-fast-forward) | `git pull --rebase`, re-run your tests, push again. Never force. |
| Another session edited the same file | Re-read it, re-apply your smallest diff, commit at once. |
| A test you did not touch is red | Show it red at Step 0. Fix it only if it blocks your own verification; otherwise name it under "Found, not fixed". |
| No GPU or no WebGPU in headless Chromium | WebGL: `--use-gl=swiftshader --enable-unsafe-swiftshader`. WebGPU: the software-adapter launcher in `scripts/lib/bench-browser.mjs` (`--adapter swiftshader`). |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server, and list the deploy as an owner step with the exact `deploy/oracle/up.sh` command. |
| A worker is `unconfigured` in production | Build the path behind its env var, prove it by running the worker on this machine (or in a local container), and list hosting it on Oracle as an owner step. |
| The work seems to need a paid service, an account or a rented GPU | Stop-and-ask gate. Build everything around it and put the single ask in the final message. |
| An install fails for disk or network | Use `/tmp/npm-cache` (or `pip --cache-dir /tmp/pip-cache`), retry once, then record the failure and continue with what is installed. |
| A request answers 429 with a wait | Wait the stated time once. Never hammer. |
| The QA session is needed and expired | `npm run audit:web:login`. Never run `audit:web:provision` when `.env` already holds the pair. |
| `mikktspace` WASM will not load in Node or the worker | Compute MikkTSpace-compatible tangents with the three.js utility in the browser and a matching JS port server-side; a test compares both on one mesh. |
| Bake is too slow at 2048 with 64 AO samples | Measure, set a cap per tier, default to 1024 and 32 samples, and say so in the response. |
| The low-poly drifts outside the high-poly so rays miss | Cast both directions from a cage offset; report miss rate; the test asserts it stays under 1% on the fixtures. |

## Report

End the session with this, as short lists (no tables, no em or en dashes):

1. **Step 0:** the trimmed output, and what it showed already existed (and therefore was skipped).
2. **Commits pushed:** hash and subject of each, plus `git log origin/main --oneline -5`.
3. **Tests:** each command run and its pass or fail summary; measurements with numbers.
4. **Live vs main:** the commit production runs (`/api/version`) and the plain statement that nothing from this order is live until the owner deploys.
5. **Owner steps:** batched in one list, each with its exact command (deploys, migrations, hosting a worker, anything gated).
6. **Judgment calls:** one line each.
7. **Found, not fixed:** file and evidence for each.
8. **Progress log:** the entry you appended.
