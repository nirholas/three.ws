# `<three-scene>`: whole 3D scenes written as HTML markup, entities with component attributes, VR-ready, on the shared stage

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/047-studio-d2-three-scene-markup.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/047-studio-d2-three-scene-markup.md`.

**Priority:** P2 (Next) · **Area:** developer building blocks, embeds · **Dev port:** 5047 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row D2 ("Whole scenes in HTML markup", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/047-studio-d2-three-scene-markup` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/047-studio-d2-three-scene-markup`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5047 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/047-studio-d2-three-scene-markup.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "D2 " docs/3d-studio-roadmap.md

# Has <three-scene> landed?
ls src/three-scene/ 2>&1
grep -rn "three-scene" src/ vite.config.js scripts/publish-lib.mjs docs/ 2>/dev/null | head

# The single-element embed and its build and release path
grep -n "customElements.define" src/element.js
grep -n "TARGET\|dist-lib\|agent-3d.js" vite.config.js | head -20
sed -n 1,40p scripts/publish-lib.mjs
curl -s https://three.ws/agent-3d/versions.json | head -c 400; echo

# The shared stage pieces to build on
grep -n "^export" src/render/index.js src/render/studio-look.js src/render/render-loop.js src/shared/cinematic-render.js src/viewer/environment.js src/viewer/framing.js src/viewer/internal.js

# Components this element maps attributes onto (each may or may not exist yet)
ls src/physics/scene-physics.js src/shared/spatial-audio/ src/shared/behaviors/ src/shared/xr/ src/shared/particles/ 2>&1

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **One-tag embeds exist, whole scenes do not.** `<agent-3d>` (`src/element.js`, 4,636 lines, `customElements.define('agent-3d', ...)` near the end; reference `docs/web-component.md`) renders one agent or model. It ships as a CDN library: `TARGET=lib vite build` (`npm run build:lib`) writes `dist-lib/agent-3d.js`, and `npm run publish:lib` (`scripts/publish-lib.mjs`) releases it under `https://three.ws/agent-3d/<version>/agent-3d.js` with an SRI hash recorded in `https://three.ws/agent-3d/versions.json` (snippets read it through `agentElementRelease()` in `api/_lib/asset-snippets.js`). Publishing a release is owner-gated.
- **`<three-live>`** (Google, vendored for Scene Forge, see `src/scene-forge/live.js`) is script-based: the scene is a `<script type="text/three">` body. `<three-scene>` is the markup counterpart: entities and attributes instead of code.
- **The shared stage:** `src/viewer.js` (`Viewer`, behind `<agent-3d>`) for the full pipeline, and the standalone kit `src/render/` (`applyStudioLook(renderer, scene, opts)` and `createRenderLoop({ renderer, frame })`, read `src/render/README.md`), plus `src/shared/cinematic-render.js` (`applyCinematicDefaults`, `loadEnvironment`, ground contact shadow), `src/viewer/environment.js` (environment presets), `src/viewer/framing.js` (fit to bounds), loaders with Draco, KTX2 and Meshopt wired the way `src/viewer/internal.js` (`getMeshoptDecoder`) and `src/scene-studio/loader.js` do. Values come from `src/render/standards.js` (`docs/3d-standards.md`; `npm run audit:3d` counts literals and the count may only go down).
- **Roadmap requirement:** component attributes for model, light, physics, sound and behavior, built on the shared stage, VR-ready.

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

1. **Elements** in `src/three-scene/`: `<three-scene>` (owns renderer, camera, loop, environment, resize, context loss, `prefers-reduced-motion`; attributes `environment`, `background`, `exposure`, `shadows`, `camera` = `orbit` | `fly` | `fixed`, `camera-position`, `camera-target`, `fit` to frame all content, `vr`, `inspector` reserved for D5) and `<three-entity>` (nestable; `position`, `rotation` in degrees, `scale` as "x y z" strings). Built-in entity attributes: `model` (GLB/glTF URL), `primitive` (`box`, `sphere`, `plane`, `cylinder` with size fields), `material` (`color`, `metalness`, `roughness`, `emissive`, `opacity`), `light` (`type`: directional, point, spot, ambient, hemisphere; `color`, `intensity`, `cast-shadow`), `animation` (clip name, loop). A `MutationObserver` applies added, removed and changed elements live.
2. **Attribute syntax and parser** `src/three-scene/parse.js`: `"key: value; key: value"` strings, numbers, booleans, vectors as space-separated numbers, colors as hex or CSS names, kebab-case keys mapped to the component's camelCase fields. Errors become one console warning per attribute naming the field and the fix, never a throw that kills the scene. Unit-tested.
3. **Component bridge:** any attribute whose name matches a registered scene component is parsed with that component's `schema` and written to `object.userData.components.<name>`, and the scene runs a `createSceneRuntime` from the registry. Aliases: `physics` -> `physics`, `sound` -> `audio`, `behavior` -> `behaviors`, `particles` -> `particles`. For each of physics, sound and behavior that Step 0 shows missing, build the smallest version this element needs at the path the other studio orders use, and register it: `src/physics/scene-physics.js` (dynamic, static and kinematic box, sphere and convex-hull bodies on `src/physics/physics-world.js`, which exists), `src/shared/spatial-audio/index.js` (positional audio from a URL with `volume`, `loop`, `refDistance`, `maxDistance`, starting on the first gesture), `src/shared/behaviors/index.js` (triggers `start` and `click`; actions `rotate`, `toggle-visibility`, `play-animation`). Field names follow the three-live trait vocabulary in `api/_lib/scene-forge/three-live-guide.md`. When the full versions exist, use them and add nothing.
4. **VR-ready:** the `vr` attribute shows "Enter VR" when `navigator.xr.isSessionSupported('immersive-vr')` is true. Use `src/shared/xr/vr.js` when it exists on main; if not, create the minimal shared module there (`createVRMode({ renderer, scene, camera, container })`: button, `local-floor` session, controllers with a ray, exit) and use it.
5. **Build and release path:** a second library entry so `TARGET=lib vite build` also writes `dist-lib/three-scene.js` (its own file, so `<agent-3d>` users do not download it), included in `scripts/publish-lib.mjs` with its own SRI hash in `versions.json`. Run the lib build and the publish script's dry run if it has one; the real release is an owner step.
6. **Demo and docs:** `docs/three-scene.md` (every attribute, the syntax, component bridge, VR, events `scene:ready`, `entity:loaded`, `scene:error`, a full copy-paste example), and a live example page at `/three-scene` (a new `pages/three-scene.html` wired the way other pages are added in `vite.config.js` and `vercel.json`, with meta tags, nav and the theme boot copied from a neighbouring docs-style page). Link it from `docs/web-component.md` and `docs/embedding.md`. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/three-scene*.test.js tests/scene-components.test.js` passes (parser, schema mapping, mutation handling with jsdom).
- [ ] Playwright on `http://localhost:5047/three-scene`: the example renders non-blank pixels; a `physics="body: dynamic"` box falls onto a static floor; setting an entity's `position` attribute from the test moves it on the next frame; removing an entity disposes its geometry (renderer `info.memory.geometries` drops). Screenshot under `prompts/finish/_context/studio-shots/d2/`.
- [ ] `TARGET=lib npx vite build` emits `dist-lib/three-scene.js`, and `dist-lib/agent-3d.js` does not grow by more than 1 KB because of this order (compare sizes before and after in the report).
- [ ] `docs/three-scene.md` exists and the example in it is the one the test loads.
- [ ] Changelog updated; roadmap row D2 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| The lib build is heavy for this disk | Build in the `/tmp` checkout; if it still fails, build only the new entry with a temporary config in `/tmp` and say so. |
| Custom elements in jsdom | jsdom supports `customElements`; stub only WebGL at the boundary in unit tests and prove rendering in Playwright. |
| A component's full version lands while you work | Rebase, delete your minimal copy, and register through the full one. |
| Attribute names clash with HTML globals (`hidden`, `title`) | Prefix the entity attribute (`entity-title`) and document it. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/047-studio-d2-three-scene-markup main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5047` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/047-studio-d2-three-scene-markup`, log the state in the progress file, delete the ref later once the work is on main. |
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
