# Studio R3: Post-processing presets (bloom, ambient occlusion, depth of field, color grading, antialiasing) in the shared render module, with toggles in Scene Studio and the embed

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/012-studio-r3-post-processing-presets.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/012-studio-r3-post-processing-presets.md`.

**Priority:** P1. **Area:** real-time rendering. **Dev port:** 5012. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R3 ("Post-processing presets: presets in the shared render module, toggles in Scene Studio and the embed", size M, phase Now).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-012` (not a branch) and delete it (`git push threews :refs/wip/studio-012`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5012 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `012` (R3), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** browser-only. No server calls, no generations.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R3 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -n "^export\|Off\|Studio\|Cinematic\|Portrait\|Vivid\|Neon\|Noir" src/viewer/cinematic-presets.js | head -30
grep -n "^export\|class \|SMAA\|FXAA\|N8AO\|Bloom\|DepthOfField" src/viewer/cinematic.js src/viewer/cinematic-tsl.js | head -30
grep -n "cinematic\|look\|preset" src/element.js | head -20
grep -n "observedAttributes" -A 40 src/element.js | grep -o "'[a-z-]*'" | tr '\n' ' '; echo
ls src/render/; grep -n "post\|preset\|composer" src/render/*.js src/shared/cinematic-render.js | head
grep -rn "EffectComposer\|postprocessing" src/scene-studio/*.js src/scene-studio/collab/*.js | head
npx vitest run tests/cinematic-composer.test.js tests/cinematic-tsl.test.js tests/realism-cinematic.test.js tests/render-kit.test.js 2>&1 | tail -5
```

## What is known (re-verify)

- **The chain already exists inside the main viewer.** `src/viewer/cinematic.js` `CinematicPipeline` (postprocessing `EffectComposer`: RenderPass, N8AO loaded on demand, skin SSS, depth of field, bloom, and one merged grade pass with hue and saturation, brightness and contrast, vignette, chromatic aberration, film grain; passes toggled by `.enabled`, so switching looks is allocation-free). `src/viewer/cinematic-tsl.js` `CinematicPipelineTSL` is the WebGPU twin. Both read `src/viewer/cinematic-presets.js`: `CINEMATIC_DEFAULTS`, `CINEMATIC_PRESETS` (`Off`, `Studio`, `Cinematic`, `Portrait`, `Vivid`, `Neon`, `Noir`), `CINEMATIC_PRESET_NAMES`, `DEFAULT_CINEMATIC_PRESET = 'Studio'`. `src/viewer.js` builds it in `_buildCinematic` and exposes it only through the dat.gui "Cinematic FX" folder. Tests: `tests/cinematic-composer.test.js`, `tests/cinematic-tsl.test.js`, `tests/realism-cinematic.test.js`. Docs: `docs/webgpu-renderer.md`, `docs/viewer.md`.
- **So the gap is reach, not the effects:** standalone pages built on the render kit (`src/render/index.js`: `applyStudioLook`, `createRenderLoop`, `handleContextLoss`, `createFrameGovernor`, `standards.js`; README `src/render/README.md`) and on `src/shared/cinematic-render.js` (`applyCinematicDefaults`, `loadEnvironment`, `QUALITY_TIERS`, `detectQualityTier`) have no post chain at all; `<agent-3d>` (`src/element.js`) has no attribute to pick a look (confirm at Step 0); Scene Studio (`/scene`, vendored three.js r184 editor in `src/scene-studio/vendor/`, never edited; sibling modules mounted from `src/scene-studio/main.js` with `sidebar.addTab`) renders through the vendored `Viewport.js` with no post at all.
- Antialiasing: the viewer relies on MSAA (`multisampling` on the composer, 4 or 1 on low power). There is no SMAA or FXAA option for low-power devices or WebGPU fallbacks; confirm.

## Tasks

1. **Shared presets module.** Create `src/render/post-presets.js` that re-exports the preset data from `src/viewer/cinematic-presets.js` (one source of truth, do not copy values) and adds `createPostPipeline({ renderer, scene, camera, width, height, preset, backend, lowPower }) -> { render(dt), setPreset(name), set(key, value), setSize(w, h), dispose(), preset }` that picks `CinematicPipeline` or `CinematicPipelineTSL` from the backend, lazy-imports both so a page that never enables post pays nothing, and adds an antialiasing setting (`aa: 'msaa' | 'smaa' | 'off'`, SMAA from the `postprocessing` package already in `package.json`, default MSAA where supported). Export it from `src/render/index.js` and document it in `src/render/README.md`.
2. **Quality tiers decide the heavy passes.** Map `detectQualityTier()` from `src/shared/cinematic-render.js` onto the presets: `mobile` never runs AO or depth of field and uses SMAA; `medium` runs AO at half resolution. Pin this with tests.
3. **Embed attribute.** `<agent-3d look="Cinematic">` (case-insensitive preset name, `off` turns post off) read in `src/element.js` and forwarded to the viewer's existing preset setter; an unknown value logs one warning and keeps the default. Add a public method `setLook(name)` on the element and document both in `specs/EMBED_SPEC.md` and `docs/viewer.md`. Smallest diff in the hot files.
4. **Scene Studio toggle.** A sibling module `src/scene-studio/post-panel.js` (never edit `vendor/**`): a "Look" control (preset select plus per-effect toggles for bloom, AO, depth of field with focus picked by clicking an object, grade, AA) that drives a `createPostPipeline` bound to the editor's renderer, scene and viewport camera. Find the extension point the vendored viewport gives you (its `signals`, for example `sceneRendered`, or the renderer it creates via `Sidebar.Project.Renderer.js`); if rendering through the composer needs a change inside `vendor/**`, make the smallest one and document it in `src/scene-studio/vendor/README.md` as that file requires. The chosen look saves with the project (autosave) and is included in Share and in the Render menu's video output.
5. **Tests.** `tests/render-post-presets.test.js` (preset resolution, tier mapping, AA selection, lazy import, dispose frees passes); an element attribute test next to the existing element tests; Playwright `tests/e2e/post-presets.spec.js` in SwiftShader that renders one model with `look="Off"` and `look="Cinematic"` and asserts the frames differ measurably and no console errors appear, plus Scene Studio switching looks.
6. **Docs:** `src/render/README.md`, `docs/viewer.md`, `docs/scene-studio.md` (Look panel), changelog entry, tick R3.

## Definition of done

- `npx vitest run tests/render-post-presets.test.js tests/cinematic-composer.test.js tests/cinematic-tsl.test.js tests/render-kit.test.js` passes; `npx playwright test tests/e2e/post-presets.spec.js` passes.
- Screenshots of one model under every preset on the embed and in Scene Studio are in the scratchpad and listed in the report, with the frame time per preset measured in SwiftShader.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-012*'` prints nothing.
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
| The vendored editor's renderer is rebuilt when the user switches WebGL and WebGPU in Project settings | Listen for the rebuild, dispose the old pipeline and build one for the new backend; test both. |
| SMAA needs its lookup textures | They ship inside `postprocessing`; load them from the bundle, never a CDN. |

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
