# Per-object behaviors: triggers and actions attached to scene objects, editable in Scene Studio and writable by the agent

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/040-studio-w5-per-object-behaviors.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/040-studio-w5-per-object-behaviors.md`.

**Priority:** P2 (Next) · **Area:** 3D studio, interactive worlds · **Dev port:** 5040 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W5 ("Behaviors attached to objects", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/040-studio-w5-per-object-behaviors` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/040-studio-w5-per-object-behaviors`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5040 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/040-studio-w5-per-object-behaviors.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W5 " docs/3d-studio-roadmap.md

# What Scene Studio has for per-object logic today
grep -n "events = {" -A 12 src/scene-studio/vendor/js/libs/app.js
ls src/scene-studio/vendor/js/ | grep -i script
grep -n "name: '" src/scene-studio/agent-tab.js

# Scene Forge's declarative behaviors (three-live traits)
grep -n "interactivity\|zone\|sendEvent" api/_lib/scene-forge/three-live-guide.md | head

# Has this order already landed?
ls src/shared/behaviors/ 2>&1
grep -rn "components.behaviors\|add_behavior" src/ | head

# Optional neighbours this order can use when they exist (never required)
ls src/shared/spatial-audio/ src/physics/scene-physics.js src/shared/particles/ 2>&1

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **Scene Studio** (`/scene`, `src/scene-studio/`, vendored three.js r184 editor) already runs free-form per-object scripts: the Script sidebar (`vendor/js/Sidebar.Script.js`, `vendor/js/Script.js`, `commands/AddScriptCommand.js`) and the player `vendor/js/libs/app.js`, which binds each script's `init`, `start`, `stop`, `keydown`, `keyup`, `pointerdown`, `pointerup`, `pointermove`, `update` functions to its object. That is code for people who write code. There is no no-code behavior layer, and the agent cannot attach logic: its tools (`src/scene-studio/agent-tab.js`) are `list_objects`, `add_object`, `build_world`, `move_object`, `rotate_object`, `scale_object`, `set_material_color`, `delete_object`.
- **Scene Forge** writes whole-scene code (`src/scene-forge/main.js`, compiled server-side) and three-live accepts declarative behaviors: `mesh.userData.interactivity = { onSelect: [...], onHoverIn: [...], onStart: [...] }` with actions `toggleTransform`, `interpolate`, `setProperty`, `toggleVisibility`, `cycleMaterialColor`, `playAnimation`, `stopAnimation`, `sendEvent` (a `KHR_interactivity` subset), plus `zone` volumes (`triggerGroup`, `action`: checkpoint, hazard, complete, fail, event) in `api/_lib/scene-forge/three-live-guide.md`. Use these names for the same ideas so a behavior means the same in both tools.
- Published Scene Studio scenes run the copy `public/scene-studio/app/app.js` inside the publish zip (`vendor/js/Sidebar.Project.App.js`), so behaviors must run there too, not only in the editor.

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

1. **Behavior model** `src/shared/behaviors/schema.js`: `userData.components.behaviors = [{ id, on, do: [action, ...] }]`. Triggers: `start`, `click` (pointer select on the object), `hover-in`, `hover-out`, `key` (`{ key }`), `timer` (`{ every_s }` or `{ after_s }`), `zone-enter` / `zone-exit` (the object is a `zone`, the triggering object is the player character or the camera), `event` (`{ name }`). Actions: `toggle-visibility`, `set-property` (whitelisted paths: position, rotation, scale, material color, emissive, opacity, light intensity), `interpolate` (to a transform over `duration_s` with easing), `rotate` (axis, speed, continuous until stopped), `toggle-transform`, `cycle-material-color`, `play-animation` / `stop-animation` (clip by name), `send-event` (name, to all or a named object), `wait` (`duration_s`, sequences the list), `teleport` (to a named object). Validation returns plain sentences.
2. **Runtime** `src/shared/behaviors/runtime.js`, with `src/shared/behaviors/index.js` as the entry other code imports (it re-exports the schema and runtime and registers the `behaviors` and `zone` components). If Step 0 shows a minimal `src/shared/behaviors/index.js` already exists (another order may have built the smallest version it needed), grow that one instead of starting a second: one pointer raycaster shared through `ctx.services`, an event bus, timers driven by `update(dt)` (no `setTimeout`), deterministic order, every action undone on `stop` so the edited scene returns exactly. Actions that need a neighbour register only when it exists: `play-sound` when the `audio` component is registered, `apply-impulse` when `physics` is. Never list an action the runtime cannot run.
3. **Scene Studio Behaviors panel** (`src/scene-studio/behaviors-panel.js`): list behaviors of the selected object, add a trigger, add or reorder actions with typed fields (object pickers for targets, clip pickers from the object's animations), duplicate and delete, all through undoable commands so they sync over collab and autosave. A small badge in the outliner marks objects with behaviors. Keyboard reachable and usable at 400 px width.
4. **Play and publish:** Play in Scene Studio runs behaviors through the runtime (play hook from the contract). The publish zip runs them too: bundle the runtime into the zip the same way `Sidebar.Project.App.js` already adds files (a single ES module file next to `app.js`), and prove it by opening an exported zip.
5. **Agent parity:** Agent tab tools `add_behavior` (object, trigger, actions), `remove_behavior` (object, behavior id), `list_behaviors` (object or all), validated with the schema; the agent's system prompt in `agent-tab.js` explains triggers and actions in a few lines. Test the tool handlers against the schema with real objects (no model call needed).
6. **Scene Forge interop:** an exporter that converts behaviors whose trigger and actions have a three-live equivalent into `userData.interactivity` and `zone` (used when a Scene Studio scene is sent to three-live or exported as GLB with `KHR_interactivity` style extras), and an importer for the reverse when a three-live scene's interactivity is opened in Scene Studio. Anything without an equivalent is reported, never silently dropped.
7. **Docs:** a Behaviors section in `docs/scene-studio.md` (triggers, actions, the panel, the agent tools, the mapping table to three-live names). Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/behaviors*.test.js tests/scene-components.test.js` passes: schema validation, each action applied and undone on stop, timer and wait sequencing driven by `update(dt)`, zone enter and exit, the three-live mapping both ways.
- [ ] Playwright on `http://localhost:5040/scene`: add a cube, give it "on click: rotate y" and a door "on zone-enter: interpolate open", press Play, click the cube (it turns), move the camera into the zone (the door opens), press Stop (both restored). Screenshot under `prompts/finish/_context/studio-shots/w5/`.
- [ ] The same scene exported with Publish, unzipped and served from `/tmp` with a static server, runs the click behavior (Playwright).
- [ ] `grep -n "add_behavior\|remove_behavior\|list_behaviors" src/scene-studio/agent-tab.js` finds the tools.
- [ ] Docs and changelog updated; roadmap row W5 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| The publish zip cannot import modules from the app | Ship the runtime as one self-contained ES module file inside the zip (build it with esbuild into `public/scene-studio/app/`), referenced by the zip's `index.html`. |
| A behavior needs audio or physics and those components are absent | Leave that action out of the list until the component exists. No disabled placeholders. |
| Pointer picking inside the player differs from the editor | Raycast against the player's own scene and camera from `ctx`; never the editor's. |
| Undo across many actions | One undoable command per panel edit; the runtime itself never writes to the edited scene. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/040-studio-w5-per-object-behaviors main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5040` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/040-studio-w5-per-object-behaviors`, log the state in the progress file, delete the ref later once the work is on main. |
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
