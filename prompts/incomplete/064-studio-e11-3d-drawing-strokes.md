# 064 studio E11: Draw 3D strokes in space in Scene Studio, then in AR Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/064-studio-e11-3d-drawing-strokes.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P3 (Later) · **Area:** Scene Studio, AR Studio · **Size:** M · **Dev port:** 5064 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E11 ("3D drawing strokes in space (annotate or sketch inside a scene)"; Status Gap; To do: "Stroke tool in Scene Studio and AR")

The goal: pick up a pen inside a scene. In `/scene`, a person draws strokes on surfaces or in the air (on a plane facing the camera at a chosen depth) to sketch an idea, circle a problem for a collaborator, or block out a shape. Strokes have colour, width and a smooth tapered look, are real objects that undo, sync to co-editors and export to GLB as meshes. In `/ar/studio`, the same tool draws in the room through the phone.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-064` (not a branch) and delete it (`git push threews :refs/wip/studio-064`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5064 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 064, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "064" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/ar-studio.js packages/ar-studio/
ls src/scene-studio/modes.js src/scene-studio/brush.js src/strokes src/scene-studio/stroke* 2>&1   # shared helpers, or an earlier run
git show HEAD:src/asset-studio/geometry.js | grep -n "^export"                  # MeshBuilder, addTube, addStrip, transportFrames
git show HEAD:src/ar-studio.js | sed -n '1,30p'
npx vitest run tests/scene-studio-actions.test.js $(ls tests/*ar-studio* 2>/dev/null | tr '\n' ' ')
```

## What is known (re-verify)

- **Scene Studio** `/scene` (`src/scene-studio/README.md`): sibling modules only; undo via `editor.execute(Command)` (vendored `AddObjectCommand`, `MultiCmdsCommand`); co-editing syncs objects, geometries and materials (`src/scene-studio/collab/scene-sync.js`, schema `collab/doc-schema.js`); pinned comments (`collab/comments.js`) already anchor text to a mesh point in object space, which strokes complement for drawn marks.
- **Geometry helpers to reuse**: `src/asset-studio/geometry.js` exports `MeshBuilder`, `transportFrames(points)`, `addTube(mb, points, radius, radialSegments, wind, opts)`, `addStrip(mb, points, widthAt, sideDir, wind, opts)`. A stroke as a tube or a camera-facing ribbon built from these exports to glTF as a normal mesh (unlike `Line2`, which glTF cannot carry). `three-mesh-bvh` gives fast surface hits for drawing on meshes.
- **AR Studio** `/ar/studio` (`pages/ar-studio.html`, `src/ar-studio.js`, doc `docs/ar-studio.md`, shared code in `packages/ar-studio/src/studio/`): three render modes (WebXR immersive-ar with hit-test and one `XRAnchor` per placed model through `MultiPlaceSession`; camera passthrough with gyro world-lock and touch gestures on the floor plane; plain 3D preview), scene state in localStorage and `?src=` links, shared rooms through `src/ar/studio-net.js` with `localToShared` / `sharedToLocal` coordinates.
- **Shared helper other studio orders also look for** (does not exist yet, checked 2026-12-18): `src/scene-studio/modes.js` (`registerMode(editor, { id, label, icon, enter, exit })`, `enterMode`, `exitMode`, `activeMode`; while a mode is active, click-select is suspended and pointer events go to the mode; Esc exits). If Step 0 finds it, use it and extend it only additively; if not, create the smallest complete version at exactly that path with `tests/scene-studio-modes.test.js` and commit those two files first, on their own.

## Tasks

1. **Shared mode switcher** (only if missing) with its test. Commit alone.
2. **Stroke core** `src/strokes/` (pure, no DOM, shared by Scene Studio and AR): `sample.js` (input smoothing with a one-euro filter, resampling to even spacing, Ramer-Douglas-Peucker simplification with a tolerance), `build.js` (a stroke `{ points, widths, color, style: 'tube' | 'ribbon', taper }` to a `BufferGeometry` through `MeshBuilder` / `addTube` / `addStrip`, with pressure-driven width and end tapers), and a compact serialization (`toJSON`/`fromJSON`, quantized) stored in `object.userData.stroke` so a stroke can be rebuilt or edited later. Tests in `tests/strokes.test.js`: smoothing stability, resample spacing, simplification bounds, geometry vertex counts and bounding boxes for known inputs, round trip.
3. **Scene Studio draw mode** `src/scene-studio/stroke-mode.js` registered through `modes.js` (key D): draw on surfaces (BVH hit, offset along the normal so strokes do not z-fight) or in the air on a camera-facing plane at the depth of the last hit or a chosen depth; colour swatches plus a picker, width, style, pressure from pointer events; erase mode (click a stroke); each finished stroke is one `AddObjectCommand` of a mesh named "Stroke" under a "Strokes" group, so undo, co-editing and export work without new plumbing. Strokes drawn by a collaborator show in their presence colour by default.
4. **AR Studio**: in `/ar/studio`, a draw toggle. In WebXR, draw in the air from the controller or the screen touch ray at a fixed distance in front of the device, anchored with an `XRAnchor` like placed models; in passthrough mode, draw on the floor plane and in the air at a fixed distance; strokes persist in the scene state, travel through `?src=` links within the existing size limits (simplified points), and reach other people in a shared room through `studio-net.js` coordinates. Reuse `src/strokes/` for geometry.
5. **Tests in the browser**: Playwright on `npx vite --port 5064 --strictPort`: at `/scene`, add a box, enter draw mode, draw a scripted pointer path across its face, assert one "Stroke" object exists with vertices near the box surface, Ctrl+Z removes it, export GLB and re-import with the stroke mesh present; at `/ar/studio` in plain 3D preview mode, draw a stroke, reload with the share link, the stroke is restored. Screenshots of both.
6. **Docs**: "Drawing strokes" sections in `docs/scene-studio.md` and `docs/ar-studio.md` (tools, shortcuts, how strokes sync and export, limits), a README in `src/strokes/`, `STRUCTURE.md` row for the directory, modules in `src/scene-studio/README.md`, roadmap row E11 status and checkbox in `docs/3d-studio-roadmap.md`, `data/changelog.json` entry.

Commit after each of: task 1, task 2, task 3, task 4, tasks 5 and 6.

## Definition of done

- [ ] `npx vitest run tests/strokes.test.js tests/scene-studio-modes.test.js` passes.
- [ ] The Playwright stroke specs for `/scene` and `/ar/studio` pass; screenshots saved.
- [ ] A stroke drawn in one co-editing tab appears in the other (checked with the collab harness in `docs/scene-studio-co-editing.md`, noted in the report).
- [ ] WebXR drawing is checked on a real Android phone only if one is available; otherwise the report says it was verified in preview and passthrough modes only, and the doc says the same.
- [ ] Roadmap row E11 shows **Have** (or **Partial** naming what is left).
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 064 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No WebXR device | Verify the preview and passthrough modes; keep the WebXR path behind the same code and say plainly in the report and doc that it was not run on a device. |
| Share links get too long with strokes | Simplify points harder for links and cap the stroke count in a link with a visible note; full scenes still save locally. |
| Strokes z-fight on surfaces | Offset along the hit normal by a fraction of the stroke width and use `polygonOffset` on the stroke material. |
| `src/asset-studio/geometry.js` does not fit a ribbon | Extend it additively (Asset Studio tests must stay green) or build the ribbon in `src/strokes/build.js` and say why. |
| `/home` is full | `git worktree add /tmp/studio-064 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5064 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
