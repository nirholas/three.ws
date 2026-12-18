# 062 studio E7: Procedural geometry nodes in Scene Studio, on the Forge Workflows canvas

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/062-studio-e7-procedural-geometry-nodes.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P3 (Later) · **Area:** Scene Studio, procedural modeling, Forge Workflows · **Size:** L · **Dev port:** 5062 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E7 ("Procedural modeling as a node graph"; Today: "Procedural generators in Asset Studio (plants, buildings)"; To do: "Geometry node graph that reuses the Forge Workflows editor")

The goal: a person builds geometry from a graph instead of by hand. "A grid, displaced by noise, with trees scattered on the slopes under 20 degrees, and a building at the centre", wired as nodes, live in the `/scene` viewport, re-editable at any time, with seeds and sliders. The canvas is the one Forge Workflows already ships (typed ports, keyboard linking, pan and zoom), and the generators are the ones Asset Studio already ships (trees, plants, buildings, noise), so this is mostly wiring, plus a fast evaluator.

**First slice if the session runs out** (ship this, tested, before anything else): a geometry evaluator with about fifteen nodes (primitives, transform, noise displace, merge, instance on points, distribute points on faces, the Asset Studio tree and building generators, seed, number and vector inputs, output), the Forge Workflows canvas mounted in a Scene Studio dock bound to one procedural object, live re-evaluation off the main thread, and the graph stored on the object so it saves, reloads and exports. More nodes (curves, booleans, attributes, conditions) follow.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-062` (not a branch) and delete it (`git push threews :refs/wip/studio-062`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a `--filter=blob:none` clone under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack.
- Public copy and policy promise only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- Never call Coinbase or xAI a "partner" (one engineer at each, a program membership).
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name); a bug inside one needs a failing test and the owner's yes before the fix is committed.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. Prove a migration on an isolated database (`scripts/lib/isolated-db.mjs`).
- No GitHub Actions. Any commit referencing a crypto project other than $THREE is a stop-and-ask.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs).
- Start a dev server only on this order's port: `npx vite --port 5062 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 062, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "062" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/forge-workflows/ src/asset-studio/ src/scene-studio/
ls src/geometry-nodes src/scene-studio/geometry-nodes* 2>&1                # an earlier run?
git show HEAD:src/forge-workflows/graph.js | sed -n '20,60p'               # PORT_TYPES and the port helpers
git show HEAD:src/forge-workflows/editor.js | sed -n '1,40p'               # createEditor(root, opts) contract
grep -n "PORT_TYPES" src/forge-workflows/*.js
npx vitest run $(ls tests/*forge-workflow* tests/*workflow-graph* 2>/dev/null | tr '\n' ' ')
```

Read the progress log entries for order 062 and continue from where an earlier run stopped.

## What is known (re-verify)

- **Forge Workflows** `/forge/workflows` (`pages/forge-workflows.html`, `src/forge-workflows/`): `editor.js` exports `createEditor(root, opts)` where `opts.types` is the node registry, `opts.getWorkflow`, `opts.getContext`, `opts.commit(nextWorkflow, label)` (owns undo and autosave; the editor never mutates the workflow it is given), `opts.onSelect`, `opts.onError`, `opts.resultHost(nodeId)`. `graph.js` has `WORKFLOW_KIND`, `WORKFLOW_VERSION`, `PORT_TYPES = ['image', 'text', 'mesh']`, `inputPorts`, `outputPorts`, `findPort`, `defaultParams`, `createNode`, `emptyWorkflow`, `incomingEdges`, `outgoingEdges`, `canConnect`, `connect`. `node-types.js` is the registry shape (ports, params with kinds `text | textarea | select | number | images | mesh-url`, `showIf`, preflight) and the `PALETTE`; `runner.js` (`createRunner({ types, executors, onChange })`, step states, retries) runs network steps. Port types are a fixed list today: extend them in a backward-compatible way (the existing workflows and their tests must not change behaviour), for example by letting a registry declare its own port types.
- **Asset Studio generators** (`src/asset-studio/`, doc `docs/asset-studio.md`): `grow-tree.js` (`growSkeleton(p, seed, detail)`, `buildTree(p, seed, { detail, season })`), `building.js` (`BUILDING_SCHEMA`, `BUILDING_PRESETS`, `buildBuilding(p, seed)`), `plant.js`, `species.js`, `scatter.js` (`Scatter`, `InstanceStore`), `noise.js` (`createNoise3(seed)`, `fbm3`), `rng.js` (`createRng`, `hashSeed`), `geometry.js` (`MeshBuilder`, `addTube`, `addCard`, `addStrip`, `transportFrames`). They are deterministic per seed: keep that property in every node.
- **Scene Studio** `/scene` (`src/scene-studio/README.md`): sibling modules only, `sidebar.addTab(...)` in `main.js` (a `nodes` tab already exists for TSL materials, `tsl-editor.js`; do not reuse its name), undo via `editor.execute(Command)`, `SetGeometryCommand` for geometry swaps (syncs through co-editing), `object.userData` survives saves, co-editing and GLB export (`extras`).
- `src/geometry-nodes/` does not exist yet (checked 2026-12-18).

## Tasks

1. **Evaluator** `src/geometry-nodes/` (pure, no DOM): `types.js` (the geometry node registry in the Forge Workflows registry shape, with port types `geometry`, `points`, `number`, `vector`, `int`, `seed`), `evaluate.js` (topological evaluation with per-node caching keyed by params and input hashes, so moving one slider re-runs only downstream nodes; cycle detection; a node error marks downstream nodes blocked with the message), and node implementations: primitives (grid, box, sphere, cylinder), transform, noise displace (`fbm3`), merge, distribute points on faces (seeded, density, min distance), filter points by slope and height, instance on points (rotation align to normal, random scale range), realize instances, tree (`buildTree`), building (`buildBuilding` with a preset select), set material (from the scene's materials list), seed, number, vector, output. Tests in `tests/geometry-nodes-evaluate.test.js`: determinism per seed, caching (count node runs), cycle error, each node on a known input (counts, bounding boxes).
2. **Worker** `src/geometry-nodes/worker.js` + a client that evaluates off the main thread and transfers typed arrays back; cancel a stale evaluation when a newer edit arrives.
3. **Port types** in `src/forge-workflows/graph.js`: let a registry contribute port types (for example `createEditor(root, { types, portTypes })`) while `PORT_TYPES` stays the default; the existing Forge Workflows tests pass unchanged. Small, anchored edits only.
4. **Scene Studio dock** `src/scene-studio/geometry-nodes-tab.js` registered as `sidebar.addTab('geometry', 'Geometry', ...)`: "New procedural object" creates an empty `Group` with `userData.geometryNodes = { kind: 'three.ws/geometry-nodes', version: 1, graph }` and opens a resizable dock over the bottom of the viewport with the Forge Workflows canvas (`createEditor` with the geometry registry). `commit` runs the evaluator and replaces the object's children with the result through one undoable command; selecting another procedural object rebinds the dock. Three starter graphs: "Noise terrain", "Scattered forest on slopes", "Village block". "Bake" converts the object to plain meshes (drops the graph) for export to tools that do not know it; a normal GLB export keeps the graph in `extras` so re-importing into Scene Studio restores it.
5. **First slice checkpoint**: tests, browser check, docs section, changelog, push, progress log. Continue only after this is on `main`.
6. **More nodes**: curve primitives and curve to mesh (`addTube` / `transportFrames`), boolean (via `manifold-3d`, already a dependency), attribute noise to vertex colour, switch and compare, repeat (bounded). Each with tests, each its own commit.
7. **Browser test**: Playwright on `npx vite --port 5062 --strictPort` at `/scene`: create a procedural object from "Scattered forest on slopes", change the seed, assert the instance count changes deterministically (same seed gives the same count twice), Ctrl+Z restores the previous result, export GLB and re-import, the graph is restored. Measure evaluation time for the forest graph and record it. Screenshot the dock and viewport.
8. **Docs**: `docs/geometry-nodes.md` (concepts, every node with its ports and params, determinism, limits, bake versus keep), linked from `docs/scene-studio.md` and `docs/asset-studio.md`; modules in `src/scene-studio/README.md` and a README in `src/geometry-nodes/`; `STRUCTURE.md` row for the new directory; roadmap row E7 status and checkbox in `docs/3d-studio-roadmap.md`; `data/changelog.json` entry.

Commit after each of: task 1, task 2, task 3, task 4, task 5 checkpoint, each node group in task 6, tasks 7 and 8.

## Definition of done

- [ ] `npx vitest run tests/geometry-nodes-evaluate.test.js` passes, and every existing Forge Workflows test passes unchanged.
- [ ] The Playwright geometry-nodes spec passes (determinism, undo, GLB round trip with the graph restored); evaluation time recorded; screenshot saved.
- [ ] `src/geometry-nodes/README.md` exists and `STRUCTURE.md` lists the directory.
- [ ] Roadmap row E7 reflects what shipped.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 062 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| The Forge Workflows editor assumes its own port types or node chrome | Make the smallest backward-compatible extension point in `graph.js` / `editor.js`; the existing workflow tests are the guard. |
| Asset Studio generators touch the DOM or textures | Run the pure geometry part in the worker and attach materials on the main thread; if a generator is not separable, wrap it on the main thread and note it. |
| Evaluation is slow for dense scatter | Instance with `InstancedMesh` until "Realize" is requested, cap counts with a visible warning, and cache aggressively. |
| The session ends before the extra nodes | Ship the first slice, log the remaining nodes, keep the row **Partial**. |
| `/home` is full | `git worktree add /tmp/studio-062 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5062 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
| A deploy is needed to see it live | Owner step. Name `deploy/oracle/up.sh` per `docs/ops/oracle-production.md` in the one owner message. |
| An account, listing or human-only step | Build everything around it, write the exact click path into the doc, list it once in the owner message. |
| `npm test` is red in files you did not touch | One line under "Found, not fixed", then keep going. |

## Report

Your final message contains, in this order:

1. Step 0 output, summarized: what already existed on `main`, what you skipped because of it.
2. Commits pushed (`git log origin/main --oneline` for yours), one line each.
3. Test output: the exact commands and their pass counts, plus the browser check and its screenshot path.
4. What is live versus only on `main` (nothing is live until the owner deploys).
5. Owner steps, batched in one list (deploy, publish, anything only a human can do). Never the xAI key.
6. "Found, not fixed": bugs outside this order's scope, one line each with the file path.
7. For a partial run: the slice that shipped and the exact remaining list (the same list goes in the progress log).
