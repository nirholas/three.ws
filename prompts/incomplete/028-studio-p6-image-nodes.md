# 2D image nodes in Forge Workflows (text to image, Grok generate and edit, inpaint, upscale) so a graph makes its own reference image, then the model

**Status (2026-12-19):** built, proven and pushed (see `prompts/finish/_context/studio-PROGRESS.md`); one owner step left: the production deploy with `deploy/oracle/up.sh`, after the staging check.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/028-studio-p6-image-nodes.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/028-studio-p6-image-nodes.md`.

**Priority:** P2. **Area:** Forge Workflows (P6). **Dev port:** 5028. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P6 "2D image steps inside the graph", plus the Grok build-queue item "P6 2D image nodes in `/forge/workflows`: Grok generate and edit as nodes feeding image to 3D". **Size:** M.

**What the person gets:** new nodes in the palette under **Image**: **Text to image**, **Edit image** (an instruction applied to an image, Grok when available), **Inpaint** (paint a mask in the inspector, describe what goes there), **Upscale** (2x or 4x), and **Guided image** (a reference image plus a prompt makes a new image in that style or pose). Their image output plugs into Generate 3D, so one graph goes from words to a tuned reference picture to a model, and each picture is previewable and downloadable on its card. Agents running graphs headless get the same nodes.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/028-studio-p6-image-nodes` (not a branch); delete that ref (`git push threews :refs/wip/028-studio-p6-image-nodes`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-028-studio-p6-image-nodes`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5028 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/028-studio-p6-image-nodes.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

The keyless text-to-image rung is protected in position. The Text to image node calls the existing ladder (`textToImage` in `api/_mcp3d/text-to-image.js`) exactly as Forge does; it never reorders it or puts a new rung in front of it. "Grok" as an explicit choice on the node calls Grok directly and falls back to the ladder when Grok is not configured, and says so on the card.

## How to test Forge for real

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5028 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero 3D generations. Image steps are cheaper but still shared: at most 3 live image calls in total (one text to image on the keyless rung, one upscale, one more of your choice), each only after its tests pass, never retried before a stated wait.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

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
ls api/forge-image.js api/forge-image-edit.js tests/api/forge-image.test.js 2>&1
grep -n "image\b\|'image'" src/forge-workflows/node-types.js | head -20
grep -n "PORT_TYPES" src/forge-workflows/graph.js
curl -s 'https://three.ws/api/v1/ai/image?health=1' | head -c 800; echo
grep -n "P6" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **Ports and nodes:** `PORT_TYPES = ['image', 'text', 'mesh']` (`src/forge-workflows/graph.js`). Today the only image-producing node is **Image** (upload through `POST /api/forge-upload`); **Generate 3D** takes `text`, or `image` plus an optional text hint (`docs/forge-workflows.md` node table). Registry `NODE_TYPES` and `PALETTE` in `src/forge-workflows/node-types.js`; executors in `src/forge-workflows/executors.js`; the Preview card renders meshes only (`src/forge-workflows/results.js`).
- **Image engines on the server:** `textToImage(prompt, opts)` in `api/_mcp3d/text-to-image.js` (the reference ladder; rung keys in `IMAGE_RUNG_KEYS`; breaker and pacing per rung; the keyless rung allows about one image per 45 s for the whole service); `generateXaiImage` and `editXaiImage` in `api/_lib/xai-image.js` (key-ready, `xaiImageConfigured()`); `api/_lib/forge-reference-image.js` builds Forge's reference images (calls `generateXaiImage` when chosen). `POST /api/v1/ai/image` productizes the ladder for agents over x402 after a free daily quota: **do not** route workflow nodes through it (that would charge or count against the x402 funnel); call the library with the signed-in caller's allowance instead.
- **Upscale on our own stack:** `@huggingface/transformers` ^4.3.2 is a dependency and runs in Node as well as the browser; an image super-resolution model in ONNX (for example a Swin2SR export) would run on the server CPU with no new paid service. Verify the exact model id, licence and size before using it and record them.
- **AI-image label:** every image three.ws generates carries the XMP mark from `api/_lib/ai-image-mark.js`; new nodes must keep it.
- **Shared piece other orders also look for: the Grok image-edit endpoint** (does not exist yet, checked 2026-12-18). Path `api/forge-image-edit.js` (`POST { instruction, image_urls: [1..5 https URLs], aspect_ratio? }`, signed-in caller, `assertPublicHttpsUrl` on every URL, its own rate limit in `api/_lib/rate-limit.js` named `forgeImageEdit`) answering `200 { image_url, model }`, or `503 { error: 'image_edit_unavailable', retry: false }` when `xaiImageConfigured()` is false, with its test at `tests/api/forge-image-edit.test.js`. It wraps `editXaiImage` from `api/_lib/xai-image.js` (6de32f7) and persists the result with `persistImageBytes` from `api/_lib/image-persist.js`, transcoding non-JPEG/PNG bytes to PNG the way `grokTurnaroundView` in `api/_mcp3d/text-to-image.js` does. Step 0 checks for it; if it exists, use it as is (extend only with backward-compatible fields); if not, build exactly this, commit those two files on their own first, and push, so a sibling order finds it.

## Design (decided)

- One endpoint `api/forge-image.js`: `POST { op: 'generate'|'edit'|'inpaint'|'upscale'|'guided', prompt?, image_url?, mask_url?, scale?: 2|4, provider?: 'auto'|'grok', aspect_ratio? }`, signed in, SSRF guard, a rate limit named `forgeImageStep`, answers `200 { image_url, engine, width, height }` or a typed refusal (`image_unavailable`, `rate_limited` with `retry_after`, `invalid_input`). Engines: `generate` = ladder (or Grok when `provider: 'grok'` and configured); `edit` and `guided` = Grok edit (sources: the image, plus the guide image for `guided`); `inpaint` = Grok edit of the whole image, then composite only the masked region back over the original with a feathered mask using `sharp`, so pixels outside the mask are byte-identical; `upscale` = the ONNX model on the server CPU, tiled so memory stays bounded. Without Grok, `edit`, `inpaint` and `guided` answer `image_unavailable` with a plain message, and the node card says which nodes need it.
- Nodes in `node-types.js`: `textToImage` (text in, image out; settings aspect, provider, seed), `editImage` (image and text in), `inpaint` (image in, text in; the mask is painted in the inspector on the input image and uploaded as a PNG through `/api/forge-upload` when the run starts), `upscale` (image in; 2x or 4x), `guidedImage` (two image inputs: subject and guide, plus text). Executors call `api/forge-image.js`; image results show on the card with a download button.
- Generate 3D already accepts `image`: no change, but a test proves a `textToImage` output wired into it produces the same request body an uploaded image would.
- If the server workflow runner exists on main (`api/_lib/workflow-runner/`), add server executors for these nodes with tests; otherwise note it in the doc.

## Tasks

1. Step 0; reuse what exists. Build the shared image-edit endpoint first if missing (commit it alone).
2. Test-first `tests/api/forge-image.test.js`: each op's validation, the ladder called with the same arguments Forge uses (spy on `textToImage`), `provider: 'grok'` with a recorded docs.x.ai response and its fallback when unconfigured, inpaint leaves every unmasked pixel identical (real `sharp` round trip), upscale output dimensions and tiling, AI mark present on outputs, rate limit and `retry_after`. Then the endpoint. Commit and push.
3. Upscale model: pick, verify licence and size, measure CPU time for a 1024 px image on this machine, record in the doc; cache the model under a path the server already uses for model caches (read how `@huggingface/transformers` is configured elsewhere in the repo first).
4. Nodes, executors, the mask painter in the inspector (brush size, erase, clear, undo; keyboard-operable size control; touch works), image preview on cards. Extend `tests/forge-workflows-graph.test.js` (port typing for the new nodes) and add `tests/forge-workflows-image-nodes.test.js` (executor request bodies, card states).
5. A template "Words to model, with a tuned reference": Text prompt, Text to image, Upscale 2x, Generate 3D, Preview. Add it to `src/forge-workflows/templates.js` and the doc's template table.
6. Browser proof on port 5028: the template runs through the image steps live within the budget (Generate 3D intercepted with a public model, test-only), inpaint and edit shown with intercepted Grok answers built from recorded shapes; screenshots; no console errors; phone step list shows the image steps.
7. No-key proof for the Grok ops: the documented 401 from a live keyless call to xAI's image endpoints, recorded. Write the one command that proves Grok nodes live into `docs/forge-workflows.md`.
8. Docs: node table rows, the new template, `data/changelog.json`.

## Definition of done

- `npx vitest run tests/api/forge-image.test.js tests/forge-workflows-image-nodes.test.js tests/forge-workflows-graph.test.js` passes, including the unmasked-pixels-identical assertion.
- The live image calls made (at most 3) are listed with status and timing.
- Screenshots of the template run and the mask painter are in the scratchpad.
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
| The keyless rung answers with a wait | Honor it once (the node shows the countdown, as Generate 3D does). Refused again: record it, intercept for the browser proof, move on. |
| No upscale model with a clean licence fits the CPU budget | Ship upscale as a 2x Lanczos plus unsharp step labelled "Resize (not AI)", report the finding, and leave the AI upscaler for the owner's call. |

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
