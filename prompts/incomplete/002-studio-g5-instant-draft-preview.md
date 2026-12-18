# Show a rough draft mesh within seconds while the full Forge job runs, then swap in the final model

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/002-studio-g5-instant-draft-preview.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/002-studio-g5-instant-draft-preview.md`.

**Priority:** P1. **Area:** Forge generation (G5 instant draft preview). **Dev port:** 5002. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G5 "Instant draft preview". **Size:** M.

**What the person gets:** on `/forge`, as soon as the reference view exists (the painted image for a text prompt, or the uploaded photo), a rough 3D draft appears on the stage within seconds and turns slowly while the real job runs. When the final model lands it replaces the draft with the existing reveal. The draft is labelled as a draft, is never saved, never charged, and never delays or changes the real job. Agents get the same draft URL in the job result.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/002-studio-g5-instant-draft-preview` (not a branch); delete that ref (`git push threews :refs/wip/002-studio-g5-instant-draft-preview`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-002-studio-g5-instant-draft-preview`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5002 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/002-studio-g5-instant-draft-preview.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## Protected Forge lanes (binding, owner directive 2026-11-26)

**A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.** The rule lives in `docs/ops/forge-protected-lanes.md`; re-measure with `npm run forge:lanes` (reads the public `GET https://three.ws/api/nvidia/stats`). The parts that bind you:

- **Protected by name:** `trellis_selfhost` (`workers/model-trellis/`). Do not edit that worker, its entry or position in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the request body the API sends it, or how its job is polled and finalized.
- **Protected by measurement:** any lane with 20 or more finished jobs (`done + failed`) and 85% or better `success_pct` over the last 7 days. Measured while this order was written (2026-12-18 18:25 UTC): `trellis_nvcf` 393 done, 109 failed (78.3%), so open; `trellis_selfhost` 0 jobs (its GPU host went with the Google Cloud account; it stays protected by name); every other lane under 20 jobs. Re-measure: this changes.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`. Fix bugs inside it; never remove it, reorder it, or put an unproven rung in front of it.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a protected lane, fixes in the steps before and after it as long as the request that reaches it is unchanged for inputs that worked before, and new opt-in paths that a protected lane never sees unless the user asks for them.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask for the owner's yes in the final message. Keep working on everything else.
- `tests/api/forge-protected-lanes.test.js` pins all of this. Run it at Step 0 and before every push that touches `api/forge.js`, `api/_lib/forge-tiers.js` or `api/_mcp3d/`. If it goes red, you moved a protected lane: undo it.
- Hot files many orders touch: `api/forge.js`, `src/forge.js`, `api/_lib/forge-tiers.js`, `api/_mcp3d/text-to-image.js`, `api/_mcp3d/tools/studio.js`, `docs/forge.md`, `data/changelog.json`, `public/locales/*.json`. Prefer a new module plus a one-line call site; edit hot files last with the smallest diff and commit within minutes. `api/gpt-forge.js` clones `api/forge.js` and `src/forge-studio/` copies several `src/forge-*.js` modules: check the twin for the same change and say which you checked.

The preview lane in this order is a **separate, parallel, best-effort request**. It must never change the request any reconstruction lane receives, never take a lane's place in `FREE_FALLBACK_FOR_PATH`, and never count as a job in `/api/nvidia/stats`. `tests/api/forge-protected-lanes.test.js` proves the first two; your own test proves the third.

## How to test Forge for real

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5002 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero new generations. Use finished public models from `/api/forged` and read-only endpoints.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
npm run forge:lanes                       # which lanes are protected right now
curl -s 'https://three.ws/api/forge?health=1' | head -c 1500; echo
npx vitest run tests/api/forge-protected-lanes.test.js 2>&1 | tail -5
# Has any of this shipped already?
ls api/_lib/forge-draft-preview.js api/forge-draft-preview.js src/forge-draft-preview.js tests/api/forge-draft-preview.test.js 2>&1
grep -rn "MODEL_TRIPOSR_URL\|draft_preview" api src --include=*.js | head
grep -n "triposr" api/_lib/forge-tiers.js | head
sed -n '/^## HTTP API/,/^## Keep/p' workers/model-triposr/README.md | head -60
tail -30 prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- A Forge job takes about 30 to 90 s on a warm lane and minutes on a cold one. The stage shows a named timeline (`src/forge-timeline.js`) driven by real signals: `preview_image_url` on the POST or a poll marks the reference view as done. `src/forge.js` opens it with `timeline.begin(...)` (around line 3674) and closes it with `timeline.complete()` before `showResult(glbUrl, label, meta, ...)` (around line 2873), which dispatches `forge:model-ready`. `src/forge-reveal.js` plays the materialize entrance for the final model.
- The pre-submit milestones (`?progress=<id>`, `recordForgeProgress` in `api/forge.js`) let the page see the reference view before the POST resolves (`startProgressWatch(body.progress_id)` in `src/forge.js`).
- The fast feed-forward engine already exists as a worker: `workers/model-triposr/` (TripoSR, MIT). README: about 3 s of GPU work warm, about 95 s cold start, `POST /infer {images:[url], job_id}` then `GET /tasks/{id}`, bearer `API_KEY`, vertex colors from one view (no PBR). It writes its GLB to a Google Cloud Storage bucket (`GCS_BUCKET`), which went away with the Google Cloud account on 2026-12-10, and **nothing in `api/` routes to it today** (`grep MODEL_TRIPOSR_URL api` is empty; `api/_lib/forge-tiers.js` has no `triposr` backend).
- Production (`three-ws-amd`, Oracle) has no GPU host. `docs/ops/oracle-production.md` says the GPU model workers need one. So the preview lane will be dark in production until the owner gives it a GPU host: build it so it lights up the moment `MODEL_TRIPOSR_URL` is set, and says nothing on the page while it is not.
- `/api/forge?health=1` assembles lane health; `api/_lib/*-health.js` is the pattern for a new probe.

## Design (decided; adjust only with evidence)

- **Server:** a new module `api/_lib/forge-draft-preview.js` with `draftPreviewConfigured()`, `startDraftPreview({ imageUrl, jobKey })` and `draftPreviewStatus(handle)`. It calls `MODEL_TRIPOSR_URL` with `GCP_RECONSTRUCTION_KEY` (or `MODEL_TRIPOSR_KEY` when set) as bearer, hard timeout 2 s on submit, and stores nothing in `forge_creations`. A new endpoint `api/forge-draft-preview.js`: `POST { image_url }` (signed-in caller, SSRF-guarded with `assertPublicHttpsUrl`, its own small rate limit that never touches the generation allowance) returns `202 { handle }` or `204` when the lane is off; `GET ?handle=` returns `{ status, glb_url? }`. The handle is a signed, self-contained token like `api/forge-splat.js` uses, so no table is needed.
- **Storage:** the worker currently uploads to GCS. Teach `workers/model-triposr/main.py` to return the GLB through the same storage the other re-homed workers use on this host (read `deploy/oracle/usd-export.sh` and `workers/usd-export/` to see how the OpenUSD worker was re-homed on 2026-12-18), keeping GCS as an option behind its env var. Vendored modules stay byte-identical (`npm run check:vendored`).
- **Client:** a new module `src/forge-draft-preview.js`, loaded beside the other result modules. It listens for the reference view (add one public event `forge:reference-ready` with `{ imageUrl }` in `src/forge.js` where `preview_image_url` first arrives: the one hot-file edit, a few lines), calls the endpoint, and renders the draft GLB on the stage with a "Draft preview" badge, a slow turntable, reduced opacity, and an accessible live-region note. On `forge:model-ready` it fades the draft out and lets the reveal run. On failure or timeout it removes itself silently: a preview never shows an error.
- **Agents:** the MCP `generation_status` result (`api/_mcp3d/tools/studio.js`) gains `draft_preview_url` when a preview exists for that job, documented as rough and temporary.

## Tasks

1. Step 0. If Step 0 shows a working preview path already on main, switch to verifying it against this order's definition of done and fill only the gaps.
2. Write `tests/api/forge-draft-preview.test.js` first: configured vs not configured (204), SSRF refusal, the submit timeout, a worker failure maps to `status: failed` without throwing, the handle round-trip, no row in `forge_creations`, no change to the body any lane receives (stub `fetch`, assert the lane call is byte-identical with the preview on and off).
3. Build `api/_lib/forge-draft-preview.js` and `api/forge-draft-preview.js`; add a `draft_preview` entry to the health payload as `configured | unconfigured | down` that never moves the overall verdict. Commit and push.
4. Re-home the worker's output (task above) with its own pytest beside `workers/model-triposr/`. Commit and push.
5. Build `src/forge-draft-preview.js` and the `forge:reference-ready` event. Designed states: hidden when off, a skeleton shimmer for the half second before the draft loads, the draft with its badge, the swap. Keyboard and screen reader: the badge is text, the turntable respects `prefers-reduced-motion`. Phone width checked. Commit and push.
6. Prove the page in a real browser on port 5002 without a GPU: serve a known small GLB from `/api/forged` through a route intercept for `/api/forge-draft-preview` in Playwright (test-only interception, never in product code), and screenshot: draft visible, then swapped when `forge:model-ready` fires. Also screenshot the lane-off case (nothing shown, no console error).
7. `generation_status` gains `draft_preview_url`; extend its existing test.
8. Docs: a "Draft preview" section in `docs/forge.md` (what it is, that it is rough, that it needs `MODEL_TRIPOSR_URL`), the worker README's new storage note, a `data/changelog.json` entry.

## Definition of done

- `npx vitest run tests/api/forge-draft-preview.test.js` passes, including the byte-identical lane-request assertion.
- With `MODEL_TRIPOSR_URL` unset, `/forge` shows no preview UI and no console error (screenshot), and `POST /api/forge-draft-preview` answers 204.
- With the intercept, the draft appears and is replaced by the final model (two screenshots in the scratchpad).
- `/api/forge?health=1` on your dev server carries `draft_preview` and the overall `status` is unchanged by it.
- `npm run check:vendored` passes.
- `npx vitest run tests/api/forge-protected-lanes.test.js` passes, and `git show --stat <each of your commits>` touches nothing under `workers/model-trellis/` and none of the protected parts of `api/_lib/forge-tiers.js`.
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
| No GPU to run TripoSR | Expected. Prove everything with tests and the browser intercept; list "GPU host for `workers/model-triposr` plus `MODEL_TRIPOSR_URL`" as one owner step. |
| You are tempted to make TripoSR a reconstruction fallback | Out of scope. It is a preview only. A fallback lane is a separate decision under the protected-lanes rule. |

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
