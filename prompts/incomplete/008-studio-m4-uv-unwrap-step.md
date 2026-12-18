# Studio M4: UV unwrap any mesh with low stretch, as a server step, a workflow node, an MCP tool and a mesh-tools button

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/008-studio-m4-uv-unwrap-step.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/008-studio-m4-uv-unwrap-step.md`.

**Priority:** P1. **Area:** mesh processing. **Dev port:** 5008. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row M4 ("UV unwrap: server step (and node) that unwraps any mesh with low stretch", size M, phase Now).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-008` (not a branch) and delete it (`git push threews :refs/wip/studio-008`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5008 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `008` (M4), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

## Forge protected lanes (binding)

Owner directive 2026-11-26; the full rule is `docs/ops/forge-protected-lanes.md`. **A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

- **Measure first:** `npm run forge:lanes` (reads `https://three.ws/api/nvidia/stats`). A lane with 20 or more finished jobs and 85% or better success in the last 7 days is protected.
- **Protected by name:** `trellis_selfhost`. Do not edit `workers/model-trellis/`, its entries in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the body the API sends it, or how its job is polled.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a lane, and fixes before or after a lane that leave the request it receives unchanged for inputs that worked before.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask the owner in the final message. Keep working on everything else.
- **Hosting facts (measured 2026-12-18 about 18:20 UTC; re-measure):** production is the Oracle server `three-ws-amd`. Google Cloud and Cloud Run are gone (billing closed 2026-12-10), so older docs and orders that say "Cloud Run" or "`npm run deploy:gcp:full`" are out of date on hosting. `/api/nvidia/stats` showed `trellis_nvcf` at 393 done and 109 failed in 7 days (78.3%) and `trellis_selfhost` at 0 jobs (no GPU host). `GET https://three.ws/api/forge?health=1` reported every editing worker (`remesh`, `lato2`, `stylize`, `segment`, `rembg`, `text2motion`, `rig`, `texture`) as `unconfigured`. The only workers re-homed on Oracle are CPU containers: the OpenUSD exporter (`https://usd.three.ws`, `deploy/oracle/usd-export.sh`, commit `41b57980`) and the multiplayer server.
- **Hot Forge files:** `api/forge.js`, `api/gpt-forge.js` (a deliberate clone of `api/forge.js`), `api/_lib/forge-tiers.js`, `src/forge.js`, `api/forge-remesh.js`. Prefer a new module plus a one-line call site.

**Live budget (binding):** this order needs **no generations and no GPU**. Unwrapping is CPU work. Inputs are finished public models from `GET https://three.ws/api/forged` plus small fixtures you build in tests. Production does not have your code until the owner deploys, so do not call production editing endpoints at all.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "M4 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/mesh-ops/ api/_lib/glb-unwrap.js src/mesh-ops/uv-unwrap.js src/mesh-ops/uv-metrics.js 2>&1
grep -n "unwrap\|xatlas" src/mesh-ops/*.js api/forge-remesh.js api/_lib/glb-optimize.js src/forge-workflows/node-types.js src/forge-workflows/executors.js api/_mcp3d/catalog.js 2>/dev/null | head -30
grep -n "def _unwrap\|def _bake_texture\|operation" workers/remesh/main.py | head -20
curl -s 'https://three.ws/api/forge?health=1' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(s).editing?.remesh)))'
npm view xatlas-three version license 2>/dev/null; npm view xatlasjs version license 2>/dev/null; npm view xatlas-web version license 2>/dev/null
npx vitest run tests/mesh-ops.test.js tests/api/forge-remesh-optimize.test.js 2>&1 | tail -5
```

If `src/mesh-ops/uv-unwrap.js` already exists (order 009, texture baking, builds the smallest version of it when it runs first), extend it; never create a second unwrapper.

## What is known (re-verify)

- **Browser mesh tools:** `src/mesh-ops/` (`core.js` repair, weld, smooth, decimate; `worker.js` runs them in a module worker; `client.js` talks to it; `panel.js` exports `mountMeshTools(host, { onChange })`, mounted by `src/forge-optimize.js` and `src/model-page.js`; `gltf.js` reads and writes the GLB). Tests: `tests/mesh-ops.test.js`, `tests/mesh-ops-draco-no-eval.test.js`. There is no UV operation today.
- **Server mesh processing:** `api/forge-remesh.js` (`POST /api/forge-remesh { mesh_url, remesh_mode, operation, ... }`) runs a GLB triangle optimize in-process through `api/_lib/glb-optimize.js` (`optimizeGlb`, `OPTIMIZE_LIMITS`, `OptimizeError`) and hands everything else to `workers/remesh` at `GCP_REMESH_URL`, which production does not have (`unconfigured`). Tests: `tests/api/forge-remesh-optimize.test.js`, `tests/forge-remesh-mirror.test.js`.
- **xatlas already lives in the worker:** `workers/remesh/main.py` `_unwrap(mesh)` calls `xatlas.parametrize` and `_bake_texture(...)` transfers the source base color onto the new atlas, but only inside `quad` and `lowpoly` modes. Nothing exposes "just unwrap".
- **Workflows:** `src/forge-workflows/node-types.js` (`NODE_TYPES`, `PALETTE` with a `process` group of `remesh`, `rig`, `segment`, `stylize`, `gameready`; a node with `tool:` is greyed out by `nodeUnavailable` when the live catalog has no worker), executors in `src/forge-workflows/executors.js`, runner in `runner.js`. Tests: `tests/forge-workflows-*.test.js`. Docs: `docs/forge-workflows.md`.
- **MCP:** tools are listed in `api/_mcp3d/catalog.js`; `remesh_model` lives in `api/_mcp3d/tools/studio.js` (hot file). `export_openusd` in `api/_mcp3d/tools/openusd.js` is the pattern for a tool in its own file.
- **Storage:** results are written with `putObject` / `publicUrl` from `api/_lib/r2.js`, the same way `api/forge-remesh.js` stores an optimized GLB.
- glTF allows several UV sets: `TEXCOORD_0`, `TEXCOORD_1`, and every `textureInfo` has a `texCoord` index, so new UVs can be added without breaking an existing texture.

## Tasks

1. **One unwrapper, browser and Node.** Create `src/mesh-ops/uv-unwrap.js`, an isomorphic module (no DOM, no three.js import) with `unwrapMesh({ positions, indices, normals? }, { resolution, padding, maxChartArea? }) -> { positions, indices, uvs, vertexRemap, charts, stats }`. Back it with xatlas compiled to WebAssembly from a permissively licensed npm package (check the candidates Step 0 printed: license, size, whether it runs in Node and in a module worker without network). If none fits, build xatlas (MIT, `https://github.com/jpcy/xatlas`) to WASM yourself with Emscripten into `vendor/xatlas-wasm/` with its license and a build script, and say so in the report. The WASM loads lazily, once, from our own origin.
2. **Stretch you can measure.** Create `src/mesh-ops/uv-metrics.js` (pure): per-triangle L2 and Linf stretch (Sander et al. 2001), area-weighted mean, the 95th percentile, flipped-triangle count, chart count and atlas utilization. "Low stretch" means: area-weighted mean L2 stretch at most 1.1 and zero flipped triangles on the fixture set; record the real numbers you get.
3. **GLB wrapper.** Create `api/_lib/glb-unwrap.js` (`unwrapGlb(bytes, opts) -> { bytes, report }`) on `@gltf-transform` (already a dependency): unwrap every mesh primitive, split vertices where the seams need it (keep every other attribute, skin weights and morph targets included, remapped through `vertexRemap`), and choose the channel: an untextured primitive gets the atlas in `TEXCOORD_0`; a textured one keeps its `TEXCOORD_0` and the material keeps sampling it, and the atlas goes to `TEXCOORD_1` (ready for AO, lightmaps and baking), unless the caller passes `channel: 0`, in which case the response says the existing textures no longer map. The report carries the metrics from task 2 per primitive.
4. **Server step.** In `api/forge-remesh.js`, accept `operation: "unwrap"` for GLB input and run it in-process through `glb-unwrap.js` before the worker routing, with the same auth, rate limit, idempotency, charge-refund and storage path the in-process optimize already uses. Smallest diff in this hot file; the logic stays in `api/_lib/glb-unwrap.js`. Non-GLB input (OBJ, FBX, PLY) goes to the worker: add `operation == "unwrap"` to `workers/remesh/main.py` reusing `_unwrap`, with a pytest beside `test_remesh.py`.
5. **Workflow node.** Add `uvUnwrap` ("Unwrap UVs") to `NODE_TYPES` in the `process` palette group, with params `resolution` (512, 1024, 2048), `padding` and `channel` (auto, 0, 1). It runs through the server step (it must not be greyed out just because the remesh worker is unconfigured: it does not need the worker for GLB). Executor in `executors.js`, tests next to `tests/forge-workflows-runner.test.js`.
6. **MCP tool.** `unwrap_uvs` in a new `api/_mcp3d/tools/mesh-uv.js`, registered in `api/_mcp3d/catalog.js`: input `{ mesh_url, resolution?, padding?, channel? }`, output the new GLB URL and the stretch report. Document it in `docs/mcp.md`.
7. **Mesh tools button.** In `src/mesh-ops/panel.js` add "Unwrap UVs", run in the existing module worker through `uv-unwrap.js`, with undo like the other operations and a checker-texture preview toggle so a person can see the stretch. Designed busy, done and error states.
8. **Tests.** `tests/mesh-ops-uv-unwrap.test.js` (cube, UV sphere, a torus, a mesh with a hole, a skinned mesh: attributes survive, metrics under the thresholds, no flips) and `tests/api/glb-unwrap.test.js` (channel rules, textured input keeps its look, idempotency). Then run the real thing on at least five public models from `/api/forged` on your dev server and put their metrics in the report.
9. **Docs.** Add an "Unwrap UVs" section to `docs/forge-workflows.md` and the mesh tools part of `docs/forge.md`, the changelog entry, and tick M4 in `docs/3d-studio-roadmap.md`.

## Definition of done

- `npx vitest run tests/mesh-ops-uv-unwrap.test.js tests/api/glb-unwrap.test.js tests/mesh-ops.test.js tests/api/forge-remesh-optimize.test.js tests/forge-workflows-runner.test.js` passes.
- `cd workers/remesh && python -m pytest test_remesh.py -k unwrap` passes (or, if the worker's Python deps cannot install on this disk, the report says so and shows the failing install line).
- The five-model metrics (mean L2 stretch, p95, flips, charts, utilization, time) are in the report.
- `unwrap_uvs` appears in the tool list from `api/_mcp3d/catalog.js` and a vitest calls it end to end against a local GLB.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-008*'` prints nothing.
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
| No WASM xatlas package fits (license, Node support) | Build xatlas to WASM with Emscripten into `vendor/xatlas-wasm/` with its MIT license and a reproducible build script. |
| A mesh is too large to unwrap inside the request time | Refuse above a measured triangle limit with a clear message naming the limit, and route larger meshes to the worker path. |
| Skinned or morphing meshes break when vertices split | Remap every attribute through `vertexRemap`; the test with a skinned mesh must prove bones still deform. |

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
