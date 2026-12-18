# Studio R6: A keyboard-toggled performance inspector overlay on any scene (scene graph, draw calls, frame time, memory), as a reusable module in the shared render kit

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/013-studio-r6-performance-inspector-overlay.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/013-studio-r6-performance-inspector-overlay.md`.

**Priority:** P1. **Area:** real-time rendering. **Dev port:** 5013. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R6 ("Performance inspector overlay on any scene (scene graph, draw calls, frame time, memory): keyboard shortcut overlay in the shared stage", size S, phase Now). Row D5 ("Live inspector on any embedded scene, toggle with a shortcut, edit and copy changes", built on R6) reuses this module.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-013` (not a branch) and delete it (`git push threews :refs/wip/studio-013`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), run `git diff --staged` before each commit, never `git stash`, reset or revert files you did not change, re-read a file right before editing it, and commit your own finished work promptly. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: the test fails for the reported reason, then passes.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commit messages).
- Stop-and-ask gates (do everything else around them and batch every ask into ONE message at the end): production deploys, publishing packages or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and any commit whose diff references a crypto project other than $THREE.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. When the checkout has no room, work in a worktree or a fresh `git clone --filter=blob:none` under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Own the stack: open-source code in our bundle or on our own servers. A new npm or pip dependency must carry a permissive license (MIT, BSD, Apache-2.0, ISC, MPL-2.0), be pinned, and be justified in the commit message.
- Public copy and docs promise only what the product really does. Every three.ws page honors Global Privacy Control.
- Production runs on the Oracle server `three-ws-amd`, deployed only through `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, and only by the owner. Nothing you push is live until the owner deploys; `curl -s https://three.ws/api/version` names the live commit. Say so in the report.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration gets a fresh UTC timestamp and is listed as an owner step.
- No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` plus every doc the change makes stale; run `npm run build:pages` after a changelog edit and stage what it regenerates).
- UI work meets a senior design review: hover, focus and active states, designed empty, loading and error states, keyboard accessible, usable at 400 px wide, verified in a real browser (headless Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` when there is no GPU).
- Start a dev server only on this order's port: `npx vite --port 5013 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `013` (R6), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** browser-only. No server calls, no generations.

## The module contract (other orders look for exactly this)

This order owns `src/render/inspector/`. Row D5 (live inspector on embeds, with editing and copy) is another order that builds on it and creates the same files if it runs first. So before writing, check whether they exist; if they do, extend them and keep every export below backward compatible. The contract:

- `src/render/inspector/index.js` exports `mountInspector(host, { renderer, scene, camera, backend?, getSelected?, hotkey? }) -> { show(), hide(), toggle(), visible, snapshot(), on(event, fn), addPane(id, { title, render(container, ctx) }), dispose() }`. `on('select', fn)` reports the object picked in the scene-graph tree; `addPane` is how D5 adds its edit and copy pane without touching this file's internals.
- `src/render/inspector/stats.js` (pure, no DOM): `rendererStats(renderer)` (draw calls, triangles, points, lines, programs or pipelines, geometries, textures; WebGL and WebGPU renderers name these differently, normalize them), `sceneSummary(scene)` (object, mesh, light, skinned-mesh, instanced-mesh counts and a tree of `{ id, name, type, visible, children }`), `estimateGpuBytes(scene)` (geometry attribute bytes plus texture bytes by format and mip chain), `createFrameTimer(size)` (ring buffer: mean, p95, max frame time, FPS).
- `src/render/inspector/hotkey.js`: `bindInspectorHotkey(target, toggle, { code: 'KeyI', alt: true, shift: true })` matched on `event.code` (so it works on every keyboard layout and on macOS where Option changes the character), ignored while focus is in an input, textarea or contenteditable. Default shortcut: **Alt+Shift+I**. Also `?inspect=1` opens it at load.
- Documented in `src/render/README.md` under "Inspector".

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R6 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/render/ src/render/inspector/ 2>&1
grep -rn "mountInspector\|render/inspector" src/ --include=*.js | head
grep -n "Stats\|stats\.\|gui-stats" src/viewer.js | head
sed -n '1,40p' src/scene-studio/vendor/js/Viewport.Info.js
grep -n "info\.render\|info\.memory\|drawCalls\|calls" node_modules/three/src/renderers/common/Info.js 2>/dev/null | head -20
grep -n "inspector" src/element.js | head
npx vitest run tests/render-kit.test.js tests/render-standards.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **The shared stage:** `src/viewer.js` (behind every `<agent-3d>` embed and the viewer pages; `Viewer.create` picks WebGL2 or opt-in WebGPU through `src/renderer-factory.js`) and the render kit `src/render/` (`index.js`, `studio-look.js`, `render-loop.js` `createRenderLoop`, `frame-governor.js`, `context-loss.js`, `standards.js`) used by standalone pages. `src/viewer.js` already creates a `Stats` panel (`three/addons/libs/stats.module.js`) inside its dat.gui "Performance" folder; it shows FPS only, and only when the GUI is open.
- **Scene Studio** (`/scene`, `src/scene-studio/main.js`) has the vendored `Viewport.Info.js` (objects, vertices, triangles, frame time) in the corner. No draw calls, no memory, no tree for non-editor pages.
- `src/shared/avatar-inspector.js` is an unrelated avatar tool; do not reuse its name.
- WebGL `renderer.info` has `render.calls`, `render.triangles`, `memory.geometries`, `memory.textures`, `programs`; the WebGPU renderer's `Info` (three r187, `node_modules/three/src/renderers/common/Info.js`) differs: read it and normalize.

## Tasks

1. **Pure stats** in `src/render/inspector/stats.js` per the contract, with `tests/render-inspector-stats.test.js` (fake-free: build real three.js scenes in Node with real geometries and `DataTexture`s and assert counts and byte estimates exactly; a fake renderer object shaped like each backend's `info` is fine at that boundary).
2. **Overlay** in `src/render/inspector/index.js` plus `inspector.css` scoped to a shadow root or a unique prefix (it mounts inside `<agent-3d>`'s shadow root too): a compact HUD (FPS, frame ms mean and p95, draw calls, triangles, GPU memory estimate, JS heap where `performance.memory` exists, backend, pixel ratio from the frame governor) and an expandable panel with the scene-graph tree (search, visibility toggle that is view-only in this order, click to select and outline), plus a sparkline of frame time. Updates at 4 Hz, not every frame; zero cost when hidden (no per-frame work when closed). Draggable, keyboard accessible (Escape closes, focus returns), readable at 400 px.
3. **Hotkey** per the contract, tested in `tests/render-inspector-hotkey.test.js` (layouts, input focus, modifiers).
4. **Wire into the shared stage.** `src/viewer.js`: mount lazily on first toggle (dynamic import, so embeds pay nothing until used), for both backends, and survive the WebGPU device-loss canvas swap (`viewer-canvas-replaced`). In an `<agent-3d>` embed on another origin the shortcut is off unless the embedder sets the boolean attribute `inspector` on the element (if `src/element.js` already observes `inspector`, reuse it); on three.ws's own pages it is on. Scene Studio: one line in `src/scene-studio/main.js` mounting it against the editor's renderer, scene and camera, with `getSelected` tied to the editor selection.
5. **Render kit hook.** `createRenderLoop` in `src/render/render-loop.js` gains an optional `inspector: true` that mounts the same overlay for standalone pages; document it.
6. **Tests and proof.** Playwright `tests/e2e/render-inspector.spec.js` in SwiftShader: open a viewer page, press Alt+Shift+I, read the HUD, load a second model and see draw calls change, close it, and check that an embed without the attribute ignores the shortcut. Screenshot at desktop and 400 px.
7. **Docs:** `src/render/README.md` "Inspector" (contract above), `docs/viewer.md` and `docs/web-component.md` (shortcut and attribute), `docs/scene-studio.md`, `specs/EMBED_SPEC.md` (attribute), changelog entry, tick R6.

## Definition of done

- `npx vitest run tests/render-inspector-stats.test.js tests/render-inspector-hotkey.test.js tests/render-kit.test.js` passes; `npx playwright test tests/e2e/render-inspector.spec.js` passes.
- `src/render/inspector/index.js`, `stats.js` and `hotkey.js` exist on main with the exports named in the contract (`grep -n "^export" src/render/inspector/*.js`).
- A measurement in the report shows the hidden overlay adds no per-frame work (frame time with the module loaded and hidden vs not loaded, same scene).
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-013*'` prints nothing.
- The progress-log entry is appended to `prompts/finish/_context/studio-PROGRESS.md` and pushed.
- This file is moved with `git mv` to `prompts/archive/` in its own closing commit, or carries a dated `**Status (YYYY-MM-DD):**` line naming the owner step that remains.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Work in `/tmp` (a worktree or `git clone --filter=blob:none https://github.com/nirholas/three.ws`), `npm ci --cache /tmp/npm-cache`, push after every piece. |
| Push rejected (non-fast-forward) | `git pull --rebase`, re-run your tests, push again. Never force. |
| Another session edited the same file | Re-read it, re-apply your smallest diff, commit at once. |
| A test you did not touch is red | Show it red at Step 0. Fix it only if it blocks your own verification; otherwise name it under "Found, not fixed". |
| No GPU or no WebGPU in headless Chromium | WebGL: `--use-gl=swiftshader --enable-unsafe-swiftshader`. WebGPU: the software-adapter launcher in `scripts/lib/bench-browser.mjs` (`--adapter swiftshader`). |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server, and list the deploy as an owner step with the exact `deploy/oracle/up.sh` command. |
| A worker is `unconfigured` in production | Build the path behind its env var, prove it by running the worker on this machine (or in a local container), and list hosting it on Oracle as an owner step. |
| The work seems to need a paid service, an account or a rented GPU | Stop-and-ask gate. Build everything around it and put the single ask in the final message. |
| An install fails for disk or network | Use `/tmp/npm-cache` (or `pip --cache-dir /tmp/pip-cache`), retry once, then record the failure and continue with what is installed. |
| A request answers 429 with a wait | Wait the stated time once. Never hammer. |
| The QA session is needed and expired | `npm run audit:web:login`. Never run `audit:web:provision` when `.env` already holds the pair. |
| `src/render/inspector/` already exists from the D5 order | Read it, keep its exports, add what this contract lists that is missing, and say so in the report. |
| GPU memory cannot be read directly in a browser | It cannot; label the number "estimate" and compute it from geometry and texture sizes as specified. |
| The WebGPU `Info` fields differ by three version | Normalize in `rendererStats` with a test per backend shape; never show `undefined`. |

## Report

End the session with this, as short lists (no tables, no em or en dashes):

1. **Step 0:** the trimmed output, and what it showed already existed (and therefore was skipped).
2. **Commits pushed:** hash and subject of each, plus `git log origin/main --oneline -5`.
3. **Tests:** each command run and its pass or fail summary; measurements with numbers.
4. **Live vs main:** the commit production runs (`/api/version`) and the plain statement that nothing from this order is live until the owner deploys.
5. **Owner steps:** batched in one list, each with its exact command (deploys, migrations, hosting a worker, anything gated).
6. **Judgment calls:** one line each.
7. **Found, not fixed:** file and evidence for each.
8. **Progress log:** the entry you appended.
