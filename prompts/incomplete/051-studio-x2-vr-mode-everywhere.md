# VR mode everywhere: one "Enter VR" in the shared stage with headset, controllers, teleport and snap turn, on every scene and embed

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/051-studio-x2-vr-mode-everywhere.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/051-studio-x2-vr-mode-everywhere.md`.

**Priority:** P2 (Next) · **Area:** VR and AR, shared stage, embeds · **Dev port:** 5051 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row X2 ("VR mode on every scene and embed (headset, controllers, teleport)", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/051-studio-x2-vr-mode-everywhere` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/051-studio-x2-vr-mode-everywhere`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5051 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/051-studio-x2-vr-mode-everywhere.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "X2 " docs/3d-studio-roadmap.md

# Has a shared VR module landed (another order may have created a minimal one)?
ls src/shared/xr/ 2>&1
grep -rn "shared/xr/vr\|createVRMode" src/ --include=*.js | head

# Every VR entry point today
grep -rln "immersive-vr" src/ --include=*.js
sed -n 1,41p src/desktop/world/xr.js
grep -n "immersive\|enterXR\|offerXR" src/scene-studio/vendor/js/Menubar.View.js src/scene-studio/vendor/js/Viewport.XR.js | head
grep -n "immersive-vr\|xr-live\|xr-hands" src/scene-forge/play.js src/scene-forge/main.js | head
grep -n "immersive\|'ar'\|_refreshAR" src/element.js | head
sed -n 1,30p src/xr.js

# Optional neighbours (used when present, never required)
ls src/shared/navmesh/ src/physics/scene-physics.js src/three-scene/ 2>&1
grep -n "iwer" package.json
```

## What is known (re-verify)

- **VR exists in pockets** (checked 2026-12-18):
  - `src/desktop/world/xr.js` (41 lines): `vrSupported()` and `enterVR(renderer, { onEnd })`, `local-floor` reference space, rig placed at the player's feet. Used by the desktop world only.
  - Scene Studio's vendored editor has editor-in-XR (`src/scene-studio/vendor/js/Viewport.XR.js`: `XRControllerModelFactory`, `HTMLMesh` sidebar, `InteractiveGroup`; `Menubar.View.js` offers `immersive-ar` or `immersive-vr` through `signals.enterXR`). The Player (the Play button and the publish zip, `vendor/js/libs/app.js`) has no VR.
  - Scene Forge `/scene-forge/play` (`src/scene-forge/play.js` near line 60) checks `immersive-vr`, shows "Enter VR", and opens the compiled GLB in Google's `<xr-live>` with `xr-hands`. That path works through three-live and stays as it is.
  - `/xr` (`pages/xr.html`, `src/xr.js`) is immersive **AR** with the avatar (`WebXRSession` in `src/ar/webxr.js`), not VR.
  - `<agent-3d>` (`src/element.js`) has AR (`ar`, `ar-modes`, `_refreshAR`, "View in your space") and no VR.
- **The shared stage** is `Viewer` in `src/viewer.js` (behind `<agent-3d>`; WebGL2 or opt-in WebGPU through `src/renderer-factory.js`) plus the standalone render kit `src/render/` (`createRenderLoop`). VR needs the renderer's `setAnimationLoop`, so the render loop and frame governor must hand over to XR while a session runs and take back after.
- **Testing without a headset:** the Immersive Web Emulation Runtime (`iwer`, MIT, 2.9.2 on npm on 2026-12-18) emulates a headset, controllers and hands in a normal browser. Add it as a devDependency only; it must never ship in product bundles.

## Tasks

1. **Shared module** `src/shared/xr/vr.js`. If Step 0 shows a minimal version exists (the `<three-scene>` order creates `createVRMode({ renderer, scene, camera, container })` with a button, a `local-floor` session, controllers with a ray and exit), grow that one and keep its signature. Full API: `createVRMode({ renderer, scene, camera, container, floor, teleportTargets, onEnter, onExit })` returning `{ button, supported, enter(), exit(), rig, controllers, on(event, fn), dispose() }`. Inside: support detection, an accessible "Enter VR" button (hidden when unsupported, never a dead button), session with `local-floor` and optional features `bounded-floor` and `hand-tracking` (requested as optional so X3 can use it), a camera rig group, controller models from `XRControllerModelFactory`, a pointer ray, **teleport** (hold the thumbstick forward or the trigger: parabolic arc to a walkable surface, a landing marker, fade on jump; valid targets are the floor, `teleportTargets`, or the walkable area of a baked navmesh when `src/shared/navmesh/` exists), **snap turn** 30 degrees on thumbstick left and right, comfort fade on teleport, and clean exit that restores camera, controls and the normal render loop. A `select` event from controllers is re-emitted so scenes can react.
2. **`src/desktop/world/xr.js`** delegates to the shared module (keep its exports so its callers are unchanged).
3. **`<agent-3d>`:** a `vr` boolean attribute adds the "Enter VR" button inside the element UI, places the avatar on the floor in front of the visitor at a comfortable distance, and keeps the avatar's speech, lip sync and look-at working in VR (look-at targets the headset). Document it in `docs/web-component.md`.
4. **Scene Studio Player and the publish zip:** "Enter VR" in Play mode and in published scenes (through the documented `APP.Player` hook pattern in `src/scene-studio/vendor/README.md`; keep `vendor/js/libs/app.js` and `public/scene-studio/app/app.js` identical; bundle the module into the zip next to `app.js`). The editor's own editor-in-XR stays as it is.
5. **`<three-scene>`:** if `src/three-scene/` exists on main, make its `vr` attribute use the full module. If it does not, skip this task and say so in the progress log.
6. **Render loop hand-over:** `createRenderLoop` in `src/render/render-loop.js` and `Viewer` pause their own RAF and frame governor during a session and resume after; a test proves no double rendering (frame counter) and no leaked `setAnimationLoop`.
7. **Tests:** unit tests for teleport arc math (landing point on a plane and on a raised step, rejection on walls and beyond max range) and snap-turn rig math; Playwright with IWER emulating a Quest headset on `http://localhost:5051/`: a page with `<agent-3d vr>` enters VR, a controller trigger on the floor teleports the rig to that spot (assert rig position), snap turn rotates by 30 degrees, exit restores the normal view. The same for the Scene Studio Player.
8. **Docs:** `docs/vr.md` (where VR is available, controls, comfort options, the module API for developers) linked from `docs/web-component.md` and `docs/scene-studio.md`. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/xr-vr*.test.js` passes (teleport arc, snap turn, loop hand-over).
- [ ] `npx playwright test tests/e2e/vr-mode.spec.js` passes with IWER for `<agent-3d vr>` and the Scene Studio Player; screenshots of the emulated session under `prompts/finish/_context/studio-shots/x2/`.
- [ ] On a browser without WebXR the button is absent and nothing throws (asserted).
- [ ] `iwer` appears only in `devDependencies`, and `grep -rn "iwer" dist-lib/ dist/ 2>/dev/null` after a build finds nothing.
- [ ] `src/desktop/world/xr.js` callers unchanged; Scene Forge's VR path unchanged.
- [ ] Docs and changelog updated; roadmap row X2 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| No headset | IWER in Playwright. Note in the report that a real-headset pass (Quest browser) is an owner check after deploy. |
| WebGPU renderer and XR | three's WebGPU renderer XR support varies by version: if a session cannot start on WebGPU, fall back to the WebGL2 renderer for the VR session through `src/renderer-factory.js`, and test both. |
| `<three-scene>` or the navmesh is not on main | The module works without them; those integrations are conditional by design. |
| Comfort | Teleport plus snap turn is the default; never ship smooth locomotion on by default. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/051-studio-x2-vr-mode-everywhere main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5051` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/051-studio-x2-vr-mode-everywhere`, log the state in the progress file, delete the ref later once the work is on main. |
| You want to see it in production | Owner step. Put the deploy command (`deploy/oracle/up.sh` per `docs/ops/oracle-production.md`) in the owner message; never run it. |

## Report

End the session with exactly this, nothing else:

1. **Step 0 output:** the measured starting state in a few lines (what already existed, what was missing).
2. **Commits pushed:** each hash with its subject, and `git log threews/main --oneline -5`.
3. **Tests:** the commands you ran and their pass/fail summary; screenshots or recordings with their paths.
4. **Live vs main:** what is only on main (everything, until the owner deploys) and what `curl -s https://three.ws/api/version` reported.
5. **Owner steps (one batched list):** deploys, publishes or anything else gated, each with its exact command.
6. **Judgment calls:** one line each.
7. **Found, not fixed:** bugs outside this order's scope, with file paths.
