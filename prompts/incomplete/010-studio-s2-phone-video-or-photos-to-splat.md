# Studio S2: Turn an ordinary phone video or a photo set into a Gaussian splat, with an upload, progress and result page

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/010-studio-s2-phone-video-or-photos-to-splat.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/010-studio-s2-phone-video-or-photos-to-splat.md`.

**Priority:** P1. **Area:** Gaussian splats and captured scenes. **Dev port:** 5010. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row S2 ("Train a splat from captured footage. Today: 360 footage to splat (pano2splat). To do: accept an ordinary phone video or a photo set, not only 360 footage; product page with upload, progress and result", size M, phase Now).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-010` (not a branch) and delete it (`git push threews :refs/wip/studio-010`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5010 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `010` (S2), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

## Forge protected lanes (binding)

Owner directive 2026-11-26; the full rule is `docs/ops/forge-protected-lanes.md`. **A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

- **Measure first:** `npm run forge:lanes` (reads `https://three.ws/api/nvidia/stats`). A lane with 20 or more finished jobs and 85% or better success in the last 7 days is protected.
- **Protected by name:** `trellis_selfhost`. Do not edit `workers/model-trellis/`, its entries in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the body the API sends it, or how its job is polled.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a lane, and fixes before or after a lane that leave the request it receives unchanged for inputs that worked before.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask the owner in the final message. Keep working on everything else.
- **Hosting facts (measured 2026-12-18 about 18:20 UTC; re-measure):** production is the Oracle server `three-ws-amd`. Google Cloud and Cloud Run are gone (billing closed 2026-12-10), so older docs and orders that say "Cloud Run" or "`npm run deploy:gcp:full`" are out of date on hosting. `/api/nvidia/stats` showed `trellis_nvcf` at 393 done and 109 failed in 7 days (78.3%) and `trellis_selfhost` at 0 jobs (no GPU host). `GET https://three.ws/api/forge?health=1` reported every editing worker (`remesh`, `lato2`, `stylize`, `segment`, `rembg`, `text2motion`, `rig`, `texture`) as `unconfigured`. The only workers re-homed on Oracle are CPU containers: the OpenUSD exporter (`https://usd.three.ws`, `deploy/oracle/usd-export.sh`, commit `41b57980`) and the multiplayer server.
- **Hot Forge files:** `api/forge.js`, `api/gpt-forge.js` (a deliberate clone of `api/forge.js`), `api/_lib/forge-tiers.js`, `src/forge.js`, `api/forge-remesh.js`. Prefer a new module plus a one-line call site.

**Live budget (binding):** training a splat needs an NVIDIA GPU with CUDA (gsplat). **There is no GPU host in production today** and none on this machine unless `nvidia-smi` says otherwise. Spend: **zero production GPU jobs, zero paid GPU time.** Structure from motion (pycolmap) runs on CPU, so prove the new front half of the pipeline for real on CPU; run `splat_train` for real only if `nvidia-smi` shows a local GPU, at the `preview` quality preset, on one small fixture. Renting a GPU, re-homing the worker or pointing `GCP_PANO2SPLAT_URL` at anything is an owner step.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "S2 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
nvidia-smi 2>&1 | head -5
ls workers/model-pano2splat/ workers/model-pano2splat/*/ | head -60
grep -n "SOURCE_KINDS\|QUALITIES\|captureConfigured\|GCP_PANO2SPLAT_URL" api/_lib/pano-capture.js api/pano-capture.js | head
grep -n "source_kind\|equirect\|insv\|video\|images" workers/model-pano2splat/main.py workers/model-pano2splat/stages.py workers/model-pano2splat/pipeline.py | head -40
grep -n "source_kind\|phone\|perspective" src/capture-360-*.js pages/capture.html docs/capture.md | head -20
curl -s https://three.ws/api/pano-capture | head -c 400; echo
npx vitest run tests/pano-capture.test.js tests/capture-360.test.js tests/capture-360-dom.test.js 2>&1 | tail -5
```

## What is known (re-verify)

- **Worker:** `workers/model-pano2splat/` (GPU, one image built by `Dockerfile`; contract C1 in its `README.md`: `POST /infer`, `GET /tasks/{id}`, `DELETE /tasks/{id}`, `GET /health`). Stages, each a package with a CLI run by `pipeline.py`: `pano_stitch/` (raw Insta360 to equirect), `pano_sfm/` (structure from motion on **equirect** frames: `frames.py`, `solve.py`, `geometry.py`, `gravity.py`, `masks.py`), `splat_train/` (gsplat 1.5.3 training, `colmap_io.py`, `dataset.py`, `trainer.py`, `export.py`, `preview.py`, `video.py`). Pins per stage in `requirements.d/` (`pano_sfm.txt` pins `pycolmap==4.2.1`, CPU-capable). Service shell `main.py`, `stages.py`, `results.py`, `source_fetch.py` (SSRF-safe fetch with magic-byte sniffing per `source_kind`), `worker_security.py`. Service tests drive the orchestration against tiny executables in `tests/fake_stages.py`; stage tests in `tests/test_pano_sfm.py`, `tests/test_splat_train.py`. It ran on Cloud Run, which is gone, and writes signed GCS URLs; on Oracle there is no GPU.
- **API:** `api/pano-capture.js` (`POST /api/pano-capture { source_url, source_urls?, source_kind: "equirect_video"|"equirect_images"|"insv", trim?, quality? }`, `GET ?job=`, `GET ?mine=1`, `DELETE ?job=`), logic in `api/_lib/pano-capture.js` (`SOURCE_KINDS`, `QUALITIES` preview/standard/high, `MAX_ACTIVE_PER_USER` 2, `captureConfigured()`, `workerConfig()`, jobs in table `pano_captures`, finished files copied into our bucket). Tests: `tests/pano-capture.test.js`.
- **Page:** `/capture` is `pages/capture.html` with `src/capture-360-core.js`, `capture-360-dom.js`, `capture-360-preview.js`, `capture-360-trim.js`; docs `docs/capture.md`. Results open in the Splat Viewer `/splat` (`pages/splat.html`, `src/splat-viewer.js`, `src/splat-stage.js`).
- **Image to splat** is a different, single-image lane (`api/forge-splat.js`, TripoSplat); not in scope.

## Tasks

1. **New source kinds.** Add `phone_video` (an ordinary perspective video, MP4 or MOV, H.264 or HEVC) and `photo_set` (8 to 300 JPEG, HEIC or PNG photos) to `SOURCE_KINDS` in `api/_lib/pano-capture.js`, the request validation in `api/pano-capture.js`, and `source_fetch.py` magic-byte sniffing in the worker. Equirect kinds keep working unchanged (tests pin them first).
2. **Perspective front half in the worker.** Add a stage package `persp_sfm/` beside `pano_sfm/` with its own CLI that speaks the same stage contract and writes the same COLMAP model layout `splat_train/colmap_io.py` already reads:
   - frames: from video, sample by time and keep the sharpest frame per window (variance of the Laplacian), drop near-duplicates by feature overlap, cap the count per quality preset; from photos, apply EXIF orientation and read the focal length as a prior;
   - solve: pycolmap feature extraction, sequential matching for video and exhaustive or vocabulary-tree matching for photo sets, incremental mapping with a `SIMPLE_RADIAL` or `OPENCV` camera, undistortion;
   - quality gate: registered image ratio, mean reprojection error and point count thresholds, failing with a specific, user-readable reason (too blurry, too little overlap, too few photos) instead of training on a bad solve.
   Route `phone_video` and `photo_set` through `persp_sfm` then the existing `splat_train` in `pipeline.py` and `stages.py`. Pins in `requirements.d/persp_sfm.txt`.
3. **Tests that run here.** `tests/test_persp_sfm.py` on a small real perspective capture: pick an openly licensed one (record source and license in `workers/model-pano2splat/fixtures/MANIFEST.md` and `tests/fixtures/` licenses file the way the Insta360 fixtures are recorded; commit only small files, fetch anything large with a script). Run the real pycolmap solve on CPU and assert the gate passes on good input and fails with the right reason on a deliberately blurred copy. Service tests in `tests/test_service.py` cover the new kinds through `fake_stages.py`.
4. **API tests.** Extend `tests/pano-capture.test.js` for the new kinds: validation, size and count limits, per-user active cap, and the job lifecycle against a stubbed worker boundary.
5. **Product page.** On `/capture`, add a "Phone video or photos" mode next to the 360 mode: drag and drop or pick a video or many photos, client-side checks (duration, resolution, count, a blur warning computed in the browser), capture tips (walk slowly around the subject, keep 60% overlap, avoid moving people), upload through the same storage path the 360 mode uses, a real progress view fed by `GET /api/pano-capture?job=` (stage, progress, queue position, ETA), cancel, and a result that opens in `/splat`. When `captureConfigured()` is false in production (it is today), the page says plainly that training is offline and keeps the upload form usable for preparation; never a fake progress bar.
6. **If a local GPU exists:** run one `preview` job end to end on the fixture and put the time, PSNR from the quality gate and the result file size in the report. If not, say so, and report the CPU SfM numbers instead.
7. **Docs:** `docs/capture.md` (new kinds, tips, limits), the worker `README.md` (stage list, env, tests), `docs/api-reference.md` for the new kinds, changelog entry, roadmap S2 updated.

## Definition of done

- `npx vitest run tests/pano-capture.test.js tests/capture-360.test.js tests/capture-360-dom.test.js` passes.
- `cd workers/model-pano2splat && python -m pytest tests/test_service.py tests/test_persp_sfm.py` passes, with the real pycolmap solve on the fixture (registered images, reprojection error and time in the report).
- The `/capture` phone mode is verified in headless Chromium on your dev server at desktop and 400 px width: upload validation, the offline message, and the progress view driven by a job record (screenshots in the scratchpad).
- Owner steps listed: a GPU host for the worker, the env vars it needs, and any migration.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-010*'` prints nothing.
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
| pycolmap or gsplat will not install on this disk | Install into a venv under `/tmp` with `--cache-dir /tmp/pip-cache`; gsplat needs CUDA, so without a GPU skip it and prove `splat_train` only through its existing tests. |
| No openly licensed perspective capture is small enough | Shoot nothing yourself; take a few frames from a CC0 or CC-BY multi-view dataset, record the license, and fetch the rest with a script. |
| The worker needs a GPU host to be live | Owner step. Write the exact Oracle or GPU-host deploy steps into the worker README; do not rent anything. |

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
