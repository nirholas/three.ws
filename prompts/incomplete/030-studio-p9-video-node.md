# A video node that renders a turntable or a camera move of any model, on our own renderer, with Grok image-to-video as the cinematic option

**Status (2026-12-19):** built, proven in the browser and pushed (see `prompts/finish/_context/studio-PROGRESS.md`); one owner step left: the production deploy with `deploy/oracle/up.sh`.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/030-studio-p9-video-node.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/030-studio-p9-video-node.md`.

**Priority:** P2. **Area:** Forge Workflows and 3D Studio MCP (P9). **Dev port:** 5030. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P9 "Video generation steps (turntable or short clip of a model)", plus the Grok build-queue item "P9 Turntable video node: Grok image-to-video from a model render (`api/_lib/xai-video.js`)". **Size:** S.

**What the person and the agent get:** a **Video** node in `/forge/workflows` (mesh in, an MP4 out) with a camera move (Turntable, Orbit and rise, Push in, Reveal), a length and an aspect ratio. By default it renders on the person's own device with the Forge Reel encoder, frame-exact, free and private. With **Engine: Grok cinematic** it sends a real render of the model as the first frame to Grok Imagine Video through the existing hero-clip endpoint, and falls back to the own-renderer clip (saying so on the card) when Grok is not available. An MCP tool `render_model_video` gives agents the same, returning a video link.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/030-studio-p9-video-node` (not a branch); delete that ref (`git push threews :refs/wip/030-studio-p9-video-node`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-030-studio-p9-video-node`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5030 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/030-studio-p9-video-node.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls tests/forge-workflows-video.test.js 2>&1
grep -n "video" src/forge-workflows/node-types.js src/forge-workflows/executors.js | head
grep -rn "render_model_video" api --include=*.js | head
grep -nE "^export (const|function|async function) " src/forge-reel.js | head -20
grep -n "fallbackFor\|export default" api/v1/models/hero-clip.js | head
curl -s -o /dev/null -w 'hero-clip GET %{http_code}\n' 'https://three.ws/api/v1/models/hero-clip'
grep -n "P9" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **Own renderer, in the browser:** `src/forge-reel.js` renders a cinematic pass over a model and encodes a frame-exact H.264 MP4 through WebCodecs where an encoder exists (`REEL_WEBCODECS_PLAN`, `chooseReelEncoder`), a real-time MediaRecorder take where it does not, and stills where neither exists. Presets `REEL_PRESETS` with ids `turntable`, `hero`, `spec`, `reveal`; `REEL_DURATIONS = [4, 8, 12]`; `REEL_ASPECTS`; `REEL_FPS = 30`; helpers `durationFor`, `reelFrameCount`, `reelFrameT`. No upload, no server cost.
- **Own renderer, on the server:** `/api/render/animate` (APNG turntable, used by `fallbackFor` in `api/v1/models/hero-clip.js`) and `/api/render/glb` (stills with `azimuth`, `elevation`, `fov`). `api/_lib/glb-turntable-refs.js` renders multi-angle references.
- **Grok video (key-ready):** `api/v1/models/hero-clip.js` (doc `docs/hero-clips.md`): `POST { model_id | glb_url, preset: turntable|hero_push_in|light_sweep|product_reveal, duration: 4|6|8|10, tier: lite|full }` answers `202 { data: { job, poll_url, ... } }`, `503 clips_unavailable` with `fallback.turntable_url` and `fallback.refs` when there is no key; `GET ?job=` polls; finished clips are stored under `/cdn/hero-clips/<id>.mp4` with a public page `/hero-clip/<id>`. It renders the first frame with the same renderer, builds the request with `buildVideoRequest` in `api/_lib/xai-video.js` (`createVideoJob`, `pollVideoJob`, `storeVideo`, `videoModel`, `clipCostMicroUsd`). Sign-in by cookie or API key; burst and daily limits.
- **Workflow ports** are `image | text | mesh`; Export and Preview are terminal nodes that need no new port type (`src/forge-workflows/node-types.js`).

## Design (decided)

- **Node** `video` (mesh in, no output port; terminal like Export): settings `engine: own|grok`, `move: turntable|orbit_rise|push_in|reveal`, `seconds: 4|8|12` (own) or `4|6|8|10` (grok, mapped from the same control), `aspect`. Executor:
  - `own`: loads the mesh into an offscreen stage and runs the Forge Reel pipeline with the chosen preset (add `orbit_rise` and `push_in` to `REEL_PRESETS` as camera paths in the same pure style as the existing ones, with tests), producing an MP4 blob, shown on the card with a player and a download, and uploaded only when the person presses Save.
  - `grok`: `POST /api/v1/models/hero-clip` with `glb_url` (a public URL; the node uploads a browser-only mesh first, as other server steps do), polls `poll_url` with the shared wait helpers, shows the stored clip. On `503 clips_unavailable` it runs the `own` path and the card says "Grok video is not available here; rendered on your device". Grok presets map: turntable to `turntable`, push_in to `hero_push_in`, reveal to `product_reveal`, orbit_rise to `turntable` with a note.
  - Card states: rendering with real frame progress (own) or the job's real state (grok), done with player, failed with the reason and Retry.
- **MCP** `render_model_video { glb_url, move, seconds, engine }` in `api/_mcp3d/tools/studio.js`: `engine: grok` calls the hero-clip core server-side and returns the job; `engine: own` (or Grok unavailable) returns the server APNG turntable from `/api/render/animate` plus the angle stills, labelled as a turntable image sequence, because MP4 encoding of our own renders happens in the browser. Say that plainly in the tool description.

## Tasks

1. Step 0; reuse what exists.
2. Test-first: `tests/forge-reel-presets.test.js` (new camera paths are pure, continuous, start and end where documented, loop cleanly for turntable) and `tests/forge-workflows-video.test.js` (jsdom: settings per engine, the 503 fallback path, Grok preset mapping, the hero-clip request body). Then the presets and the node. Commit and push.
3. MCP tool with its test (both engines; the no-key 503 mapping; description honesty).
4. Browser proof on port 5030 with a public model from `/api/forged`: render a real 4 s turntable and a push-in with the own engine (headless Chromium may lack a WebCodecs H.264 encoder; then use a headed browser or say which fallback ran), save both MP4s to the scratchpad with `ffprobe` output (duration, frame count, size), screenshot the card states. The Grok path with an intercepted 503 (test-only) showing the fallback note.
5. A template "Model to turntable video": Load 3D, Video, and the doc row.
6. Docs: `docs/forge-workflows.md` node table and template, a cross-link in `docs/hero-clips.md`, the MCP doc, `data/changelog.json`. Write the one command that proves the Grok engine live (a curl to `/api/v1/models/hero-clip` with an API key) into the workflows doc.

## Definition of done

- `npx vitest run tests/forge-reel-presets.test.js tests/forge-workflows-video.test.js` and the MCP tool test pass.
- Two real MP4s rendered by the node are in the scratchpad with `ffprobe` output in the report.
- `render_model_video` is in the catalog test.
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
| WebCodecs has no H.264 encoder in your browser | Forge Reel already falls back to MediaRecorder (WebM); the node offers what was produced and says which format. |
| The hero-clip endpoint answers 401 in the browser proof | Sign in as the QA account (`npm run audit:web:login`) or intercept; the fallback path is what must be proven. |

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
