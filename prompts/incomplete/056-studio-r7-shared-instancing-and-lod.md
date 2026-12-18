# Studio R7: A shared instancing and automatic LOD helper for large scenes, used by worlds and Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/056-studio-r7-shared-instancing-and-lod.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/056-studio-r7-shared-instancing-and-lod.md`.

**Priority:** P3. **Area:** real-time rendering. **Dev port:** 5056. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R7 ("Instancing and automatic LOD for large scenes. Today: LODs in Asset Studio. To do: shared helper used by worlds and Scene Studio", size M, phase Later).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-056` (not a branch) and delete it (`git push threews :refs/wip/studio-056`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5056 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `056` (R7), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** browser-only plus Node tests. No generations, no server work.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R7 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/render/instancing.js src/render/lod.js src/render/inspector/ 2>&1
grep -n "^export\|class \|InstancedMesh\|LOD\|impostor" src/asset-studio/scatter.js src/asset-studio/model.js | head -30
grep -n "^export\|MSFT_lod\|DEFAULT_LOD_LEVELS" packages/glb-tools/src/lod.js | head
grep -rln "InstancedMesh\|BatchedMesh\|new LOD(" src/ --include=*.js | head -30
grep -n "lod\|LOD" src/splat-stage.js | head -5
grep -rn "MSFT_lod" src/ --include=*.js | head
npx vitest run tests/asset-studio.test.js tests/pointcloud-lod.test.js packages/glb-tools/test/lod.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **Asset Studio already does this, privately:** `src/asset-studio/scatter.js` (`InstanceStore` with one shared instance-matrix buffer per LOD bucket, `PlantRuntime` holding LOD meshes as `InstancedMesh`es plus an impostor quad, `Scatter` that sorts instances into LOD buckets per camera, `DEFAULT_RANGES`), `src/asset-studio/model.js` (LOD1 at a quarter of the triangles, never below about 300, simplified with meshoptimizer WASM; `scaledModelParts(cached, scale, low)`), `src/asset-studio/export.js` (Unity-style `_LOD0/_LOD1/_LOD2` names, `exportWorldGlb` writing `InstancedMesh` parts). Docs `docs/asset-studio.md`, `src/asset-studio/README.md`. Tests `tests/asset-studio.test.js`.
- **Offline LOD chains:** `packages/glb-tools/src/lod.js` (`DEFAULT_LOD_LEVELS` LOD0 1.0, LOD1 0.5, LOD2 0.15 with screen coverage, `MSFT_LOD_EXTENSION_NAME = 'MSFT_lod'`), tests `packages/glb-tools/test/lod.test.js`. Nothing at runtime reads `MSFT_lod` (confirm at Step 0).
- **The consumers named by the row:** worlds (`/play`, entry `src/game/play-entry.js` and the modules under `src/game/`; Scene Forge, `pages/scene-forge.html` with `src/scene-forge/main.js`) and Scene Studio (`/scene`, `src/scene-studio/main.js`, vendored editor never edited). Step 0's `InstancedMesh` list shows which already instance by hand.
- **Measuring:** the render kit is `src/render/` (`createRenderLoop`, `createFrameGovernor`). If the performance inspector exists (`src/render/inspector/stats.js` with `rendererStats` and `createFrameTimer`, roadmap R6), use it for numbers; otherwise read `renderer.info` directly. Do not build the inspector here.

## Tasks

1. **Instancing helper.** `src/render/instancing.js`: `autoInstance(root, { minCount = 4, batched = 'auto' }) -> { report, restore() }` that groups meshes sharing geometry and material (by identity, then by a geometry hash for duplicated loads), replaces each group of at least `minCount` with one `InstancedMesh` (or a `BatchedMesh` for many different geometries sharing a material when `batched` allows), keeps per-instance color where present, keeps raycasting working with an `instanceId -> original object` map (`resolvePick(hit)`), and `restore()` puts the originals back exactly (editors need that). Skinned and morphing meshes are skipped with a reason in the report.
2. **LOD helper.** `src/render/lod.js`: `buildLod(mesh, { levels, screenCoverage }) -> LOD` generating levels at runtime with meshoptimizer simplify (reuse what `src/asset-studio/model.js` does; share the code, do not copy it) in a module worker with a cache keyed by geometry hash; `lodFromGltf(gltfScene)` that honors `MSFT_lod` when a file already carries levels (as `packages/glb-tools` writes them); `createLodUpdater(camera, roots)` that switches by projected screen coverage with hysteresis so levels do not flicker. Works with instancing: an instanced group switches LOD per bucket, the way `Scatter` does.
3. **Asset Studio on the shared helper** only where it is a pure move: if `scatter.js` and `model.js` can import the shared simplify and bucket code with identical output (its tests and a screenshot compare prove it), switch them; otherwise leave Asset Studio as is and say why.
4. **Worlds.** Use both helpers where the world loads many repeated props: `/play` (find the loader of world props under `src/game/`) and Scene Forge scenes (`src/scene-forge/main.js`). One consumer per commit, each measured before and after on the same camera path: draw calls, triangles, frame time mean and p95.
5. **Scene Studio.** A sibling module `src/scene-studio/optimize-scene.js`: a "Large scene optimization" toggle in Project settings (added from outside the vendor files) that applies `autoInstance` and LOD in Play mode and in Share output, never to the editable scene graph (selection and undo keep working on originals); the outliner is untouched.
6. **Tests.** `tests/render-instancing.test.js` (grouping, thresholds, pick mapping, restore is exact, skinned skipped), `tests/render-lod.test.js` (level generation counts, `MSFT_lod` reading, hysteresis), existing Asset Studio and glb-tools LOD tests green, Playwright `tests/e2e/large-scene.spec.js` loading a generated scene of 2,000 props (built at test time from one public GLB) and asserting draw calls drop below a threshold you derive from the run.
7. **Docs:** a section in `src/render/README.md`, `docs/scene-studio.md`, `docs/asset-studio.md` if changed, changelog entry, tick R7.

## Definition of done

- `npx vitest run tests/render-instancing.test.js tests/render-lod.test.js tests/asset-studio.test.js packages/glb-tools/test/lod.test.js` passes; `npx playwright test tests/e2e/large-scene.spec.js` passes.
- The report has before and after numbers (draw calls, triangles, frame time mean and p95) for the 2,000-prop scene and for each world consumer you switched.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-056*'` prints nothing.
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
| A world builds props with unique materials per copy, so nothing groups | Group by material parameters (a hash of the uniforms and textures), share one material, and report how many were merged. |
| `BatchedMesh` is not supported on the active backend | Use `InstancedMesh` only and note it; test both renderers. |
| Switching Asset Studio changes its look | Do not switch it; the shared helper still serves worlds and Scene Studio. |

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
