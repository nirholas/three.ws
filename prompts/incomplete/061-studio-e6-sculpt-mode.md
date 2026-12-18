# 061 studio E6: Sculpt mode on any mesh in Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/061-studio-e6-sculpt-mode.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P3 (Later) · **Area:** Scene Studio, sculpting · **Size:** L · **Dev port:** 5061 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E6 ("Sculpting brushes on any mesh"; Today: "Sculpt tools inside Asset Studio workspaces"; To do: "General sculpt mode in Scene Studio")

The goal: select any mesh in `/scene` (a Forge result, a catalog prop, a primitive), enter Sculpt mode, and shape it with brushes: draw, inflate, smooth, flatten, pinch, grab, crease, with symmetry, pressure and a live brush cursor, at interactive frame rates on a dense generated mesh. Every stroke is one undo step, and the result exports and syncs like any other geometry change.

**First slice if the session runs out** (ship this, tested, before anything else): sculpt mode with draw, smooth, inflate, flatten and grab, radius and strength with falloff, X symmetry, pressure, one undo step per stroke, normals updated live, and the result committed as geometry that autosaves, exports and syncs. Pinch, crease, masking and dynamic subdivision of sparse areas follow.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-061` (not a branch) and delete it (`git push threews :refs/wip/studio-061`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5061 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 061, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "061" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/asset-studio/terrain.js src/asset-studio/viewport.js
ls src/scene-studio/modes.js src/scene-studio/brush.js src/scene-studio/sculpt* 2>&1     # shared helpers, or an earlier run
git show HEAD:src/asset-studio/terrain.js | sed -n '110,200p'                           # the existing heightfield sculpt dab
git show HEAD:src/asset-studio/README.md | grep -n "terrain\|brush\|viewport"
npx vitest run $(ls tests/*asset-studio* tests/*terrain* 2>/dev/null | tr '\n' ' ') tests/scene-studio-actions.test.js
```

Read the progress log entries for order 061 and continue from where an earlier run stopped.

## What is known (re-verify)

- **Existing sculpting** is terrain only: `src/asset-studio/terrain.js` `Heightfield.sculpt(mode, cx, cz, radius, strength, { target, noise })` with modes raise, lower, smooth, flatten (toward `target`) on a 2D heightfield, plus `TerrainMesh`; the brush cursor lives in `src/asset-studio/viewport.js` ("brush cursor"). Asset Studio is `/asset-studio` (`pages/asset-studio.html`, `src/asset-studio/main.js`, doc `docs/asset-studio.md`). Reuse its falloff and strength conventions so the two feel the same; the mesh version needs real 3D neighbourhoods, not a grid.
- **Scene Studio** `/scene`: vendored three.js r184 editor plus sibling modules (`src/scene-studio/README.md`); never edit `vendor/**` except documented local modifications. Undo through `editor.execute(Command)`; the vendored `SetGeometryCommand` swaps geometry as one step and fires `geometryChanged`, which co-editing syncs (`src/scene-studio/collab/scene-sync.js`).
- `three-mesh-bvh` 0.10.1 is a dependency: its `shapecast` with a sphere is the standard way to find vertices inside a brush on a dense mesh, and its own sculpt example shows the BVH refit approach after vertex moves.
- **Shared helpers other studio orders also look for** (do not exist yet, checked 2026-12-18): `src/scene-studio/modes.js` (`registerMode(editor, { id, label, icon, enter, exit })`, `enterMode`, `exitMode`, `activeMode`; while a mode is active, click-select is suspended and pointer events go to the mode; Esc exits) and `src/scene-studio/brush.js` (radius and strength state, falloff curves `smooth | linear | constant`, a screen-space cursor ring, BVH raycast to the hit point and the vertices inside the radius, `[` and `]` to resize, pressure from pointer events). If Step 0 finds them, use them and extend them only additively. If not, create the smallest complete versions at exactly those paths with `tests/scene-studio-modes.test.js` and `tests/scene-studio-brush.test.js`, and commit them first, on their own.

## Tasks

1. **Shared helpers** (only if missing) `modes.js` and `brush.js` with their tests. Commit alone.
2. **Sculpt core** `src/scene-studio/sculpt/brushes.js` (pure functions over a position array, a normal array, a vertex adjacency and the list of vertices in range with their falloff weights): `draw`, `inflate`, `smooth` (Laplacian over the adjacency), `flatten` (toward the plane fit to the brush area), `grab` (moves the stroke-start neighbourhood with the pointer), later `pinch` and `crease`. Symmetry by mirrored hit point. Unit tests in `tests/sculpt-brushes.test.js` on a subdivided plane and sphere with exact expected displacements for one dab, smoothing reducing curvature, flatten producing coplanar points.
3. **Sculpt mode** `src/scene-studio/sculpt/sculpt-mode.js` registered through `modes.js`: on entry, prepare the mesh (convert to indexed and welded positions, build adjacency and a BVH, keep UVs), refuse skinned and morph-target meshes with a clear message; on pointer down, a stroke spaces dabs along the path by a fraction of the radius; refit the BVH and update normals for touched vertices only; on pointer up, one `SetGeometryCommand` (or an in-place geometry command with before and after arrays for the touched vertices if swapping the whole geometry per stroke is too slow; measure and pick, record the numbers). Panel: brush picker, radius, strength, falloff, symmetry X, Y, Z, a matcap shading toggle for reading form, and the shortcuts.
4. **First slice checkpoint**: browser spec (task 6), docs section, changelog, push, progress log. Continue only after this is on `main`.
5. **Next brushes and tools**: pinch, crease, a mask brush (masked vertices do not move; mask shown as a dark overlay), and "Remesh for sculpting" that runs the existing remesh or subdivision step from `src/mesh-ops/` to even out triangle sizes before sculpting a sparse area. Each its own commit.
6. **Browser test**: Playwright on `npx vite --port 5061 --strictPort` at `/scene`: add a sphere (high segment count), enter Sculpt, run a scripted stroke of synthetic pointer events across it with the draw brush, assert vertices inside the stroke moved outward and vertices outside did not, Ctrl+Z restores the original positions exactly, frame time during the stroke stays under a budget you measure and record on a 100k-triangle mesh. Screenshot before and after.
7. **Docs**: "Sculpt mode" section in `docs/scene-studio.md` (brushes, shortcuts, symmetry, what is refused, performance numbers you measured), modules in `src/scene-studio/README.md`, a cross-link from `docs/asset-studio.md` terrain sculpting, roadmap row E6 status and checkbox in `docs/3d-studio-roadmap.md`, `data/changelog.json` entry.

Commit after each of: task 1, task 2, task 3, task 4 checkpoint, each tool in task 5, tasks 6 and 7.

## Definition of done

- [ ] `npx vitest run tests/sculpt-brushes.test.js tests/scene-studio-brush.test.js tests/scene-studio-modes.test.js` passes.
- [ ] The Playwright sculpt spec passes, including exact undo; before and after screenshots saved; measured frame time in the report.
- [ ] A sculpted mesh exports as GLB and re-imports with the sculpted shape (asserted by a vertex position checksum).
- [ ] Roadmap row E6 reflects what shipped.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 061 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| A whole-geometry swap per stroke is too slow | Use a command that stores only the touched vertex indices with before and after positions; keep it serializable (`toJSON`/`fromJSON`) for history. |
| A Forge mesh is a triangle soup | Weld by position on entry; sculpting a soup tears it apart, so the weld is required (test it). |
| Brushes feel different from Asset Studio terrain | Match falloff and strength scaling to `terrain.js`; note any deliberate difference in the doc. |
| The session ends before the extra brushes | Ship the first slice, log the remaining tasks, keep the row **Partial**. |
| `/home` is full | `git worktree add /tmp/studio-061 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5061 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
