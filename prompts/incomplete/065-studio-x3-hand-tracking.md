# Hand tracking and grab in VR: tracked hands, pinch and grab, throw physics objects, with controller grip as the same path

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/065-studio-x3-hand-tracking.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/065-studio-x3-hand-tracking.md`.

**Priority:** P3 (Later) · **Area:** VR and AR, physics · **Dev port:** 5065 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row X3 ("Hand tracking and grab in VR", Gap, M, Later)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/065-studio-x3-hand-tracking` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/065-studio-x3-hand-tracking`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5065 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/065-studio-x3-hand-tracking.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "X3 \|X2 " docs/3d-studio-roadmap.md

# Has this order landed?
ls src/shared/xr/ 2>&1
grep -rn "hand-tracking\|XRHandModelFactory\|getHand(" src/ --include=*.js | grep -v vendor | head

# The VR entry this builds on (may or may not exist yet)
grep -n "^export\|hand-tracking\|optionalFeatures" src/shared/xr/vr.js 2>&1 | head
sed -n 1,41p src/desktop/world/xr.js

# Physics this grabs (may or may not exist yet)
ls src/physics/
grep -n "^export\|addBody\|addDynamicBox\|addDynamicBall\|addKinematicBox" src/physics/physics-world.js src/physics/scene-physics.js 2>&1 | head -20

# Scene Forge's existing hands (three-live, not ours)
grep -n "xr-hands\|grab" src/scene-forge/play.js api/_lib/scene-forge/three-live-guide.md | head -5
ls node_modules/three/examples/jsm/webxr/ 2>/dev/null | grep -i hand
grep -n "iwer" package.json
```

## What is known (re-verify)

- **No hand tracking in our own code** (checked 2026-12-18). Scene Forge's VR path hands off to Google's `<xr-live>` with `xr-hands` (`src/scene-forge/play.js`), and three-live supports a `grab` trait, but that is three-live's engine, not the shared stage. Three's addons ship `XRHandModelFactory` (and `OculusHandModel`) under `three/addons/webxr/`.
- **VR entry:** the shared module path is `src/shared/xr/vr.js` (`createVRMode({ renderer, scene, camera, container, ... })` returning `{ button, supported, enter(), exit(), rig, controllers, on(event, fn), dispose() }`, session with `local-floor` and the optional features `bounded-floor` and `hand-tracking`). If Step 0 finds it, use it. If it is missing, create the minimal version at exactly that path (support check, accessible "Enter VR" button, `local-floor` session requesting `hand-tracking` as an optional feature, a camera rig group, controllers with a ray, exit that restores the normal render loop), so whichever VR order runs later grows it instead of writing a second one. `src/desktop/world/xr.js` (`vrSupported()`, `enterVR(renderer, { onEnd })`) shows the session basics that work here.
- **Physics:** `src/physics/physics-world.js` (Rapier, lazy WASM, `PhysicsWorld.create()`, `addDynamicBox`, `addDynamicBall`, `addKinematicBox`, fixed 1/60 s substeps). A generic `addBody` and the scene `physics` component may exist in `src/physics/scene-physics.js` (another order adds them); if present, grab any object with a dynamic body; if absent, grab objects registered through `addDynamicBox` and `addDynamicBall` and expose a small `makeGrabbable(mesh, { shape })` helper in this order's module that creates the body through those existing methods.
- **Testing without a headset:** IWER (`iwer`, MIT, devDependency only) emulates a headset, controllers and hands in Chromium; read its docs for the hand-pose API before writing the test.

## Tasks

1. **Hands** `src/shared/xr/hands.js`: `createHands({ renderer, scene, rig })` that attaches both hands when the session has `hand-tracking` (mesh hand models from `XRHandModelFactory`, falling back to a joint-sphere model when the mesh profile cannot load), exposes joint poses, and detects gestures with hysteresis: pinch (thumb tip to index tip distance, on and off thresholds), grab (curl of the four fingers), and poke (index tip). Events `pinchstart`, `pinchend`, `grabstart`, `grabend`, `poke`. Controllers keep working when hands are not tracked; the module switches per input source on `inputsourceschange`.
2. **Grab and throw** `src/shared/xr/grab.js`: `createGrabSystem({ physics, hands, controllers, scene })`. Grabbable objects are dynamic physics bodies (or objects with the three-live-style `grab` flag in `userData.components.physics`). On grab start (hand grab or pinch, or controller squeeze), the nearest grabbable within reach is switched to kinematic and follows the hand's grip pose with its grab offset kept; on release it becomes dynamic again with the linear and angular velocity estimated from the last 100 ms of hand poses (least-squares over a ring buffer), so throws feel right. Two-hand grab scales nothing and is out of scope; a second hand grabbing a held object takes it over. Distance grab with a controller ray for objects out of reach.
3. **Wire it in:** `createVRMode` gains an option `hands: true` that sets up hands and the grab system when a physics world is supplied. Enable it where physics and VR meet: the Scene Studio Player (when its scene has physics bodies and VR is entered) and `/play` or any page Step 0 shows already combines `PhysicsWorld` with a VR entry. Pick the surfaces that exist on main and list them in the report.
4. **Feedback:** highlight the grabbable under a hand or ray, a short haptic pulse on grab for controllers (`gamepad.hapticActuators`), and no motion for users with `prefers-reduced-motion` beyond what the hands themselves do.
5. **Tests:** unit tests for gesture detection with recorded joint poses (open hand, pinch, fist; captured from IWER or the WebXR hand joint spec's reference poses, stored with their source), and throw-velocity estimation (a known linear motion yields its velocity within 5 percent). Playwright with IWER on `http://localhost:5065/`: enter VR with hands, move a hand to a cube, pinch, move, release with velocity, and assert the cube left the hand moving in that direction and then fell under gravity. Screenshots under `prompts/finish/_context/studio-shots/x3/`.
6. **Docs:** a Hands section in `docs/vr.md` (create the file if missing, with what VR exists and how to enter it) and the module API. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/xr-hands*.test.js tests/xr-grab*.test.js` passes.
- [ ] `npx playwright test tests/e2e/vr-hands.spec.js` passes with IWER (or, if IWER cannot emulate hand joints in the installed version, with controller squeeze for grab and throw, and the hand gesture path covered by the recorded-pose unit tests; say which in the report).
- [ ] `iwer` appears only in `devDependencies`.
- [ ] Entering VR without hand tracking (controllers only) still grabs with squeeze (tested).
- [ ] Docs and changelog updated; roadmap row X3 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| The shared VR module is missing | Create the minimal one at `src/shared/xr/vr.js` as described. Part of this order. |
| The scene physics component is missing | Use `PhysicsWorld`'s existing dynamic and kinematic bodies through `makeGrabbable`. Part of this order. |
| Hand mesh profiles fail to load (CDN for hand models) | Use the joint-sphere model; three's hand model profiles fetch from a CDN by default, so serve the profile assets from three.ws or use the sphere model, and say which. |
| No headset for a real check | IWER in tests; a real Quest pass after deploy is an owner check in the report. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/065-studio-x3-hand-tracking main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5065` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/065-studio-x3-hand-tracking`, log the state in the progress file, delete the ref later once the work is on main. |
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
