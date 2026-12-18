# Studio R5: A "Final render" button in Scene Studio and Forge that path-traces the current view and saves a PNG

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/055-studio-r5-path-traced-stills.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/055-studio-r5-path-traced-stills.md`.

**Priority:** P3. **Area:** real-time rendering. **Dev port:** 5055. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R5 ("Progressive path-traced stills (final render button): path-traced still render in Scene Studio and Forge, PNG export", size M, phase Later).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-055` (not a branch) and delete it (`git push threews :refs/wip/studio-055`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5055 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `055` (R5), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** the path tracer runs on the viewer's own GPU in the browser. No server rendering, no generations. Forge testing uses finished public models from `GET https://three.ws/api/forged`; do not start a Forge job.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R5 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -n "^export\|WebGLPathTracer\|opts.renderer\|_suspended" src/viewer/photoreal.js | head -20
grep -n "^export\|^import" src/viewer/photoreal-ui.js | head
grep -n "renderPhotoreal" src/viewer.js docs/viewer.md | head
ls src/render/path-trace-still.js 2>&1
grep -n "Pathtracer\|pathtracer" src/scene-studio/vendor/js/*.js | head
grep -n "Final render\|photoreal\|path.trac" src/forge.js src/forge-studio/*.js src/scene-studio/*.js | head
grep -n '"three-gpu-pathtracer"' package.json
npx vitest run tests/viewer-photoreal.test.js tests/three-gpu-pathtracer-exports.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **The tracer exists inside the main viewer:** `src/viewer/photoreal.js` `renderPhotoreal(viewer, { samples, bounces, onProgress, signal, environment, renderer })` (`PHOTOREAL_DEFAULTS = { samples: 128, bounces: 5 }`, `resolvePhotorealOptions`), on `three-gpu-pathtracer` `0.0.28` (`WebGLPathTracer`, WebGL2 only; on a WebGPU viewer it runs on a dedicated offscreen WebGL2 renderer), suspending the live loop and restoring the scene after. `src/viewer/photoreal-ui.js` is its in-viewer progress panel (progress, Cancel or Escape, save PNG). Called as `viewer.renderPhotoreal(opts)` from `src/viewer.js`. Tests: `tests/viewer-photoreal.test.js`, `tests/three-gpu-pathtracer-exports.test.js`. Docs: `docs/viewer.md`, `docs/webgpu-renderer.md` ("Photoreal stills").
- **Scene Studio** (`/scene`) vendors the three.js editor's `Viewport.Pathtracer.js` (a realistic shading mode for the viewport), but there is no final-render action with a resolution, sample count and PNG export. Vendor files are never edited; sibling modules mount from `src/scene-studio/main.js`; the Render menu is `vendor/js/Menubar.Render.js` (extend from outside).
- **Forge** (`/forge`, `src/forge.js`, hot file) shows results in `<model-viewer>` (`ensureModelViewerOrFallback` from `src/shared/model-viewer-loader.js`, camera helpers in `src/forge-viewer/viewer-controls.js`), which cannot path-trace. `src/forge-studio/` holds copies of several Forge modules; check both.

## Tasks

1. **Extract a reusable still renderer.** `src/render/path-trace-still.js`: `renderPathTracedStill({ scene, camera, width, height, samples, bounces, environment, background, onProgress, signal }) -> Promise<Blob>` that owns an offscreen WebGL2 renderer sized to the requested output (independent of any on-screen canvas), tiles if the size exceeds the GPU's limits, and disposes everything after. `src/viewer/photoreal.js` keeps its export and behavior and delegates the tracing part to it; `tests/viewer-photoreal.test.js` stays green unchanged.
2. **Scene Studio.** Sibling module `src/scene-studio/final-render.js`: a "Final render" entry (Render menu, added from outside the vendor files, plus a toolbar button) opening a dialog with resolution presets (1080p, 4K, square, current viewport), samples (64 to 2048), bounces, transparent background toggle, and the current scene environment; a progress view with the image converging, time remaining from the measured sample rate, Cancel; Save PNG named from the project title. The editor stays usable after; the live viewport resumes.
3. **Forge.** On a finished result, a "Final render" action in the result panel that loads the same GLB into an offscreen scene with the site's studio environment (`src/shared/cinematic-render.js` `HDRI_PRESETS`), takes the camera from `<model-viewer>` (`getCameraOrbit`, `getCameraTarget`, `getFieldOfView`), renders through `renderPathTracedStill`, and offers the PNG. Smallest diff in `src/forge.js`: the logic lives in `src/forge-final-render.js`; mirror it in `src/forge-studio/` only if that copy has the same result panel.
4. **Capability and honesty.** No WebGL2 or a software renderer (`isSoftwareRenderer` in `src/shared/cinematic-render.js`): explain that a final render needs a GPU and offer the regular screenshot instead. Never show a fake progress bar.
5. **Tests.** `tests/render-path-trace-still.test.js` (option resolution, tiling math, dispose, abort), Playwright `tests/e2e/final-render.spec.js` in SwiftShader at low samples (16) and small size on both surfaces: the PNG downloads, has the requested dimensions and is not blank (pixel variance above a floor).
6. **Docs:** `docs/scene-studio.md`, `docs/forge.md`, `docs/viewer.md` (shared module), changelog entry, tick R5.

## Definition of done

- `npx vitest run tests/render-path-trace-still.test.js tests/viewer-photoreal.test.js tests/three-gpu-pathtracer-exports.test.js` passes; `npx playwright test tests/e2e/final-render.spec.js` passes.
- Two example PNGs (one per surface) are in the scratchpad and listed in the report with size, samples and render time.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-055*'` prints nothing.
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
| SwiftShader path tracing is very slow | Use 16 samples at 256 px in e2e; measure real-size timings only if a GPU is present and say which. |
| `<model-viewer>` does not expose what the camera needs | Compute the camera from the orbit, target and field of view it does expose; a test pins the conversion. |
| The Scene Studio project renderer is WebGPU | The still renderer owns its own WebGL2 renderer, so it works either way; test both settings. |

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
