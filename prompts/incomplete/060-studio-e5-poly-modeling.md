# 060 studio E5: Poly modeling edit mode in Scene Studio (extrude, bevel, loop cut, merge)

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/060-studio-e5-poly-modeling.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P3 (Later) · **Area:** Scene Studio, modeling · **Size:** L · **Dev port:** 5060 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E5 ("Poly modeling tools (extrude, bevel, loop cut, merge)"; Status Gap; To do: "Edit mode in Scene Studio")

The goal: select a mesh in `/scene`, press Tab, and edit it the way desktop modelers do: pick vertices, edges or faces, move them with the gizmo, extrude a face, cut an edge loop, bevel an edge, merge vertices, delete, then Tab back to object mode. Every operation is one undo step and co-editing peers see the result. A generated Forge model can be cleaned up by hand without leaving the browser.

**First slice if the session runs out** (ship this, tested, before anything else): the edit-mode shell (Tab in and out, vertex, edge and face selection with click, shift-click and box select, highlight overlay), moving the selection with the existing transform gizmo, face extrude, merge (at centre and by distance), delete (vertices, edges, faces), and a correct round trip back to a `BufferGeometry` with normals and UVs kept. Loop cut and bevel follow.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-060` (not a branch) and delete it (`git push threews :refs/wip/studio-060`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5060 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 060, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "060" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/
ls src/scene-studio/modes.js src/scene-studio/brush.js src/scene-studio/polyedit 2>&1     # shared mode switcher, or an earlier run
grep -rn "registerMode\|enterMode" src/scene-studio/*.js | head
git show HEAD:src/scene-studio/vendor/js/commands/SetGeometryCommand.js | head -40
git show HEAD:src/scene-studio/collab/scene-sync.js | grep -n "geometryChanged\|geometries" | head
npx vitest run tests/scene-studio-actions.test.js
```

Read the progress log entries for order 060 and continue from where an earlier run stopped.

## What is known (re-verify)

- Scene Studio is the vendored three.js r184 editor plus sibling modules (`src/scene-studio/README.md`); never edit `vendor/**` except documented local modifications in `src/scene-studio/vendor/README.md`. Undo is `editor.execute(Command)`; the vendored `SetGeometryCommand` (`vendor/js/commands/SetGeometryCommand.js`) swaps an object's geometry as one undoable step and dispatches `geometryChanged`, which co-editing (`src/scene-studio/collab/scene-sync.js`, `geometries` map of `BufferGeometry.toJSON()` strings) already syncs.
- The vendored `Viewport.js` owns the `TransformControls` gizmo and selection by click; `Sidebar.Geometry.Modifiers.js` already offers whole-mesh modifiers. The toolbar is `vendor/js/Toolbar.js`, labelled for accessibility by `src/scene-studio/toolbar-a11y.js`.
- Mesh helpers available: `three/addons/utils/BufferGeometryUtils.js` (`mergeVertices`, `toTrianglesDrawMode`), `three-mesh-bvh` 0.10.1 (fast picking), `manifold-3d` 3.5.5 and `three-bvh-csg` 0.0.19 (solid operations, useful later, not for edit mode). `src/mesh-ops/` (repair, smooth, decimate in a worker) is the whole-mesh pipeline; reuse its welding or repair helpers if they fit.
- **Shared helpers other studio orders also look for** (do not exist yet, checked 2026-12-18): `src/scene-studio/modes.js` (`registerMode(editor, { id, label, icon, enter, exit })`, `enterMode(editor, id)`, `exitMode(editor)`, `activeMode(editor)`; while a mode is active, the default click-select is suspended and pointer events go to the mode; Esc exits). If Step 0 finds it, use it and extend it only additively. If not, create the smallest complete version at exactly that path with `tests/scene-studio-modes.test.js` and commit those two files first, on their own.

## Design (decided; record it in the doc)

- A small editable mesh structure `src/scene-studio/polyedit/editmesh.js`: built from an indexed `BufferGeometry` (welded by position with a tolerance, keeping per-corner UVs and normals as face-corner attributes), holding vertices, faces as polygons (triangles and n-gons are kept as they come; no automatic triangles-to-quads conversion in this order), and a half-edge adjacency for edge loops. `toBufferGeometry()` triangulates n-gons (ear clipping from `three/src/extras/ShapeUtils` or `Earcut`), recomputes normals only for touched faces, and keeps groups and material indices.
- Operations are pure functions on the edit mesh, each returning a new edit mesh plus a change summary, unit-tested without a browser: `extrudeFaces`, `mergeAtCenter`, `mergeByDistance`, `deleteVerts`, `deleteEdges`, `deleteFaces`, `loopCut(edge, count)`, `bevelEdges(edges, width, segments)`.
- Leaving edit mode, or every operation, commits through `SetGeometryCommand` so undo, autosave and co-editing need no new plumbing. Skinned meshes and morph-target meshes are refused in this order with a clear message (their extra attributes need remapping that belongs to a later slice).

## Tasks

1. **Shared mode switcher** (only if missing) `src/scene-studio/modes.js` with its test. Commit alone.
2. **Edit mesh core** `src/scene-studio/polyedit/editmesh.js` + `ops.js` with `tests/polyedit-editmesh.test.js` and `tests/polyedit-ops.test.js`: build and round trip a box, a sphere and a real GLB mesh from the repo (vertex and face counts, UVs preserved, watertight stays watertight), each first-slice op on known inputs, invariants checked after every op (no dangling half-edges, no degenerate faces).
3. **Edit mode UI** `src/scene-studio/polyedit/edit-mode.js` registered through `modes.js`: Tab toggles on the selected mesh; 1, 2, 3 switch vertex, edge, face selection; click, shift-click, box select (drag on empty space), select all (A), select linked (L); an overlay of points, edges and faces using `three-mesh-bvh` picking; the gizmo moves the selection (a proxy object at the selection centre; on release, one `SetGeometryCommand`); E extrudes faces then lets the gizmo drag along the average normal; M merges; X deletes with a small menu. A panel in the sidebar lists the active tool, the counts and shortcuts.
4. **First slice checkpoint**: Playwright spec (task 6), docs section, changelog, push, progress log. Continue only after this is on `main`.
5. **Loop cut and bevel**: Ctrl+R previews a loop on hover (half-edge walk across quads; stop at triangles and n-gons and say so), wheel sets the count, click confirms then slide. Ctrl+B bevels selected edges with width and segments in the panel, live preview, confirm. Both through the same command path.
6. **Tests in the browser**: Playwright on `npx vite --port 5060 --strictPort` at `/scene`: add a box, Tab, face mode, select the top face, extrude 0.5 up, Tab out, assert the vertex count and bounding box from `window.editor`, Ctrl+Z restores the box, export GLB and re-import it with the same counts. After task 5, loop cut and bevel cases. Screenshots of edit mode.
7. **Docs**: "Edit mode (poly modeling)" section in `docs/scene-studio.md` with every shortcut and the limits (skinned and morph meshes refused, triangle-only areas stop loop cuts); modules in `src/scene-studio/README.md`; roadmap row E5 status and checkbox in `docs/3d-studio-roadmap.md` (**Partial** naming loop cut and bevel if only the first slice shipped); `data/changelog.json` entry.

Commit after each of: task 1, task 2, task 3, task 4 checkpoint, task 5, tasks 6 and 7.

## Definition of done

- [ ] `npx vitest run tests/polyedit-editmesh.test.js tests/polyedit-ops.test.js tests/scene-studio-modes.test.js` passes.
- [ ] The Playwright edit-mode spec passes, including undo and the GLB round trip; screenshots saved.
- [ ] An extrude made in one co-editing tab appears in the other (checked with the collab harness in `docs/scene-studio-co-editing.md`, noted in the report).
- [ ] Roadmap row E5 reflects what shipped.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 060 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| The source mesh is a triangle soup with split vertices | Weld by position with a tolerance on entry and keep UV seams as face-corner data; the round-trip test covers a real GLB. |
| Picking is slow on a dense Forge mesh | Build a BVH once on entering edit mode, show a warning above a vertex budget you measure (state it in the doc), and keep the overlay to the visible region. |
| The gizmo belongs to the vendored viewport | Drive it through a proxy `Object3D` attached by a sibling module; if one hook is unavoidable, make the smallest vendor change and document it. |
| The session ends before loop cut or bevel | Ship the first slice, log the remaining tasks, keep the row **Partial**. |
| `/home` is full | `git worktree add /tmp/studio-060 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5060 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
