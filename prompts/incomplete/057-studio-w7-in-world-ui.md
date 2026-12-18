# In-world UI: 3D buttons, panels, labels and a HUD for scenes, usable by mouse, touch, keyboard, screen readers and VR controllers

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/057-studio-w7-in-world-ui.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/057-studio-w7-in-world-ui.md`.

**Priority:** P3 (Later) · **Area:** 3D studio, interactive worlds, VR · **Dev port:** 5057 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W7 ("In-world UI (3D buttons, panels and HUD that also work in VR)", Gap, M, Later)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/057-studio-w7-in-world-ui` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/057-studio-w7-in-world-ui`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5057 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/057-studio-w7-in-world-ui.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W7 " docs/3d-studio-roadmap.md

# Has this order landed?
ls src/shared/world-ui/ 2>&1
grep -rn "world-ui\|components.ui" src/ --include=*.js | head

# What in-world or XR UI exists today
grep -n "HTMLMesh\|InteractiveGroup" src/scene-studio/vendor/js/Viewport.XR.js
sed -n 1,30p src/game/hud/world-hud.js
grep -n "text:\|holdToAsk" api/_lib/scene-forge/three-live-guide.md | head -3
grep -n "three-mesh-ui\|@pmndrs/uikit\|troika" package.json

# Neighbours used when present (never required)
ls src/shared/xr/ src/shared/xr/hands.js src/shared/behaviors/ 2>&1

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **No in-world UI kit exists** (checked 2026-12-18). Worlds use DOM overlays (`src/game/hud/world-hud.js`, `src/game/hud/minimap.js`), which vanish inside a headset. Scene Studio's vendored editor-in-XR uses three's `HTMLMesh` and `InteractiveGroup` (`src/scene-studio/vendor/js/Viewport.XR.js`) to show its sidebar in VR: the addons are in the installed three and work, but `HTMLMesh` rasterizes a whole DOM subtree and is slow to update. Scene Forge has a `text` trait for 3D labels (`api/_lib/scene-forge/three-live-guide.md`).
- **Library choice:** `three-mesh-ui` (MIT, 6.5.4) exists; `@pmndrs/uikit` ships under its own license file (check before use). Owning a small kit on three's primitives (canvas-rendered panels as `CanvasTexture`, SDF-free) is preferred unless measurement shows text quality or performance is not good enough; record the decision and its measurement in the commit message.
- **VR input:** a shared VR module may exist at `src/shared/xr/vr.js` (controllers, ray, `select` events) and hand input at `src/shared/xr/hands.js`. Use them when present; otherwise read controllers directly from `renderer.xr.getController(i)` for ray input and skip hand poke.
- **Accessibility:** a 3D canvas is invisible to assistive tech. Every world UI control must have a real DOM twin (visually hidden, focusable, labelled) that triggers the same action and reflects its state.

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

1. **Kit** `src/shared/world-ui/`: `createPanel({ width, height, title, children, style })`, `createButton({ label, icon, onPress })`, `createLabel({ text, size, billboard })`, `createToggle`, `createSlider({ min, max, step, value, onChange })`, `createHud({ camera, anchor: 'top-left' | 'top-right' | 'bottom-center', children })` (camera-attached at a comfortable depth, follows lazily in VR, pinned to screen corners on flat screens). Crisp text at any scale: render into canvases at the right pixel density and re-render only on change. Hover, press and focus states; sizes in metres with a minimum hit target of 2 cm in VR and 44 CSS px on screens.
2. **Input** `src/shared/world-ui/input.js`: one router for mouse, touch, pen (raycast from the camera), VR controller rays and trigger, and hand poke when `src/shared/xr/hands.js` exists. Pointer capture for sliders. Keyboard: Tab moves through the DOM twins in scene order, Enter or Space presses, arrows move sliders, and the focused control shows a 3D focus ring.
3. **Accessibility twins** `src/shared/world-ui/a11y.js`: a visually hidden DOM list mirroring every live control (role, name, state, value), kept in sync, removed on dispose.
4. **The `ui` component** registered in the scene-component registry: a panel, button or label described as JSON on an object (`{ type: 'button', label, event }`), so Scene Studio scenes, published zips and `<three-scene>` render it. Pressing a button emits a scene event; when the behaviors runtime (`src/shared/behaviors/`) exists, that event triggers `on: event` behaviors, otherwise the event is dispatched on the scene for code to handle.
5. **Scene Studio:** "Add > UI panel", "Add > UI button", "Add > UI label" (wrapper module), a UI panel in the sidebar (text, size, colors, event name), live preview in the editor, undoable edits, and a working Play mode.
6. **A real consumer:** replace one existing DOM-only overlay that has to work in VR with the kit (for example the Scene Studio Player's stop control while in VR, or a world HUD readout when a VR session is active), so the kit ships in a product path and not only in a demo. Pick the one with the clearest user benefit and say which in the report.
7. **Tests and docs:** unit tests (layout maths, hit testing, slider value from a ray hit, twin sync); Playwright on `http://localhost:5057/scene` (add a button wired to a behavior or event, Play, click it, assert the effect; Tab to it and press Enter, same effect); an IWER-emulated controller press when a VR module is present. `docs/world-ui.md` with the API and Scene Studio usage, linked from `docs/scene-studio.md`. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/world-ui*.test.js tests/scene-components.test.js` passes.
- [ ] Playwright: mouse click and keyboard (Tab, Enter) both press the same 3D button and produce the same effect; an axe check on the page reports the DOM twins with names. Screenshots under `prompts/finish/_context/studio-shots/w7/`.
- [ ] If a VR module exists on main, an IWER controller trigger on the button produces the effect; if not, the report says the VR path was tested with direct controller events instead.
- [ ] The product consumer from task 6 works on the dev server (screenshot).
- [ ] Docs and changelog updated; roadmap row W7 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| Canvas text looks blurry in VR | Raise the texture density for panels within 1.5 m, use mipmaps with anisotropy, and measure; switch to a library only with numbers that justify it. |
| WebGPU renderer in Scene Studio | `CanvasTexture` and basic materials work on both renderers; test both project renderer settings. |
| No VR or hands module on main | Read controllers from `renderer.xr` directly; hand poke is skipped. Both modules are optional by design. |
| Behaviors runtime missing | Buttons dispatch scene events; that is complete without behaviors. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/057-studio-w7-in-world-ui main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5057` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/057-studio-w7-in-world-ui`, log the state in the progress file, delete the ref later once the work is on main. |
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
