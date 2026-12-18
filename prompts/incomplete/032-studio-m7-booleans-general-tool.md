# Studio M7: Booleans on any mesh (union, subtract, intersect) as a general step, a Scene Studio tool, a workflow node and an MCP tool

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/032-studio-m7-booleans-general-tool.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/032-studio-m7-booleans-general-tool.md`.

**Priority:** P2. **Area:** mesh processing. **Dev port:** 5032. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row M7 ("Booleans and CSG on any mesh (union, cut, intersect). Today: one-off use on a single page. To do: general step and editor tool", size S, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-032` (not a branch) and delete it (`git push threews :refs/wip/studio-032`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5032 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `032` (M7), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** CPU only, no generations. Inputs: primitives, fixtures and public models from `GET https://three.ws/api/forged`.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "M7 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/mesh-ops/boolean.js api/_mcp3d/tools/mesh-boolean.js 2>&1
grep -n '"three-bvh-csg"\|"manifold-3d"' package.json
grep -rln "three-bvh-csg\|manifold-3d" src/ api/ packages/ --include=*.js | head
grep -n "Brush\|Evaluator\|SUBTRACTION" src/pumpkin/geometry.js | head
grep -rn "boolean\|Boolean" src/scene-studio/*.js src/forge-workflows/node-types.js | head
npx vitest run tests/mesh-ops.test.js 2>&1 | tail -3
```

## What is known (re-verify)

- **Today's one-off:** `src/pumpkin/geometry.js` (pumpkin carving, `/pumpkin`, docs `docs/pumpkin-carving.md`) uses `three-bvh-csg` (`Brush`, `Evaluator`, `SUBTRACTION`, pinned `0.0.19` in `package.json`) to cut shapes out of a hollow shell. Nothing else exposes booleans.
- `manifold-3d` (`^3.5.5`) is already in `package.json`: a robust WASM boolean kernel (Apache-2.0) that guarantees manifold output and runs in browsers and Node; Step 0 shows where (if anywhere) it is used today.
- **Mesh tools:** `src/mesh-ops/core.js` (`weldVertices`, `repairMesh`, `computeNormals`, decimate), module worker `src/mesh-ops/worker.js`, GLB I/O `src/mesh-ops/gltf.js`.
- **Scene Studio** (`/scene`): vendored three.js r184 editor in `src/scene-studio/vendor/` (never edited; changes go in sibling modules, see `src/scene-studio/README.md`), undo through `editor.execute(Command)` (`vendor/js/commands/`: `AddObjectCommand`, `RemoveObjectCommand`, `MultiCmdsCommand`, `SetGeometryCommand`), sibling tabs mounted in `src/scene-studio/main.js`, quick actions in `src/scene-studio/actions.js`, the Agent tab's tools in `src/scene-studio/agent-tab.js`.
- **Workflows:** `src/forge-workflows/node-types.js` and `executors.js`; **MCP:** `api/_mcp3d/catalog.js`, per-file pattern `api/_mcp3d/tools/openusd.js`.

## Tasks

1. **One boolean core.** `src/mesh-ops/boolean.js` (isomorphic): `booleanMeshes(a, b, op: 'union'|'subtract'|'intersect', { tolerance }) -> { positions, indices, normals, uvs?, groups, stats }`. Engine choice, measured not assumed: `manifold-3d` when both inputs are (or can be welded and repaired into) closed manifolds, keeping per-face provenance so each output triangle keeps its source material and UVs; `three-bvh-csg` as the fallback for open or non-manifold inputs, with `stats.engine` and a warning saying the result may have open edges. Lazy-load the WASM once from our origin.
2. **Materials and attributes.** Output groups map back to the input materials (two-material results stay two-material); UVs and normals are interpolated for new cut faces; a skinned input is refused with a clear message (booleans destroy skin weights).
3. **Scene Studio tool.** A sibling module `src/scene-studio/boolean-tool.js`: select two meshes, choose Union, Subtract (first minus second) or Intersect from a toolbar group and the Edit menu path you can extend without editing vendor files, run in a worker with a busy state, replace the two objects with the result in one `MultiCmdsCommand` so a single undo restores both, with a "keep originals hidden" option. The Agent tab gets a `boolean` tool calling the same function.
4. **Workflow node and MCP tool.** `boolean` node (two mesh inputs, op param) in the `process` group; MCP tool `boolean_meshes { mesh_a_url, mesh_b_url, operation, transform_b? }` in `api/_mcp3d/tools/mesh-boolean.js`, registered in `api/_mcp3d/catalog.js`, inputs fetched SSRF-safe (`api/_lib/ssrf-guard.js`), output stored through `api/_lib/r2.js`, size caps.
5. **Pumpkin keeps working.** Do not rewrite `src/pumpkin/geometry.js` unless it can use the shared core with byte-identical output for its fixtures; the default is to leave it.
6. **Tests.** `tests/mesh-ops-boolean.test.js`: cube minus sphere (volume matches the analytic value within 1%, result is closed), union of overlapping boxes, intersect, coplanar faces, an open mesh going down the fallback with the warning, material groups preserved, a skinned input refused. `tests/mcp-mesh-boolean.test.js` end to end on local files. Playwright `tests/e2e/scene-studio-boolean.spec.js`: add two primitives, subtract, undo, redo.
7. **Docs:** a Booleans section in `docs/scene-studio.md`, `docs/forge-workflows.md`, `docs/mcp.md`, changelog entry, tick M7.

## Definition of done

- `npx vitest run tests/mesh-ops-boolean.test.js tests/mcp-mesh-boolean.test.js tests/mesh-ops.test.js` passes; `npx playwright test tests/e2e/scene-studio-boolean.spec.js` passes.
- The report lists, for three public Forge models cut by a box, the engine used, time, triangle count and whether the result is closed.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-032*'` prints nothing.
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
| A generated model is not manifold (most are not) | Weld and repair with `src/mesh-ops/core.js` first; if still open, take the `three-bvh-csg` path and say so in the result. |
| `manifold-3d` WASM fails to load in the module worker | Load it with an explicit `locateFile` to our bundled asset; prove it in the e2e. |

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
