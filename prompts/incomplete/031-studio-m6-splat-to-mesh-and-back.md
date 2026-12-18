# Studio M6: Convert a Gaussian splat to a mesh and a mesh to a splat, as workflow nodes and MCP tools

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/031-studio-m6-splat-to-mesh-and-back.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/031-studio-m6-splat-to-mesh-and-back.md`.

**Priority:** P2. **Area:** mesh processing and splats. **Dev port:** 5031. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row M6 ("Splat to mesh and mesh to splat: conversion steps both ways, as nodes and MCP tools", size M, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-031` (not a branch) and delete it (`git push threews :refs/wip/studio-031`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5031 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `031` (M6), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

## Forge protected lanes (binding)

Owner directive 2026-11-26; the full rule is `docs/ops/forge-protected-lanes.md`. **A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

- **Measure first:** `npm run forge:lanes` (reads `https://three.ws/api/nvidia/stats`). A lane with 20 or more finished jobs and 85% or better success in the last 7 days is protected.
- **Protected by name:** `trellis_selfhost`. Do not edit `workers/model-trellis/`, its entries in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the body the API sends it, or how its job is polled.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a lane, and fixes before or after a lane that leave the request it receives unchanged for inputs that worked before.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask the owner in the final message. Keep working on everything else.
- **Hosting facts (measured 2026-12-18 about 18:20 UTC; re-measure):** production is the Oracle server `three-ws-amd`. Google Cloud and Cloud Run are gone (billing closed 2026-12-10), so older docs and orders that say "Cloud Run" or "`npm run deploy:gcp:full`" are out of date on hosting. `/api/nvidia/stats` showed `trellis_nvcf` at 393 done and 109 failed in 7 days (78.3%) and `trellis_selfhost` at 0 jobs (no GPU host). `GET https://three.ws/api/forge?health=1` reported every editing worker (`remesh`, `lato2`, `stylize`, `segment`, `rembg`, `text2motion`, `rig`, `texture`) as `unconfigured`. The only workers re-homed on Oracle are CPU containers: the OpenUSD exporter (`https://usd.three.ws`, `deploy/oracle/usd-export.sh`, commit `41b57980`) and the multiplayer server.
- **Hot Forge files:** `api/forge.js`, `api/gpt-forge.js` (a deliberate clone of `api/forge.js`), `api/_lib/forge-tiers.js`, `src/forge.js`, `api/forge-remesh.js`. Prefer a new module plus a one-line call site.

**Live budget (binding):** **CPU only, no generations, no GPU.** Both conversions run in our own code: in a module worker in the browser and in a `worker_threads` worker in Node. Inputs: splat files you build in tests, the procedural sample on `/splat`, and public Forge models from `GET https://three.ws/api/forged`. Do not start a Forge job or an `/api/forge-splat` job.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "M6 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/splat-convert/ 2>&1
grep -n "^export" src/forge-studio/lab/mesh-to-splat.js src/splat-avatar/scan/ply.js src/splat-files.js
grep -rn "meshToSplatBuffer\|splat_to_mesh\|mesh_to_splat\|splatToMesh" src/ api/ --include=*.js | head
grep -n "PORT_TYPES" src/forge-workflows/graph.js; grep -n "PALETTE" -A 6 src/forge-workflows/node-types.js
npx vitest run tests/mesh-to-splat.test.js tests/splat-files.test.js tests/forge-workflows-graph.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **Mesh to splat already exists, in the browser only:** `src/forge-studio/lab/mesh-to-splat.js` `meshToSplatBuffer(object3d, { count, seed, scale, onProgress }) -> { buffer, count, textured }`: area-weighted surface sampling, color from texture, vertex colors or base color, output in the antimatter15 `.splat` layout (32 bytes per splat). It imports three.js and yields with `setTimeout`, so it runs in a page, not in Node or MCP. Test: `tests/mesh-to-splat.test.js`. Used by the Forge Studio Lab (`src/forge-studio/lab/lab.js`).
- **Splat to mesh does not exist.**
- **Splat file helpers:** `src/splat-avatar/scan/ply.js` (`readPlyHeader`, `readPlyCenters`, `rewritePly`: a minimal reader and writer for 3DGS binary PLY), `src/splat-files.js` (`sniffSplatFileType`, names, MIME types). The page decodes every format through Spark (`src/splat-stage.js`), which does not run in Node.
- **Workflows:** `src/forge-workflows/graph.js` `PORT_TYPES = ['image', 'text', 'mesh']` (no `splat` type yet); node registry `src/forge-workflows/node-types.js` (`NODE_TYPES`, `PALETTE`); executors `executors.js`; viewport preview `viewport.js`; docs `docs/forge-workflows.md`.
- **MCP:** `api/_mcp3d/catalog.js` lists tools; `api/_mcp3d/tools/openusd.js` is the per-file pattern. Storage: `putObject` and `publicUrl` in `api/_lib/r2.js`.
- **Splat viewer:** `/splat` (`src/splat-viewer.js`) can open any `.ply`, `.spz`, `.splat`, `.ksplat`, `.sog` by `?src=`.

## Tasks

1. **Isomorphic splat reader.** `src/splat-convert/read-splat.js` (no DOM, no Spark): decode `.ply` (3DGS layout, reuse `readPlyHeader`), `.splat` (antimatter15) and `.spz` (Niantic's open format: gzip plus the documented layout; use `DecompressionStream` or `node:zlib`) into `{ count, centers, scales, rotations, colors (linear RGB from SH DC), opacities }` typed arrays. Round-trip tests against files written by `rewritePly` and by `meshToSplatBuffer`.
2. **Splat to mesh.** `src/splat-convert/splat-to-mesh.js` `splatToMesh(splat, { resolution = 192, isoLevel, minOpacity, maxTriangles, onProgress, signal }) -> { positions, indices, normals, colors, stats }`: splat each Gaussian's opacity into a density grid over the trimmed bounds (ignore the lowest-opacity floaters and outliers beyond a percentile, both reported), extract the iso-surface with marching cubes or surface nets (write it or use a permissively licensed module), color vertices from the nearest high-opacity splats (a spatial hash), drop small disconnected islands, then decimate to `maxTriangles` with the existing `src/mesh-ops/core.js` decimation. Write it as a GLB with vertex colors (and, if `src/mesh-ops/bake.js` exists on main, an option to bake colors into a texture through it; otherwise vertex colors only).
3. **Mesh to splat, isomorphic.** `src/splat-convert/mesh-to-splat.js`: move the sampling core of `meshToSplatBuffer` into a DOM-free function over plain arrays (positions, indices, uvs, colors, decoded texture pixels) so Node can run it, keep `src/forge-studio/lab/mesh-to-splat.js` as a thin wrapper with the same export and behavior (its test must still pass unchanged), and add PLY output next to `.splat` (PLY keeps the scale and rotation properly).
4. **Workflow nodes.** Add `splat` to `PORT_TYPES` and teach the graph checks and the viewport preview (mount through `src/splat-stage.js`) about it. New nodes `splatToMesh` ("Splat to mesh") and `meshToSplat` ("Mesh to splat"), plus `loadSplat` in the input group. Executors run the conversions in a module worker with real progress.
5. **MCP tools.** `splat_to_mesh { splat_url, resolution?, max_triangles? } -> { glb_url, stats }` and `mesh_to_splat { mesh_url, count?, format?: "ply"|"splat" } -> { splat_url, viewer_url, stats }` in `api/_mcp3d/tools/splat-convert.js`, registered in `api/_mcp3d/catalog.js`, running in a Node worker thread with size caps, fetching inputs SSRF-safe the way other tools do (`assertSafePublicUrl`, `fetchSafePublicUrlPinned` from `api/_lib/ssrf-guard.js`) and storing outputs through `api/_lib/r2.js`. `viewer_url` is `https://three.ws/splat?src=<url>`.
6. **Splat viewer button.** On `/splat`, a "Convert to mesh" action that runs `splatToMesh` in a worker, shows progress, previews the mesh and downloads the GLB (or opens it on `/forge`'s import path if that exists).
7. **Tests.** `tests/splat-convert-read.test.js`, `tests/splat-to-mesh.test.js` (a synthetic splat sphere becomes a closed mesh with the right radius within 5% and the right color; a floater is dropped; cancel works), `tests/mesh-to-splat.test.js` still passes, `tests/mcp-splat-convert.test.js` runs both tools end to end on local files. Then convert three public Forge models to splats and back to meshes on your dev server and report triangle counts, time and the mean surface distance to the original (Chamfer, sampled).
8. **Docs:** `docs/splat.md` (conversion), `docs/forge-workflows.md` (nodes and the splat port), `docs/mcp.md` (tools), changelog entry, tick M6.

## Definition of done

- `npx vitest run tests/splat-convert-read.test.js tests/splat-to-mesh.test.js tests/mesh-to-splat.test.js tests/mcp-splat-convert.test.js tests/forge-workflows-graph.test.js` passes.
- The three-model round-trip numbers (Chamfer distance, triangle count, time) are in the report.
- `splat_to_mesh` and `mesh_to_splat` are listed by `api/_mcp3d/catalog.js`.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-031*'` prints nothing.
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
| A splat has view-dependent SH color that the mesh cannot keep | Use the DC term (view-independent color) and say so in the docs; that is what a mesh can carry. |
| The density grid runs out of memory on a big scene | Cap the resolution by splat count and available memory, crop to the dense core, and report the cap in the response. |
| Moving the mesh-to-splat core breaks the Lab | Keep the Lab wrapper's export and output byte-identical for the same seed; the existing test is the proof. |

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
