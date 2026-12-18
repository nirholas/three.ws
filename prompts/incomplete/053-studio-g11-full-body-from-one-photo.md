# Full human body from one photo: body proportions and pose read from a full-body picture and fitted to our rig

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/053-studio-g11-full-body-from-one-photo.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/053-studio-g11-full-body-from-one-photo.md`.

**Priority:** P3. **Area:** Avatars (G11). **Dev port:** 5053. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G11 "Full human body from one photo". **Size:** L.

**What the person gets:** on the selfie-to-avatar flow (`/create-selfie`), a **Full body** option: one standing photo, head to feet, and the avatar comes back with that person's body proportions (height-to-shoulder ratio, limb lengths, shoulder and hip width) and, if asked, their pose from the photo, on our own rigged avatar, so it animates like every other three.ws avatar. Today a selfie sets the face and the body is a template.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/053-studio-g11-full-body-from-one-photo` (not a branch); delete that ref (`git push threews :refs/wip/053-studio-g11-full-body-from-one-photo`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-053-studio-g11-full-body-from-one-photo`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5053 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/053-studio-g11-full-body-from-one-photo.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## This is a large row: ship a usable first slice

Roadmap size L means a month or more. Do not try to land all of it in one session. Ship the **first slice** named in the tasks below: usable by a person, tested, documented, and pushed to `main`. Then append to the progress log exactly what is left, as a numbered list a later run of this same order can pick up. Step 0 detects what already exists, so running this order again continues from where the last run stopped instead of starting over. Each slice is pushed when it works; never hold finished pieces back for the next one.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls src/body-from-photo.js tests/body-from-photo.test.js 2>&1
grep -rn "full_body\|fullBody\|bodyFromPhoto" src api --include=*.js | head
grep -n "SAM3D_BODY_URL" workers/avatar-reconstruction/shape_fit.py | head -3
grep -nE "^export" src/avatar-proportions.js | head
curl -s -o /dev/null -w '/create-selfie %{http_code}\n' https://three.ws/create-selfie
grep -n "G11" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **Selfie to avatar** (`docs/selfie-to-avatar.md`, page `pages/create-selfie.html`, pipeline `src/selfie-pipeline.js`, capture `src/selfie-capture.js`, gates `src/selfie-gates.js`): 1 to 6 photos to `POST /api/avatars/reconstruct` (`api/avatars/_actions.js`, provider from `api/_lib/regen-provider.js`). The worker `workers/avatar-reconstruction` (CPU only, about 5 s a job) fits the face onto a fixed-topology rigged template (52 ARKit blendshapes plus 15 visemes): face texture transfer with MediaPipe FaceLandmarker, face geometry morph, texture. A prompt path paints a full-body reference image first.
- **Body shape on the server exists but is dark:** `workers/avatar-reconstruction/shape_fit.py` applies identity shape parameters predicted by `workers/model-sam3d-body` (SAM 3D Body, Meta, SAM License, MHR parametric body, Apache-2.0) when `SAM3D_BODY_URL` is set and `RECON_TEMPLATE=mhr`; it never fails a job (`skipped` says why). The SAM 3D Body worker answers 503 until the owner stages its gated weights, and it needs CUDA. `workers/model-lhm` (LHM, animatable Gaussian human) is dev-only because its prior bundle includes SMPL-X (non-commercial); do not wire it. No SMPL-family code ships (`docs/realism/licences.md`).
- **On-device pieces already installed and used:** `@mediapipe/tasks-vision` PoseLandmarker (`src/body-mocap.js` loads `pose_landmarker_full`; `src/runtime/pose-solve.js` solves bone rotations from `worldLandmarks`). `src/avatar-proportions.js` rewrites rest offsets and scales of canonical bones from ratio parameters (`PROPORTION_PARAMS`, `normalizeProportions`, `computeProportionTransforms`, `applyProportionsToRoot`), skinning intact. Bone naming is normalized by `src/glb-canonicalize.js`.

## Design (decided for the first slice)

1. **Read the body on the device:** `src/body-from-photo.js` runs PoseLandmarker (image mode, the `full` or `heavy` model; measure both) on the photo and gates it: whole body in frame (ankles and wrists visible above a visibility threshold), facing the camera within a yaw limit, one person. A failed gate gets a designed message with a picture of a good photo.
2. **Proportions:** convert world landmarks into the ratios `PROPORTION_PARAMS` expects (upper and lower arm, thigh, shin, torso, neck, shoulder width, hip width, head relative to height), normalized by the person's own height so camera distance does not matter, clamped to the parameter ranges, with a confidence per ratio. Low-confidence ratios stay at 1.0.
3. **Pose (optional):** `src/runtime/pose-solve.js` turns the same landmarks into a pose applied as a saved rest-pose alternative (never changing the bind pose, so animation still works).
4. **Server path when available:** when the deployment has `SAM3D_BODY_URL`, send the photo through the existing `shape_fit` phase instead (it is the better engine), and report which ran.
5. **Save:** the proportions are stored with the avatar the same way the parametric editor stores them (read how `avatar-proportions.js` values are persisted before choosing), so the avatar editor shows and can adjust them.

Later slices (log what is left): body shape beyond bone ratios (girth, via morph targets), clothing-aware correction, multi-photo fusion, and the SAM 3D Body path proven live once the owner stages its weights.

## Tasks

1. Step 0; continue from what exists.
2. Test-first `tests/body-from-photo.test.js` on recorded landmark sets (record real PoseLandmarker output for 3 public-domain or CC0 full-body photos under `tests/fixtures/body-from-photo/`, source and licence noted): the gate verdicts, ratio extraction invariant to scale and translation, clamping, low-confidence ratios left at 1.0, and that applying the ratios with `applyProportionsToRoot` to a canonical rig changes bone lengths by the expected factors. Then `src/body-from-photo.js`. Commit and push.
3. UI in the selfie flow: the Full body option, photo guidance, the gate messages, a side-by-side preview (photo with the skeleton overlay, avatar with the fitted proportions) before submit, the result in the existing viewer. Designed loading (model download progress), error and empty states; keyboard; phone width. Commit and push.
4. Persistence and the avatar editor showing the fitted values.
5. Browser proof on port 5053 with the three fixture photos: screenshots of the overlay, the gate messages, and the fitted avatar next to the template one; measured landmarker time per photo.
6. Docs: a "Full body from one photo" section in `docs/selfie-to-avatar.md` (what it reads, what it does not, privacy: the photo is read on the device for this step), `data/changelog.json`; progress-log entry with the remaining slices.

## Definition of done (first slice)

- `npx vitest run tests/body-from-photo.test.js` and the existing avatar proportion tests (`ls tests | grep -i proportion`) pass.
- The fitted-vs-template screenshots for three photos are in the scratchpad.
- Nothing from SMPL, SMPL-X or LHM is imported (`grep -rn "smpl\|LHM" src/body-from-photo.js` is empty).
- `npx vitest run <every test file you added or changed>` passes, and `npx vitest run` (the unit half of `npm test`) shows no new failure compared with Step 0 (name any red that was already red).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- A user-visible change has a `data/changelog.json` entry (then `npm run build:pages`), and the docs it makes stale are corrected (`npm run audit:docs`).
- Everything is committed with explicit paths as `nirholas` and pushed: `git log threews/main --oneline -5` shows your commits.
- `prompts/finish/_context/studio-PROGRESS.md` has your dated entry, pushed.
- This file is moved to `prompts/archive/` in its own closing commit, or carries a dated `**Status:**` line naming the one owner step left.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Fresh clone under `/tmp` per the operating clause, `npm ci --cache /tmp/npm-cache`, push after every piece. |
| `npm ci` fails for space or a native module | Clear `/tmp/npm-cache`, retry once; install only what your tests need with `npm ci --ignore-scripts` if a postinstall is the failure, and say so. |
| Push rejected (someone pushed first) | `git pull --rebase threews main`, re-run your tests, push again. Never force. |
| A file changed under you | Re-read it, re-apply your smallest diff, commit at once. |
| Another session already shipped part of this | Verify it against your test, keep the test if it adds coverage, build only what is missing, and say so. |
| A test you did not touch is red | Fix it only if it blocks your verification; otherwise name it in the report and continue. |
| A provider answers 429 with a wait | Wait the stated time once. Refused again: record both responses as evidence and move on. |
| A provider is out of credits or behind a billing hold | Owner-side. Make the product fall back or say so honestly; report the provider and its exact response. |
| A key is not configured (other than xAI) | Build the path completely behind its env var, prove it with tests at the network boundary, name the single missing variable in the report. |
| The xAI key is absent | Intended. Prove the Grok path with the no-key rules (recorded shapes, a live 401, the honest fallback). Never list it. |
| A GPU worker is not reachable from production | Expected since the Google Cloud account closed: the GPU model workers need a GPU host. Build and test the code path, keep the existing fallback, report the missing host as an owner item once. |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server; list the deploy (`deploy/oracle/up.sh`) as an owner action. |
| The QA session expired | `npm run audit:web:login`, then rebuild the cookie. |
| You need a finished model | Take a public one from `GET https://three.ws/api/forged`. Do not generate one. |
| A migration is needed | Write it, prove it on `scripts/lib/isolated-db.mjs`, push it, list "apply migration X" as an owner step. Never `npm run db:migrate` against production. |
| Headless Chromium shows no WebGL | `--use-gl=swiftshader --enable-unsafe-swiftshader`. |
| The photo shows a seated or partial body | The gate refuses with a designed message; do not guess the missing limbs. |
| PoseLandmarker's model download is blocked headless | Serve the `.task` file the repo already uses through the same `modelUrl` helper as `src/body-mocap.js`; if that is remote, cache it locally for the test only. |

## Report

End the session with this, as short lists or prose (no em or en dashes):

1. **Step 0 output:** live commit, lane table (for Forge orders), what already existed on `main`.
2. **Built:** what shipped, file by file, and where a person or an agent reaches it (URL, button, endpoint, MCP tool).
3. **Proof:** test commands with their pass counts, browser evidence (screenshots in the scratchpad), live calls with status codes, every generation you spent and its job id.
4. **Commits pushed:** hash and subject of each, and `git log threews/main --oneline -5`.
5. **Live vs only on main:** production runs the old code until the owner deploys; say which of your pieces need a deploy, a migration or a worker on a GPU host.
6. **Owner steps:** batched in one list (deploy, migration, GPU host, approvals), each with the exact command.
7. **Found, not fixed:** out-of-scope problems with file and evidence.
8. **Judgment calls:** one line each.
