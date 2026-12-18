# 044 studio E4: Weight painting and rig fix-up in Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/044-studio-e4-weight-painting.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P2 (Next) · **Area:** Scene Studio, rigging, Rig Doctor · **Size:** M · **Dev port:** 5044 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E4 ("Weight painting and rig fix-up"; Today: "Auto-rig and Rig Doctor diagnose"; To do: "Paint weights on a rigged mesh; fix what Rig Doctor flags")

The goal: a rigged model that bends wrong can be fixed in the browser. Rig Doctor already says what is wrong (unweighted vertices, too many influences, unknown bone names). From its report, one click opens the model in Scene Studio in weight-paint mode: pick a bone, see its influence as a heat map, paint, smooth or subtract weight with a brush, pose the bone to check the bend live, run "fix what Rig Doctor flagged" (weight every unweighted vertex, cap influences at four, normalize), and export a GLB that Rig Doctor then passes.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-044` (not a branch) and delete it (`git push threews :refs/wip/studio-044`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5044 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 044, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "044" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/rig-report.js src/rig-doctor-page.js
ls src/scene-studio/modes.js src/scene-studio/brush.js src/scene-studio/weight-paint* 2>&1   # shared mode and brush helpers, or an earlier run
grep -n "unweightedVertices\|maxInfluences" src/rig-report.js src/rig-doctor-page.js | head
grep -n "Open in\|/scene" src/rig-doctor-page.js | head
npx vitest run tests/rig-report.test.js tests/glb-canonicalize.test.js tests/scene-studio-actions.test.js
```

## What is known (re-verify)

- **Rig Doctor** `/rig-doctor` (`pages/rig-doctor.html`, `src/rig-doctor-page.js`, doc `docs/rig-doctor.md`): runs in the browser, nothing uploaded. Analysis in `src/rig-report.js` (`analyzeGlb`, `readGlbJson`, `resolveGltfJoints`, `detectConvention`, `CANONICAL_TOTAL`, `LIMB_GROUPS`, `CONVENTIONS`), and a per-vertex skin-weight health pass that walks every `JOINTS_n`/`WEIGHTS_n` set and reports `{ maxInfluences, unweightedVertices, totalVertices }` (`report.skeleton.unweightedVertices`). Bone renaming is `canonicalizeGLBBones` in `src/glb-canonicalize.js`. The page can already repair non-standard bone names and preview the result.
- **Scene Studio** `/scene`: vendored three.js r184 editor plus sibling modules (`src/scene-studio/README.md`); never edit `vendor/**` except documented local modifications. GLBs enter through `src/scene-studio/loader.js` (`addGltfBufferToScene`, `parseGltfBuffer`); a hand-off from another page goes through IndexedDB with `src/shared/scene-handoff.js` (`takeSceneHandoff`, used for `/scene?handoff=1`). Undo is `editor.execute(Command)`.
- `three-mesh-bvh` 0.10.1 is a dependency (fast raycasts for the brush). three.js `SkinnedMesh` stores influences in `skinIndex` / `skinWeight` attributes (4 per vertex in three.js; extra glTF `JOINTS_1`/`WEIGHTS_1` sets are dropped by the loader, which is itself a cause of bad bends: report it).
- **Shared helpers other studio orders also look for** (do not exist yet, checked 2026-12-18): `src/scene-studio/modes.js` (an edit-mode switcher: `registerMode(editor, { id, label, icon, enter, exit })`, `enterMode(editor, id)`, `exitMode(editor)`, `activeMode(editor)`; while a mode is active the transform gizmo is hidden and pointer events go to the mode; Esc exits) and `src/scene-studio/brush.js` (radius and strength state, falloff curves `smooth | linear | constant`, a screen-space cursor ring, BVH raycast to the hit point and vertices inside the radius, `[` and `]` to resize, pressure from pointer events). If Step 0 finds them, use them and extend them only additively. If not, create the smallest complete versions this order needs at exactly those paths, with tests, and commit those files first and on their own.

## Tasks

1. **Shared helpers** (only if missing): `src/scene-studio/modes.js` and `src/scene-studio/brush.js` as described, with `tests/scene-studio-modes.test.js` and `tests/scene-studio-brush.test.js` (falloff values, vertex selection inside the radius on a known mesh). Commit and push them alone.
2. **Weight core** `src/scene-studio/weights.js` (pure, unit-tested): read and write a vertex's influences, `paint(mesh, boneIndex, vertices, amount, mode: add | subtract | replace | smooth)`, `normalize(vertices)`, `limitInfluences(4)` that keeps the largest and renormalizes, `fixUnweighted(mesh)` that gives each unweighted vertex the weights of its nearest weighted neighbours along the surface (fall back to nearest bone segment distance and say which was used), mirror across the X axis using the canonical left and right bone names from `src/glb-canonicalize.js`, and `weightHealth(mesh)` that returns the same three numbers Rig Doctor reports so the two always agree.
3. **Weight-paint mode** `src/scene-studio/weight-paint.js` registered through `modes.js`, offered when the selection is a `SkinnedMesh`: a bone list (canonical names first, search, click a bone in the viewport to pick it), a heat-map material swap showing the chosen bone's weights (blue 0 to red 1) restored on exit, the brush from `brush.js` with the four paint modes, a "Pose to test" toggle that lets the person rotate the chosen bone while painting and resets the pose on exit, and a "Fix what Rig Doctor flagged" button that runs `fixUnweighted`, `limitInfluences(4)` and `normalize` and shows the before and after `weightHealth`. Every stroke (pointer down to up) is one `SetSkinWeightsCommand` with `toJSON`/`fromJSON`, so undo and history work and co-editing sees the result (check `collab/scene-sync.js`: if skinned subtrees sync as a whole `tree` entry, make sure a weight edit triggers that entry's update, or document the limit).
4. **From Rig Doctor**: on `/rig-doctor`, when the report shows unweighted vertices or more than four influences, show "Fix weights in Scene Studio": stash the GLB through `src/shared/scene-handoff.js` and open `/scene?handoff=1&mode=weights`; Scene Studio enters weight-paint mode on the skinned mesh it receives. On export from Scene Studio, the existing GLB export carries the new weights; re-dropping it on Rig Doctor shows zero unweighted vertices.
5. **Tests**:
   - `tests/scene-weights.test.js`: paint modes, normalize, influence cap, `fixUnweighted` on a real rigged GLB from the repo with known unweighted vertices (find one Rig Doctor flags among its sample rigs or `public/` avatars; if none, strip weights from a copy in the test and record that), and `weightHealth` equal to `src/rig-report.js` numbers on the same file.
   - Playwright on `npx vite --port 5044 --strictPort`: open `/rig-doctor`, load a flagged GLB, click "Fix weights in Scene Studio", run the fix, export, load the export back into `/rig-doctor`, assert zero unweighted vertices. Screenshot the heat map.
6. **Docs**: "Weight painting" section in `docs/scene-studio.md`, a "Fix weights" note in `docs/rig-doctor.md`, modules listed in `src/scene-studio/README.md`, roadmap row E4 status and checkbox in `docs/3d-studio-roadmap.md`, `data/changelog.json` entry.

Commit after each of: task 1, task 2 with its test, task 3, task 4, tasks 5 and 6.

## Definition of done

- [ ] `npx vitest run tests/scene-weights.test.js tests/scene-studio-modes.test.js tests/scene-studio-brush.test.js` passes.
- [ ] The Rig Doctor to Scene Studio to Rig Doctor round trip in Playwright ends with zero unweighted vertices; heat-map screenshot saved.
- [ ] `weightHealth` and `src/rig-report.js` agree on the same file (asserted).
- [ ] Every stroke is one undo step (asserted).
- [ ] Roadmap row E4 shows **Have**.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 044 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No flagged rig in the repo | Make one in the test by zeroing weights on a copy of a repo avatar; say so in the test comment. |
| The GLB has more than four influences per vertex | three.js drops the extra set at load. Report it in the mode's health panel and in the doc; the fix caps at four, which is what the export writes. |
| Brush is slow on a dense mesh | Build the BVH once on mode entry (`three-mesh-bvh`), update only touched vertices, and measure frame time on the test avatar. |
| Another studio order built `modes.js` or `brush.js` differently | Use theirs; extend additively; never rename an export they rely on. |
| `/home` is full | `git worktree add /tmp/studio-044 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5044 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
