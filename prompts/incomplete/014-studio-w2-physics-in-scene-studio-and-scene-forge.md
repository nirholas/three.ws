# Physics in Scene Studio and Scene Forge scenes: rigid bodies, colliders, joints, a character controller and auto-colliders

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/014-studio-w2-physics-in-scene-studio-and-scene-forge.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/014-studio-w2-physics-in-scene-studio-and-scene-forge.md`.

**Priority:** P1 (Now) · **Area:** 3D studio, interactive worlds · **Dev port:** 5014 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W2 ("Physics in any scene", Partial, M, Now)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/014-studio-w2-physics-in-scene-studio-and-scene-forge` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/014-studio-w2-physics-in-scene-studio-and-scene-forge`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5014 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/014-studio-w2-physics-in-scene-studio-and-scene-forge.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W2 " docs/3d-studio-roadmap.md

# The physics core and who uses it
wc -l src/physics/physics-world.js
grep -n "^export\|^\s\+[a-zA-Z]\+(.*) {$" src/physics/physics-world.js | head -40
grep -rln "physics/physics-world" src/ | head -20
grep -n "rapier" package.json

# Has any of this order already landed?
ls src/physics/ src/scene-studio/ | grep -i phys
grep -rn "userData.components\|components.physics" src/scene-studio/ src/shared/ 2>/dev/null | head
grep -n "physics" src/scene-studio/agent-tab.js | head

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1

# Scene Forge: does the non-XR <three-live> player simulate physics traits?
grep -n "physics\|joint\|character" api/_lib/scene-forge/three-live-guide.md | head -5
grep -n "loadXrLive\|loadThreeLive\|createLiveElement" src/scene-forge/*.js
ls public/three/live/ 2>/dev/null | head   # copied by scripts/copy-three-decoders.mjs on npm install, not in git

# The readiness grade that drives auto-colliders
curl -s "https://three.ws/api/sim-readiness?src=https://three.ws/avatars/default.glb" | head -c 600; echo
```

Write down what exists before building. Skip any task Step 0 shows is already on `main` and working.

## What is known (re-verify)

- **The physics core** is `src/physics/physics-world.js` (502 lines): a wrapper over Rapier (`@dimforge/rapier3d-compat` ^0.21.0, WASM inline, loaded by a dynamic `import()` inside `initRapier()` on purpose so it never sits on a page's critical path; keep it that way). `PhysicsWorld.create()`, fixed 1/60 s substeps in `step(dt)`, `addGround`, `addHeightfield`, `addStaticBox`, `addStaticCylinder`, `addDynamicBall`, `addDynamicBox`, `addKinematicBox`, `createVehicle`, `clearObstacles`, `clearDynamics`, `dispose`, plus a kinematic capsule character controller (slides along walls, steps up ledges, snaps to ground, pushes dynamic bodies). The character body's translation is its feet. No generic convex-hull or trimesh collider and no joints API as of 2026-12-18 (verify).
- `/play` (`pages/play.html` -> `src/game/play-entry.js` -> `play-world.js`) and `/walk` (`src/walk.js` imports `PhysicsWorld` near line 55) use it. Do not change the behavior of any existing method: vehicles and the walk controller depend on them. Add new methods instead.
- `scripts/verify-w02-physics-core.mjs` proves the vehicle controller against real Rapier in Node, with no browser. Use the same pattern for this order's unit tests (real Rapier, real stepping, no mocks).
- **Scene Studio** (`/scene`, `pages/scene.html`, `src/scene-studio/`, read its `README.md`) vendors the three.js r184 editor. Wrappers never touch `vendor/**` except documented local changes listed in `src/scene-studio/vendor/README.md`. The Agent tab (`src/scene-studio/agent-tab.js`) drives the editor through undoable `editor.execute(Command)` calls; its tools today are `list_objects`, `add_object`, `build_world`, `move_object`, `rotate_object`, `scale_object`, `set_material_color`, `delete_object`. Co-editing lives in `src/scene-studio/collab/` (Yjs, `scene-sync.js`). The project renderer can be `WebGLRenderer` or `WebGPURenderer`; physics does not care, but debug collider wireframes must render in both.
- **Scene Forge** (`/scene-forge`, `/scene-forge/:id`, `/scene-forge/play`; `src/scene-forge/main.js`, `play.js`, `live.js`) runs model-written scene scripts inside Google's `<three-live>` element (Apache-2.0, vendored to `/three/live/` by `scripts/copy-three-decoders.mjs`). Scripts declare physics as traits: `mesh.userData.xr = { physics: { body, shape, mass, restitution, friction, ... }, joint: { type: 'hinge' | 'slider' | 'spring' | 'ball', ... }, character: { ... } }` (`api/_lib/scene-forge/three-live-guide.md`). `loadXrLive()` in `src/scene-forge/live.js` describes `<xr-live>` as "WebXR: hands, anchors, measuring, physics". Whether the plain `<three-live>` player simulates the `physics` trait outside XR is unknown: measure it. The editor examples in `src/scene-forge/main.js` promise "a marble that rolls down under physics", so if traits do not simulate on `/scene-forge/:id`, that is the Scene Forge half of this order.
- **Simulation readiness grade:** `api/_lib/sim-readiness.js` `gradeSimReadiness(buffer)` returns `verdict` (`simulation_ready` | `needs_scale` | `needs_repair` | `unusable`), `blockers`, `mass` (exact volume, centroid, inertia at unit density), a convex proxy (`collision`), `scale`, `bounds`. Served free by `GET /api/sim-readiness?src=<glbUrl>` (`api/sim-readiness.js`) and the MCP tool `grade_sim_readiness` (`api/_mcp3d/tools/sim-readiness.js`); spec `specs/SIM_READINESS.md`. It never invents a mass: when scale is unknown it says so. Auto-colliders must keep that honesty.

### Shared scene-component contract (check, then reuse or create)

Several studio orders attach data-driven components (physics, behaviors, audio, particles, in-world UI, navigation) to scene objects. They meet in one small registry so Scene Studio, published builds and `<three-scene>` all run the same code. This order may be the first to need it, or another order may have built it already; Step 0 tells you which.

- Paths: `src/shared/scene-components/index.js` (registry) and `src/shared/scene-components/runtime.js` (runner), test `tests/scene-components.test.js`. Does not exist yet (checked 2026-12-18).
- Data lives on `object.userData.components.<name>` as plain JSON, so it survives Scene Studio autosave (`editor.toJSON()`), the collab Yjs document, the publish zip and GLB export (`extras`).
- Registry API: `registerComponent(name, { schema, defaults, attach(object, data, ctx) -> handle, detach(handle, ctx), update?(handle, dt, ctx) })`, `getComponent(name)`, `listComponents()`. `schema` is a small JSON-schema-style field list used to render editor panels and validate agent input.
- Runtime API: `createSceneRuntime({ scene, camera, renderer, domElement })` returns `{ start(), update(dt), stop(), dispose(), services }`. `start` walks the scene and attaches every registered component found in `userData.components`; `stop` detaches in reverse order and restores the scene; `ctx` is `{ scene, camera, renderer, domElement, runtime, services }`, where `services` is a `Map` components use to share one singleton each (one physics world, one audio listener, one pointer raycaster).
- Field names follow the three-live trait vocabulary in `api/_lib/scene-forge/three-live-guide.md` where a trait exists (`physics`, `joint`, `audio`, `particles`, `navigable`, `zone`, `character`), so a Scene Forge trait and a Scene Studio component mean the same thing.
- If Step 0 finds the registry: register into it and change its API only additively. If it is missing: create exactly the API above with its test, commit and push it on its own first (`feat(scene-components): shared component registry and runtime`), then build on it. Another order may create it in parallel: on a rebase conflict keep one copy and merge both sides' additions.
- Scene Studio play hook: the vendored player is `src/scene-studio/vendor/js/libs/app.js` (`APP.Player`; `await renderer.init()` path for `WebGPURenderer`, `WebGLRenderer` otherwise), copied to `public/scene-studio/app/app.js` for the publish zip, and started by `src/scene-studio/vendor/js/Player.js` on `signals.startPlayer` (`player.load(editor.toJSON()); player.play()`). If Step 0 finds no hook, add the smallest one: an optional `runtimeFactory` option on `APP.Player` (both copies, kept identical) that is called after `load`, ticked inside the update loop and disposed on `stop`; `Player.js` passes `createSceneRuntime`. The publish zip keeps working without it. Record the change in `src/scene-studio/vendor/README.md`, which lists every local change to vendored files.

## Tasks

1. **Physics core additions** in `src/physics/physics-world.js` (additive only): `addBody({ object, body: 'dynamic'|'static'|'kinematic', shape: 'box'|'sphere'|'capsule'|'cylinder'|'convexHull'|'trimesh', mass, restitution, friction, linearDamping, angularDamping, gravityScale, lockRotation })` that builds the collider from the object's world-space geometry and returns a handle synced to the mesh each step; `removeBody(handle)`; `addJoint({ a, b, type: 'hinge'|'slider'|'ball'|'spring', anchor, axis, limits, stiffness, damping })` over Rapier impulse joints; trimesh only for static bodies. Unit tests in `tests/physics-world-bodies.test.js` with real Rapier: a 1 m box dropped from 3 m rests on the ground at y 0.5 within 1 cm after 3 s; a convex hull of a real GLB mesh falls and settles; a hinge joint respects its limits; removing a body leaves no collider behind.
2. **The `physics` and `joint` components** in `src/physics/scene-physics.js` (if Step 0 shows a minimal version already exists, grow that one), registered in the scene-component registry: one `PhysicsWorld` per runtime (in `ctx.services`), every object with `userData.components.physics` gets a body on `start`, transforms are restored on `stop` so pressing Stop returns the scene to its edited state exactly. Field names match the three-live `physics` and `joint` traits.
3. **The `character` component:** a capsule driven by the existing kinematic character controller with WASD/arrow keys and touch joystick, third-person follow camera, jump. It must not break orbit controls outside play mode.
4. **Auto-colliders from the readiness grade:** a function `autoCollider(object, grade)` that maps a grade to a collider: `simulation_ready` -> dynamic convex hull with mass from the measured volume times a stated default density (record the density in the component as `density`, flagged `assumed: true`); `needs_scale` -> collider plus a visible warning that the size is a guess; `needs_repair` or `unusable` -> static box proxy plus the blockers shown to the user. Objects loaded from a URL use `GET /api/sim-readiness?src=`; objects without a URL get a client-side convex hull (`three/addons/geometries/ConvexGeometry.js`) and are labelled "not graded". Capture one real response from the live endpoint into `tests/fixtures/sim-readiness/` with the capture date, and test the mapping against it.
5. **Scene Studio Physics panel** (`src/scene-studio/physics-panel.js`, mounted like the other wrapper tabs): body type, shape, mass, friction, restitution, joint editor (pick the second object), "Auto colliders" for the selection or the whole scene, and a "Show colliders" toggle that draws collider wireframes. Every edit goes through an undoable command so it syncs over collab and lands in autosave.
6. **Play mode:** pressing Play in Scene Studio runs the runtime (hook from the contract above), so bodies fall, roll and collide, joints swing, and the character walks. Stop restores the scene. The published zip keeps working.
7. **Agent parity:** add Agent tab tools `set_physics` (object, body, shape, mass, friction, restitution), `add_joint`, and `auto_colliders` (selection or all), executed as undoable commands like the existing tools. The Agent tab prompt lists them.
8. **Scene Forge:** measure on the dev server whether a forged scene with `physics` traits simulates on `/scene-forge/:id` and `/scene-forge/play`. If it does, add a Playwright check that proves it (a body's y position falls over time) and document it. If it does not, make those pages run the physics-capable engine path (for example the `<xr-live>` bundle, which carries physics, with XR left off until the visitor asks for it) or run the traits through `src/physics/scene-physics.js` reading `userData.xr.physics`; pick the option that keeps scripts unchanged, and prove it with the same check. Never edit the vendored three-live bundles.
9. **Docs:** a Physics section in `docs/scene-studio.md` (panel, components, auto-colliders and what "assumed" means, agent tools) and a physics note in `docs/scene-forge.md`. Changelog entry per the changelog skill.

## Definition of done

- [ ] `npx vitest run tests/physics-world-bodies.test.js tests/scene-components.test.js` passes (plus any other test file you added).
- [ ] `node scripts/verify-w02-physics-core.mjs` still passes (vehicles unchanged).
- [ ] A Playwright run on `http://localhost:5014/scene` adds a box with a dynamic body above a static ground, presses Play, and asserts the box falls and comes to rest; pressing Stop restores its edited position. Screenshot saved under `prompts/finish/_context/studio-shots/w2/`.
- [ ] A Playwright run on `/scene-forge/play#s=...` with a script that declares a dynamic `physics` trait shows the body moving under gravity.
- [ ] The auto-collider mapping test runs against a real captured `/api/sim-readiness` response with its date.
- [ ] The Agent tab exposes `set_physics`, `add_joint`, `auto_colliders` (`grep -n "set_physics\|add_joint\|auto_colliders" src/scene-studio/agent-tab.js`).
- [ ] `/play` and `/walk` still load and walk on the dev server (smoke check, screenshot).
- [ ] `docs/scene-studio.md`, `docs/scene-forge.md` and the changelog are updated; roadmap row W2 ticked.
- [ ] `grep -nP '[\x{2013}\x{2014}]'` over every changed file prints nothing.
- [ ] Everything committed and pushed: `git log threews/main --oneline -5` shows your commits; `git status --short` lists none of your files.

## Never blocked

| Blocker | Answer |
|---|---|
| Rapier WASM in Node tests | `initRapier()` already works in Node (`scripts/verify-w02-physics-core.mjs` proves it). Import the same module. |
| `/api/sim-readiness` slow or down | Use the captured fixture for tests; in the UI show "grade unavailable" and fall back to the client-side hull, labelled "not graded". Never a made-up verdict. |
| `public/three/live/` missing in your checkout | `node scripts/copy-three-decoders.mjs` after `npm ci` copies it. |
| Scene Forge physics needs a change inside three-live | Do not edit the vendored bundle. Use the engine variant that has physics, or the trait bridge in task 8. |
| Collab sync of new component data | Component data is plain JSON in `userData`, so it rides the existing scene sync. If `scene-sync.js` drops `userData`, fix that in a separate commit with a test. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/014-studio-w2-physics-in-scene-studio-and-scene-forge main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5014` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/014-studio-w2-physics-in-scene-studio-and-scene-forge`, log the state in the progress file, delete the ref later once the work is on main. |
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
