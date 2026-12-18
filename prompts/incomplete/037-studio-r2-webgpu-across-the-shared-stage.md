# Studio R2: Move the shared stage to the WebGPU renderer with automatic WebGL fallback, across every viewer

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/037-studio-r2-webgpu-across-the-shared-stage.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/037-studio-r2-webgpu-across-the-shared-stage.md`.

**Priority:** P2. **Area:** real-time rendering. **Dev port:** 5037. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R2 ("WebGPU renderer with WebGL fallback across all viewers. Today: used in Restyle. To do: move the shared stage to the WebGPU renderer with automatic fallback", size L, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-037` (not a branch) and delete it (`git push threews :refs/wip/studio-037`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5037 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `037` (R2), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.
- **This row is sized L.** If it cannot finish in one session, ship the usable, tested first slice named in Tasks, push it to main, log exactly what is left in the progress log, and leave this file in `prompts/incomplete/` with a dated `**Status (YYYY-MM-DD):**` line. Step 0 detects what already exists, so a later run of this same file continues where this one stopped instead of redoing it.

**First slice (ships first, pushed on its own):** an `auto` renderer preference in `src/renderer-factory.js` and `<agent-3d renderer="auto">`, with a written, measured rollout gate (task 2) and the bench that checks it; the main viewer runs `auto` on pages that opt in. **Then, in order:** make `auto` the default for `src/viewer.js` and `<agent-3d>` once the gate passes; port the render kit (`src/render/`) and `src/shared/cinematic-render.js` so standalone pages get `auto`; migrate standalone pages one by one in the order of their traffic.

**Live budget:** browser-only, no server work, no generations. Benches run against your dev server.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R2 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -n "^export\|BACKEND_\|prefer\|auto" src/renderer-factory.js | head -30
grep -n "rendererPreference\|pagePreference\|prepareRenderer\|BACKEND_WEBGPU" src/viewer.js src/element.js | head -20
grep -rln "new WebGLRenderer\|createRenderer(" src/ --include=*.js | wc -l
grep -rln "new WebGLRenderer\|createRenderer(" src/ --include=*.js | head -40
grep -rln "renderer-factory" src/ --include=*.js
sed -n '/## Measuring/,/## /p' docs/webgpu-renderer.md | head -40
npx vitest run tests/renderer-factory.test.js tests/webgpu-material-compat.test.js tests/cinematic-tsl.test.js tests/webgl-support.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **WebGPU is opt-in today** (`docs/webgpu-renderer.md` is the authority; read it whole). `src/renderer-factory.js`: `BACKEND_WEBGPU`, `BACKEND_WEBGL`, `resolveRendererPreference({ search, attr })`, `pagePreference(el)`, `isWebGPUAvailable()`, `createAutoRenderer(options, { prefer, fallback }) -> { renderer, backend, reason }` (falls back to the guarded WebGL2 path from `src/webgl-support.js`, stamps `data-renderer`, requests the adapter's `maxTextureArrayLayers` for big morph-target avatars). Only the exact value `webgpu` (`?renderer=webgpu` or the `renderer` attribute) opts in.
- **Wired today:** `src/viewer.js` (`Viewer.create`, `Viewer.prepareRenderer`: lazy `three/webgpu`, `three/tsl`, `CinematicPipelineTSL` from `src/viewer/cinematic-tsl.js`, `convertForNodeRenderer` from `src/render/webgpu-material-compat.js`, skin detail TSL; device loss swaps in a WebGL2 canvas and fires `viewer-canvas-replaced`), `<agent-3d>` through `Viewer.create`, `/app`, Restyle (`src/restyle-effects.js`), and Scene Studio's vendored Project renderer toggle.
- **Stays WebGL by design:** in-page WebXR AR (needs the WebGL XR binding), Spark splats (`src/splat-stage.js`), path-traced stills (`src/viewer/photoreal.js`, already run on an offscreen WebGL2 renderer when the viewer is on WebGPU).
- **Standalone pages** build their own renderer with the render kit (`src/render/index.js`: `applyStudioLook`, `createRenderLoop`, `handleContextLoss`; README says "WebGL only: three/webgpu renderers have their own PMREM path") or `src/shared/cinematic-render.js` (WebGL `PMREMGenerator`, `VSMShadowMap`). Step 0 counts them.
- **Benches:** `scripts/renderer-bench.mjs` (Restyle) and `scripts/viewer-renderer-bench.mjs` (viewer), launcher `scripts/lib/bench-browser.mjs` with `--adapter swiftshader|hardware`; they report backend, console errors, per-frame time, pixel difference and silhouette overlap. Results tables are in `docs/webgpu-renderer.md`.

## Tasks

1. **`auto` preference.** `resolveRendererPreference` and `pagePreference` accept `auto`: WebGPU when an adapter exists and nothing on the page needs WebGL (an `ar` attribute requesting in-page WebXR, a splat source, or an explicit `renderer="webgl"` pin), else WebGL2. `createAutoRenderer` reports `reason` for each decision. Unit tests for every branch in `tests/renderer-factory.test.js`.
2. **Rollout gate, written and measured.** In `docs/webgpu-renderer.md`, define the gate: on the viewer bench across a fixed set of at least ten public models (rigged, morph-heavy, transparent, KHR material extensions, huge), WebGPU has zero console errors, mean pixel difference and silhouette overlap within the thresholds you set from the current data, and frame time no worse than WebGL by more than 10% on the hardware adapter (or SwiftShader when no GPU, stated). Extend `scripts/viewer-renderer-bench.mjs` to run the set with `auto` and print pass or fail per line of the gate.
3. **Default flip (only when the gate passes).** Make `auto` the default for `src/viewer.js` and `<agent-3d>`; `renderer="webgl"` stays a pin. If the gate fails, do not flip: fix what failed in your scope (material conversion, a pipeline effect mismatch) test-first, re-run, and record what still fails in the progress log.
4. **Render kit on WebGPU.** `src/render/studio-look.js` gains the `three/webgpu` PMREM path; `createRenderLoop` handles device loss (no context restore on WebGPU: rebuild on a fresh WebGL2 canvas, as the viewer does) through `src/render/context-loss.js`; `src/shared/cinematic-render.js` `applyCinematicDefaults` and `loadEnvironment` work with either renderer. Tests in `tests/render-kit.test.js`.
5. **Migrate standalone pages.** From the Step 0 list, move each page that builds its own renderer onto `createAutoRenderer` with `auto`, one page per commit, each verified in a browser on both backends (software adapter) with a screenshot pair and no console errors. Pages with hand-written GLSL `ShaderMaterial`s either get a TSL twin or pin `webgl` with a one-line reason in code.
6. **Docs:** rewrite "Opting in" in `docs/webgpu-renderer.md` as "Choosing the backend" (auto, pins, what stays WebGL and why), add the gate and the new bench results, update `specs/EMBED_SPEC.md` for `renderer="auto"`, changelog entry, roadmap R2 updated (ticked only when the default flip and the kit port are on main).

## Definition of done

- First slice: `npx vitest run tests/renderer-factory.test.js tests/render-kit.test.js tests/webgpu-material-compat.test.js tests/cinematic-tsl.test.js` passes, and `node scripts/viewer-renderer-bench.mjs --base http://localhost:5037 --adapter swiftshader` prints the gate result for every model (output in the report).
- Full row: the default flip is on main with the gate passing on the hardware adapter (or the report states that no GPU host was available and the flip waits for that measurement), and every migrated page has its screenshot pair listed.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-037*'` prints nothing.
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
| No hardware GPU on this machine | Run the gate on SwiftShader, flip nothing that depends on the frame-time line, and log "hardware measurement needed" in the progress log. |
| A page's custom shader has no TSL twin yet | Pin that page to `webgl` with a code comment giving the reason; it is still "migrated" to the factory. |
| three's WebGPU `Info` or PMREM API differs from the docs | Read `node_modules/three/src/renderers/common/` for r187 and code against what is installed. |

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
