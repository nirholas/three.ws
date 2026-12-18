# 063 studio E8: Cloth simulation with bake to animation (wardrobe drape first), then soft body

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/063-studio-e8-cloth-and-soft-body.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P3 (Later) · **Area:** simulation, wardrobe, Scene Studio · **Size:** L · **Dev port:** 5063 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E8 ("Cloth, soft body and fluid simulation with bake to animation"; Status Gap; To do: "Cloth first (wardrobe drape), then soft body")

The goal: cloth that behaves like cloth, owned by us and running in the browser. A flag, a curtain or a cape in `/scene` hangs, collides with the objects it touches, reacts to wind, and bakes to an animation that plays and exports anywhere. On an avatar, a garment drapes over the body instead of floating or clipping, and the drape can be baked onto the garment. Soft bodies (a jelly cube, a cushion) come after cloth on the same solver. Fluids are out of scope for this order.

**First slice if the session runs out** (ship this, tested, before anything else): an XPBD cloth solver in a worker (distance and bending constraints, pins, gravity, wind, damping, collision against spheres, capsules and triangle meshes through a BVH, self-collision off), a "Cloth" panel in Scene Studio that turns a selected mesh into cloth with pins painted or picked, play and reset, and a bake of the simulation to a morph-target `AnimationClip` that plays in the timeline and survives GLB export.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-063` (not a branch) and delete it (`git push threews :refs/wip/studio-063`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5063 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 063, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "063" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/avatar-garment.js src/garment-conform.js src/avatar-wardrobe.js
ls src/sim src/scene-studio/cloth* 2>&1                                    # an earlier run?
grep -rn "xpbd\|XPBD\|cloth" src/ --include=*.js -il | head
grep -n "rapier\|three-mesh-bvh" package.json
npx vitest run tests/avatar-garment.test.js tests/avatar-garment-morph-conform.test.js
```

Read the progress log entries for order 063 and continue from where an earlier run stopped.

## What is known (re-verify)

- **No cloth code exists** (checked 2026-12-18). Physics in the repo is rigid-body only: `@dimforge/rapier3d-compat` 0.21 (used by `/play`). Do not add a paid or closed physics engine; an open-source cloth library is acceptable only if it is maintained, permissively licensed and smaller than writing the solver, and you justify it in one line. The default is our own XPBD solver (the published method: Macklin, Mueller and Chentanez, "XPBD", 2016; and Mueller et al., "Small Steps in Physics Simulation", 2019), which is a few hundred lines.
- **Wardrobe**: `/wardrobe` (`pages/wardrobe.html`, `src/wardrobe-page.js`, doc `docs/avatar-wardrobe.md`). `src/avatar-garment.js` rebinds a separately authored garment GLB onto the avatar's skeleton (skin index rewrite, refusal under 60% bound weight, body-region occlusion so skin never pokes through); `src/garment-conform.js` (`DEFAULT_REACH`, `DEFAULT_FALLOFF`, bind to nearest body triangle with barycentric coordinates and normal offset, then apply morphed body deltas) makes garments follow body morphs. Garments come from `api/garment-forge.js` and the catalog (`src/garment-catalog.js`). A drape is the missing piece: garments follow skin weights and morphs but never settle under gravity.
- **Scene Studio** `/scene`: sibling modules (`src/scene-studio/README.md`), `sidebar.addTab(...)`, undo via `editor.execute(Command)`, clips in `object.animations` play through `editor.mixer` in the vendored timeline (`vendor/js/Animation.js`) and export through `GLTFExporter` (morph-target animation is part of glTF 2.0).
- `three-mesh-bvh` 0.10.1 is a dependency (closest-point queries for mesh colliders).

## Tasks

1. **Solver** `src/sim/cloth/` (pure, no DOM, runs in node for tests): `cloth.js` builds particles and constraints from an indexed mesh (welded by position; stretch constraints on edges, bending on opposite vertices of adjacent triangles or dihedral, with XPBD compliance), `step(dt, substeps)` with gravity, wind (with turbulence from a seeded noise), damping, pins (fixed or attached to a moving object's transform), and colliders: sphere, capsule, and triangle mesh via BVH closest point with thickness and friction. Deterministic for a given seed and timestep. Tests in `tests/sim-cloth.test.js`: a pinned square settles under gravity to a known sag within tolerance, energy does not blow up over 2,000 steps, no particle ends inside a sphere or mesh collider, determinism.
2. **Worker** `src/sim/cloth/worker.js` plus a client that steps at a fixed rate and transfers positions back each frame; normals recomputed on the main thread for the rendered mesh only.
3. **Scene Studio panel** `src/scene-studio/cloth-tab.js` (`sidebar.addTab('cloth', 'Cloth', ...)`): "Make cloth" on the selected mesh (refuse skinned meshes here; that is task 6), presets (cotton, silk, leather, denim) mapped to compliance values, pin by clicking vertices or "pin top edge", choose colliders from the scene, wind direction and strength, Play, Pause, Reset. Simulation state lives in `object.userData.cloth` (settings only, never the per-frame positions).
4. **Bake**: "Bake to animation" runs the simulation for a set duration at a set fps (with progress and cancel), writes the result as morph targets plus an `AnimationClip` of morph weights on the object (one undoable command), and caps the target count with a visible warning (choose the cap by measuring the GLB size; state it). "Bake current frame" replaces the geometry with the draped shape. Exported GLB plays the baked clip in another glTF viewer (check with `three/addons` `GLTFLoader` in node and with `/m/:id` or the model viewer).
5. **First slice checkpoint**: tests, browser check, docs section, changelog, push, progress log. Continue only after this is on `main`.
6. **Wardrobe drape**: in `/wardrobe`, "Drape" on a worn garment: temporarily treat the garment as cloth in the avatar's rest pose with the body as a mesh collider (and the occlusion regions honoured), settle it, then write the settled shape back as the garment's new bind shape (keep skin weights by re-binding with the existing `garment-conform.js` barycentric approach), so it keeps animating with the body. Before and after screenshots. Opt-in only; the existing garment path is unchanged when Drape is not used.
7. **Soft body**: shape-matching or XPBD volume constraints on a closed mesh in the same solver, "Make soft body" in the Cloth tab, bake the same way. Tests for volume preservation within tolerance.
8. **Browser test**: Playwright on `npx vite --port 5063 --strictPort` at `/scene`: add a subdivided plane and a sphere below it, make the plane cloth pinned on one edge, play 3 s, assert no vertex is inside the sphere and the cloth sags, bake 2 s at 24 fps, export GLB, re-import, the clip plays. Screenshot. Record frame time for a 50 x 50 cloth.
9. **Docs**: `docs/cloth-simulation.md` (the solver, parameters, presets, colliders, baking, limits, measured performance), a "Drape" section in `docs/avatar-wardrobe.md` when task 6 ships, a README in `src/sim/`, `STRUCTURE.md` row, modules in `src/scene-studio/README.md`, roadmap row E8 status and checkbox in `docs/3d-studio-roadmap.md`, `data/changelog.json` entry.

Commit after each of: task 1, task 2, task 3, task 4, task 5 checkpoint, task 6, task 7, tasks 8 and 9.

## Definition of done

- [ ] `npx vitest run tests/sim-cloth.test.js tests/avatar-garment.test.js tests/avatar-garment-morph-conform.test.js` passes (and the soft-body test once task 7 ships).
- [ ] The Playwright cloth spec passes, including bake and GLB round trip; screenshot saved; frame time recorded.
- [ ] `/wardrobe` behaves exactly as before for anyone who does not press Drape (existing garment tests green).
- [ ] Roadmap row E8 reflects what shipped (cloth, drape, soft body each named).
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 063 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| The cloth explodes or jitters | More substeps with a smaller dt (XPBD is stable with substepping), clamp velocities, and add the failing case as a test before tuning. |
| A garment mesh is a triangle soup or non-manifold | Weld by position; skip bending constraints across non-manifold edges and report the count in the panel. |
| Morph-target bake is too large | Cap targets, lower the bake fps, or bake every Nth frame with linear morph interpolation; state the numbers in the doc. |
| Self-collision is needed for a garment | Out of the first slice; note where it shows (layered clothing) and add it as a later task in the progress log. |
| The session ends before drape or soft body | Ship the first slice, log the remaining tasks, keep the row **Partial**. |
| `/home` is full | `git worktree add /tmp/studio-063 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5063 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
