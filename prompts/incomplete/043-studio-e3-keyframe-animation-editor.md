# 043 studio E3: Keyframe animation editor in Scene Studio (keys on any property, curves, clip layering)

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/043-studio-e3-keyframe-animation-editor.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P2 (Next) · **Area:** Scene Studio, animation · **Size:** L · **Dev port:** 5043 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E3 ("Keyframe animation editor (keys on any property, curve editor, clip mixing)"; Today: "Timeline playback in Scene Studio"; To do: "Keying, curve editing, clip layering")

The goal: in `/scene`, a person selects anything (a prop, a light, a camera, a material, a bone of a rigged character), presses K on a property, moves the playhead, changes the value, presses K again, and gets an animation that plays in the timeline, edits as curves, layers with other clips, records to video and exports in the GLB. The existing timeline only plays clips that arrived inside imported files.

**First slice if the session runs out** (ship this, tested, before anything else): keying position, rotation, scale and visibility of any object plus material color and opacity, with linear, step and eased interpolation, a dope-sheet row per keyed property in the timeline, playback through the editor's mixer, undo for every key edit, and GLB export that keeps the clip. The curve editor and clip layering follow in that order.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-043` (not a branch) and delete it (`git push threews :refs/wip/studio-043`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5043 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 043, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "043" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/pose-animation.js
ls src/scene-studio/keyframes* src/scene-studio/anim-* 2>&1                # an earlier run's modules?
grep -rn "KeyframeTrack\|AddKeyCommand\|keyframe" src/scene-studio/*.js | head
git show HEAD:src/scene-studio/vendor/js/Animation.js | sed -n '140,200p'   # how the timeline draws tracks and scrubs
git show HEAD:src/scene-studio/vendor/README.md | sed -n '19,80p'          # local vendor modifications already made
npx vitest run tests/pose-animation.test.js tests/scene-studio-actions.test.js
```

Read the progress log entries for order 043: if an earlier run shipped the first slice, continue with the curve editor.

## What is known (re-verify)

- Scene Studio: vendored three.js r184 editor in `src/scene-studio/vendor/`, wrapped by sibling modules (`src/scene-studio/README.md`, `docs/scene-studio.md`). The rule: do not edit `vendor/**`; when a vendored file must change, the change is documented in `src/scene-studio/vendor/README.md` "Local modifications". Prefer a sibling module that listens to the editor's signals.
- The timeline is the vendored `src/scene-studio/vendor/js/Animation.js` (609 lines): play, pause, stop, time and duration text, mixer time scale, "Timeline area with track rows", scrubbing that calls `editor.mixer.update(0)`, and a clip list gathered from `object.animations` and `scene.animations`. `src/scene-studio/toolbar-a11y.js` (`enhanceAnimationA11y`) labels its transport buttons by SVG shape.
- `editor.mixer` is the editor's `AnimationMixer`. Clips on objects serialize with the scene JSON (autosave to IndexedDB through `editor.storage`) and export through `GLTFExporter` (File, Export, GLB and `src/scene-studio/actions.js` export presets).
- Undo: every change goes through `editor.execute(new SomeCommand(...))` (`vendor/js/Command.js`, `vendor/js/commands/*`). Co-editing syncs objects through `src/scene-studio/collab/scene-sync.js`; the shared schema is `src/scene-studio/collab/doc-schema.js`. Check whether `object.animations` survive a sync round trip (the `tree` kind keeps animated subtrees whole); if not, keys must be carried in a way the sync already transports (for example the object's JSON `animations`), and the order documents what syncs.
- Reusable core: `src/pose-animation.js` (Animation Studio at `/pose`): pure keyframe document, `EASINGS`, `DEFAULT_EASING = 'ease-in-out'`, slerp sampling, `bakeClip()` to a `THREE.AnimationClip`, `serializeClip()` to `{ name, duration, tracks }`, tested in `tests/pose-animation.test.js`. Reuse its easing table and bake approach; it is keyed by canonical bone names, while this editor keys arbitrary property paths, so extend or wrap it rather than copy it.
- `/scene?handoff=1` already receives baked clips from `/pose` (`src/shared/scene-handoff.js`); keep that path working.

## Tasks

1. **Keyframe document** `src/scene-studio/keyframes.js` (pure, no DOM): tracks keyed by `{ objectUuid, path }` where `path` is a three.js property binding (`.position`, `.quaternion`, `.scale`, `.visible`, `.material.color`, `.material.opacity`, a bone's `.quaternion`, a light's `.intensity` and `.color`, a camera's `.fov`), keys `{ t, value, interp: 'linear' | 'step' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier', handles? }`. Functions: `addKey`, `moveKey`, `deleteKey`, `sample(track, t)`, `bakeToClip(doc, root, { fps })` producing standard `KeyframeTrack`s (eased and bezier segments are resampled at the clip fps so any glTF player shows the same motion), and `fromClip(clip)` for editing an imported clip where possible.
2. **Commands** `src/scene-studio/keyframe-commands.js`: `AddKeyCommand`, `MoveKeysCommand`, `DeleteKeysCommand`, `SetKeyInterpolationCommand`, each extending the vendored `Command` with `toJSON`/`fromJSON` like the vendored commands, so undo, redo and history work.
3. **Keying UI** (sibling module `src/scene-studio/keying.js`): a diamond button next to each keyable field in the Object and Material sidebar panels (inject beside the vendored inputs from outside, as `toolbar-a11y.js` does), the K shortcut keys the transform of the selection, auto-key toggle, and keyed fields tinted when the playhead sits on a key. Every keyed object gets a clip named `Scene Studio` in `object.animations`, rebaked from the document on change and replayed through `editor.mixer`.
4. **Dope sheet**: in the timeline area, one row per keyed track under its object, keys drawn as diamonds, click to select, drag to move (snaps to frames at the clip fps), box select, Delete, copy and paste at the playhead. If the vendored `Animation.js` cannot host rows from outside, make the smallest local modification and document it in `vendor/README.md`.
5. **First slice checkpoint**: tests (task 8 unit parts), browser check, docs section, changelog, push. Log in the progress file. Continue only after this is on `main`.
6. **Curve editor**: a toggle switches the timeline area to value-over-time curves for the selected tracks (one colour per channel), bezier handles, zoom and pan, frame all, and per-key interpolation from a context menu. Everything goes through the commands from task 2.
7. **Clip layering**: a clip list per object (imported clips plus the authored one) with weight, time offset, loop mode and additive or override blending (`AnimationUtils.makeClipAdditive`); the mixer plays the layers together; settings persist in `object.userData.clipLayers` and are honoured by the GLB export (bake the mix to one clip on export when the target has no layering, and say so in the export dialog).
8. **Tests**:
   - `tests/scene-keyframes.test.js`: add, move, delete, sample with each interpolation, bezier resampling error under a stated tolerance, bake to clip and play the baked clip with a real `AnimationMixer` in node to the sampled values, `fromClip` round trip.
   - `tests/scene-keyframe-commands.test.js`: execute, undo, redo, `toJSON`/`fromJSON`.
   - A Playwright spec on `npx vite --port 5043 --strictPort` at `/scene`: add a box, key position at 0 s, move to 2 s, move the box, key, play, read the box position at 1 s from `window.editor`, export GLB and re-import it, the clip plays. Screenshot the dope sheet.
9. **Docs**: "Keyframe animation" section in `docs/scene-studio.md` (keying, dope sheet, curves, layers, what syncs in co-editing, export behaviour); new modules in `src/scene-studio/README.md`; roadmap row E3 status and checkbox in `docs/3d-studio-roadmap.md` (keep it **Partial** and name what is left if only the first slice shipped); `data/changelog.json` entry.

Commit after each of: tasks 1 and 2 with their tests, task 3, task 4, task 5 checkpoint, task 6, task 7, task 9.

## Definition of done

- [ ] `npx vitest run tests/scene-keyframes.test.js tests/scene-keyframe-commands.test.js tests/pose-animation.test.js` passes.
- [ ] The Playwright keyframe spec passes, including the GLB export and re-import round trip; the dope-sheet screenshot is saved.
- [ ] Every key edit is one undo step (asserted by the commands test).
- [ ] `/scene?handoff=1` from `/pose` still plays its clip (checked in the browser).
- [ ] Roadmap row E3 reflects what shipped (**Have** only when curves and layering both shipped).
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 043 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| The vendored timeline cannot be extended from outside | Make the smallest local change in `vendor/js/Animation.js` and record it in `vendor/README.md` "Local modifications", as earlier changes were. |
| Clips do not survive a co-editing sync | Document the limit, keep the authored keyframe document in a form the sync transports, and add a test for what does sync. Do not redesign the collab schema in this order. |
| glTF has no bezier interpolation that matches three.js | Resample eased and bezier segments to linear keys at the clip fps on export; the test pins the tolerance. |
| The session ends before curves or layering | Ship the first slice, log the remaining tasks in the progress log, keep the row **Partial**. |
| `/home` is full | `git worktree add /tmp/studio-043 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5043 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
