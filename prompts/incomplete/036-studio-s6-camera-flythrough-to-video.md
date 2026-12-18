# Studio S6: Keyframe a camera path between hotspots, play it back smoothly, and export a frame-exact MP4

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/036-studio-s6-camera-flythrough-to-video.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/036-studio-s6-camera-flythrough-to-video.md`.

**Priority:** P2. **Area:** Gaussian splats and captured scenes. **Dev port:** 5036. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row S6 ("Camera flythrough: keyframe a camera path, export a video. Today: saved hotspots. To do: path editor between hotspots, smooth playback, MP4 export", size M, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-036` (not a branch) and delete it (`git push threews :refs/wip/studio-036`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5036 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `036` (S6), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** browser-only. No server, no generations.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "S6 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -n "^export\|sampleCamera\|smoothstep\|MediaRecorder\|webm\|EXPORT_FPS\|MAX_HOTSPOTS" src/splat-hotspots.js | head -20
grep -n "^export\|sampleTrack\|EASINGS" src/shared/model-stage.js | head
grep -n "mediabunny\|VideoEncoder\|Mp4OutputFormat\|CanvasSource" src/model-use/media.js | head
ls src/shared/camera-path.js 2>&1
grep -n '"mediabunny"' package.json
npx vitest run tests/splat-hotspots.test.js 2>&1 | tail -3; npx playwright test tests/e2e/splat-hotspots.spec.js --list 2>&1 | tail -3
```

## What is known (re-verify)

- **Hotspots and a timeline already exist on `/splat`:** `src/splat-hotspots.js` (`MAX_HOTSPOTS = 25`, `EXPORT_FPS = 30`, `sampleCamera(kfs, t)` easing each segment with `smoothstep` and lerping position and orbit target linearly, `initHotspotTimeline()`), riding the single render hook `scene.setOnFrame` of `src/splat-stage.js`. Export records the live canvas in real time with `MediaRecorder` to **WebM** (`splat-camera-path.webm`): a slow machine drops frames, and there is no MP4. Tests: `tests/splat-hotspots.test.js`, `tests/e2e/splat-hotspots.spec.js`. Docs: `docs/splat.md`.
- **The site already writes MP4 frame-exactly elsewhere:** `src/model-use/media.js` encodes with WebCodecs (`VideoEncoder`) and `mediabunny` (`Output`, `BufferTarget`, `CanvasSource`, `Mp4OutputFormat`, `getFirstEncodableVideoCodec`), rendering on demand at a fixed timestep through `src/shared/model-stage.js` (`sampleTrack(track, t)` with `EASINGS`, `createModelStage`). Reuse that approach, do not add a new encoder dependency.
- Linear segment lerp with per-segment ease makes visible kinks at every hotspot and speed jumps between segments of different length.

## Tasks

1. **Path math, shared.** `src/shared/camera-path.js` (pure, no DOM): keyframes `{ t, position, target, fov?, ease?, hold? }`; centripetal Catmull-Rom for positions and targets (no overshoot loops), optional constant-speed arc-length reparameterization per segment, per-key holds, ease in and out at the ends, `samplePath(path, t)`, `pathDuration`, `samplePolyline(path, n)` for drawing. Keep `sampleCamera` in `src/splat-hotspots.js` working by delegating to it, and keep its current tests green.
2. **Path editor.** On `/splat`, turn the hotspot timeline into an editor: the path drawn in the scene as a line with key markers, drag a key's time on the timeline, insert a key between two keys from the current view, per-key ease and hold, total duration and "constant speed" toggles, preview with scrub and play (playback from `samplePath` inside `setOnFrame`, so it stays in sync with the one render loop). Undo for edits. Keyboard accessible, usable at 400 px. Persist the path with the hotspots the way hotspots persist today.
3. **Frame-exact MP4 export.** Render offline: stop the live loop, step `t` by `1/fps`, render each frame to the canvas (wait for Spark's sort to settle for that camera before capture), feed `mediabunny` `CanvasSource` with H.264 at 1080p or the canvas size (choices 720p, 1080p, square, vertical 9:16), 24, 30 or 60 fps; real progress with cancel; restore the live view after. Fall back to the existing WebM recorder only when `VideoEncoder` or an MP4-encodable codec is missing, and say which path ran. File name from the scene name.
4. **Tests.** `tests/camera-path.test.js` (continuity of position and first derivative at keys, no overshoot with uneven spacing, constant speed within 2%, holds, clamping), `tests/splat-hotspots.test.js` still green, Playwright `tests/e2e/splat-flythrough-mp4.spec.js`: three hotspots, export 2 seconds at 30 fps, assert the MP4 is valid (`mediabunny` input reads back 60 frames and the duration).
5. **Docs:** `docs/splat.md` (path editor, export), changelog entry, tick S6.

## Definition of done

- `npx vitest run tests/camera-path.test.js tests/splat-hotspots.test.js` passes; `npx playwright test tests/e2e/splat-flythrough-mp4.spec.js tests/e2e/splat-hotspots.spec.js` passes.
- The report states frames written vs expected for a 10 second export in SwiftShader (must be equal) and the export wall time.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-036*'` prints nothing.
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
| Headless Chromium has no H.264 encoder | Use the codec `getFirstEncodableVideoCodec` returns for MP4 in that browser, and prove H.264 on a headed run if one is possible; otherwise say so. |
| Spark re-sorts asynchronously, so a frame shows the previous sort | Wait for the sort callback (`onSorting` / `onDirty`) for each frame before capture; measure the cost. |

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
