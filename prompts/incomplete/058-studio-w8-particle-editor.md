# Particle systems authored in the editor: a GPU particle component with presets and a live editor panel in Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/058-studio-w8-particle-editor.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/058-studio-w8-particle-editor.md`.

**Priority:** P3 (Later) · **Area:** 3D studio, real-time effects · **Dev port:** 5058 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W8 ("Particle systems authored in the editor", Partial, M, Later)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/058-studio-w8-particle-editor` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/058-studio-w8-particle-editor`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5058 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/058-studio-w8-particle-editor.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W8 " docs/3d-studio-roadmap.md

# Has this order landed (or a minimal particles module from another order)?
ls src/shared/particles/ 2>&1
grep -rn "components.particles\|shared/particles" src/ --include=*.js | head

# The particle effects that exist on specific pages today
sed -n 1,20p src/game/fireworks.js
sed -n 1,12p public/fluid-particles.js
ls character-studio/src/library/particle/
grep -n "particles" api/_lib/scene-forge/three-live-guide.md | head -3

# Scene Studio renderer options (particles must run on both)
grep -n "WebGPURenderer\|WebGLRenderer" src/scene-studio/vendor/js/libs/app.js src/scene-studio/vendor/js/Viewport.js | head
grep -n "^export" src/render/webgpu-material-compat.js

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **Particles exist only as one-off page effects** (checked 2026-12-18): `src/game/fireworks.js` (the `/play` plaza fireworks: one `THREE.Points` per burst, additive blending, analytic per-frame simulation, zero allocations after launch, full disposal), `public/fluid-particles.js` (raw WebGL curl-noise hero for the homepage, about 6 KB, no three.js), `character-studio/src/library/particle/` (`particle.js`, `shader.js`, `mesh.js`, `utils.js`), `src/agora/economy-fx.js`. None is a reusable, data-driven component, and none is authorable in an editor.
- **Scene Forge's three-live trait** `particles: { preset: 'rain' | 'snow' | 'sparks' | 'confetti', count, area, speed }` (`api/_lib/scene-forge/three-live-guide.md`). Use the same preset names and fields where they overlap so both tools mean the same thing.
- **Scene Studio's project renderer** can be `WebGLRenderer` or `WebGPURenderer` (`src/scene-studio/vendor/js/libs/app.js` picks by `project.renderer`). A classic `ShaderMaterial` does not run on `WebGPURenderer`, and node materials do not run on the classic `WebGLRenderer`. The particle system needs a material path for each, with the same simulation maths. `src/render/webgpu-material-compat.js` and the TSL modules (`src/viewer/cinematic-tsl.js`, `src/scene-studio/tsl-editor.js`) show how this repo writes TSL.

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

1. **Simulation model** `src/shared/particles/model.js` (pure): emitter params `{ preset, maxParticles, rate, burst: [{ time, count }], loop, duration, lifetime: [min, max], speed: [min, max], shape: 'point' | 'sphere' | 'box' | 'cone' | 'disc', shapeSize, coneAngle, gravity, drag, curlNoise: { strength, frequency }, sizeOverLife: [stops], colorOverLife: [stops with rgba], spin, blending: 'additive' | 'normal', texture: 'soft' | 'spark' | 'smoke' | 'square' | url, worldSpace }`, validation, and the closed-form per-particle state at time t (spawn time and seed per slot, position from initial velocity, gravity and drag in closed form, curl noise as a deterministic offset), so the GPU never needs read-back and the CPU cost per frame is one uniform update. Unit-test the maths against a small CPU reference integrator.
2. **Renderers** `src/shared/particles/webgl.js` (instanced quads with a `ShaderMaterial`) and `src/shared/particles/webgpu.js` (the same maths in TSL on a `SpriteNodeMaterial` or instanced node material), chosen by the renderer type. Built-in textures generated procedurally at runtime into a small atlas (no image files to host). Sorting not needed for additive; for normal blending, sort per emitter by distance (documented limit).
3. **Presets** `src/shared/particles/presets.js`: fire, smoke, sparks, rain, snow, confetti, magic, dust, fountain, explosion, as plain data using the three-live names where they overlap.
4. **The `particles` component** registered in the scene-component registry: plays on Play, pauses and disposes on Stop, respects `prefers-reduced-motion` (lower rate, no strobing bursts), caps total particles per scene (state the cap), and reports its GPU memory to the inspector when one exists.
5. **Editor panel** in Scene Studio (`src/scene-studio/particles-panel.js`): "Add > Particle system", preset picker, grouped fields (emission, shape, motion, appearance), curve editors for size and color over life (draggable stops, keyboard editable), live preview while editing in the editor viewport (not only in Play), a helper gizmo for the emitter shape, undoable edits. Works at 400 px width.
6. **Agent parity:** Agent tab tool `add_particles` (object or position, preset, overrides) and `set_particles` as undoable commands.
7. **Adopt one existing page effect:** re-implement the `/play` fireworks on the shared system only if it keeps their behavior and cost (measure draw calls and frame time before and after); otherwise leave them and record the measurement. Do not change `public/fluid-particles.js` (homepage hero, separate budget).
8. **Docs:** `docs/particles.md` (params, presets, renderer support, limits) linked from `docs/scene-studio.md`. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/particles*.test.js tests/scene-components.test.js` passes (closed-form maths against the CPU reference, preset validation, cap enforcement).
- [ ] Playwright on `http://localhost:5058/scene` with the project renderer set to WebGL and again to WebGPU (SwiftShader supports the WebGPU renderer's WebGL2 backend; say which backend ran): add the fire preset, the viewport shows non-blank changing pixels across frames; Play and Stop leave `renderer.info.memory` back at its starting counts. Screenshots under `prompts/finish/_context/studio-shots/w8/`.
- [ ] 10,000 particles hold the frame time measured in the report on the dev machine with SwiftShader (state the number; the bar is no per-frame allocation, checked with a heap sample).
- [ ] Docs and changelog updated; roadmap row W8 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| TSL path will not compile on the installed three | Read the installed three's TSL exports (`node_modules/three/src/nodes/`) and match them; the WebGL path still ships, and the WebGPU path must too before done. |
| SwiftShader is slow | Measure relative cost (before and after, same machine) and report numbers honestly; do not tune for SwiftShader. |
| Sorting for normal blending is costly | Sort only emitters with normal blending, at a lower rate (every few frames), documented. |
| Another order already created `src/shared/particles/` | Grow that module and keep its API; merge on rebase. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/058-studio-w8-particle-editor main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5058` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/058-studio-w8-particle-editor`, log the state in the progress file, delete the ref later once the work is on main. |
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
