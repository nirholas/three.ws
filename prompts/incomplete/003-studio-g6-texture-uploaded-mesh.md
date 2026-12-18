# Texture any uploaded mesh in Forge: upload a GLB, describe the look, get it painted without visible seams

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/003-studio-g6-texture-uploaded-mesh.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/003-studio-g6-texture-uploaded-mesh.md`.

**Priority:** P1. **Area:** Forge texturing (G6). **Dev port:** 5003. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G6 "Texture any existing mesh", plus the Grok build-queue item "G6 Texture an uploaded model: render views, Grok edit restyles each, project back onto the mesh". **Size:** M.

**What the person gets:** a **Texture my model** entry on `/forge`. Drop or pick a GLB (an upload, a model from their library, or a public link), type how it should look ("worn red leather with brass rivets"), optionally drop a reference image, and get the same geometry back painted, with no visible seams where views meet. The result opens in the normal result viewer, saves as a new version, and exports like any Forge model. Agents get the same through the MCP tool `retexture_model`, which today only works when the GPU texture worker is up.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/003-studio-g6-texture-uploaded-mesh` (not a branch); delete that ref (`git push threews :refs/wip/003-studio-g6-texture-uploaded-mesh`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-003-studio-g6-texture-uploaded-mesh`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5003 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/003-studio-g6-texture-uploaded-mesh.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

## How to test Forge for real

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5003 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero new 3D generations. At most 2 texture runs on one public model from `/api/forged` with the QA account, and only after every test passes, to prove the live path end to end. A texture run is an edit, so it also counts against the 4 edit-tool calls.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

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
curl -s 'https://three.ws/api/forge?catalog=1' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log(JSON.stringify(c.tools?.texture ?? c.tools, null, 1).slice(0,800))})'
curl -s 'https://three.ws/api/studio/retexture-region?health=1'; echo
ls api/forge-image-edit.js api/forge-texture.js api/_lib/texture-project.js src/forge-texture-model.js 2>&1
grep -n "Texture my model\|texture-my-model" -r src pages | head
grep -rn "GCP_TEXTURE_URL\|textureModeFor" api --include=*.js | head
tail -30 prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **The GPU path exists but is dark.** `workers/texture/` (SDXL plus ControlNet depth) renders 4 or 8 views, paints them, and back-projects onto the UV atlas (`texture_projection.py`, pure numpy, tested on CPU by `test_texture_projection.py`). Its README says it was never deployed in the last two Google Cloud projects; production has no GPU host now. `/api/forge?catalog=1` reports `tools.texture.available: false` and `api/studio/retexture-region.js` answers `501 region_retex_unconfigured`. The MCP tools `retexture_model` and `retexture_region` in `api/_mcp3d/tools/studio.js` (around lines 1694 and 1786) submit through `regenProvider(textureModeFor())`; `textureModeFor` lives in `api/_lib/forge-tiers.js`. Job plumbing: `api/_lib/texture-job.js`, `texture-result-checks.js`, `texture-timing.js`.
- **The Grok path (key-ready, no GPU).** `api/_lib/xai-image.js` exports `editXaiImage(prompt, sources, opts)` (up to `XAI_IMAGE_EDIT_MAX_SOURCES = 5` source images) and `xaiImageConfigured()`. `api/_lib/glb-turntable-refs.js` already renders one GLB from several angles on the CPU lane through `renderGlbToPng` (`api/_lib/render-glb.js`), at about 1.2 s per angle (measured 2026-11-20, `docs/hero-clips.md`), and `POST /api/render/glb` takes `azimuth`, `elevation`, `fov`.
- **Upload paths:** `POST /api/scene-glb-upload` stores a GLB up to 200 MB (used by the workflow Load 3D node, `src/forge-workflows/executors.js` `uploadGlb`). `src/shared/forge-dropzone.js` handles photo drops on `/forge` (up to six views); it does not take GLBs today.
- **Version lineage** for edits: `api/forge-iterate.js` and the shared core `mcp-server/src/tools/_lineage.js`; Restyle (`docs/restyle.md`, "Version lineage") saves every AI restyle as a new model with its parent.
- **Material realism after painting:** `api/_lib/glb-pbr-derive.js` (`derivePbrChannels`) derives normal and packed ORM maps from an albedo; run it on the painted result so it is not flat.
- **Shared piece other orders also look for: the Grok image-edit endpoint** (does not exist yet, checked 2026-12-18). Path `api/forge-image-edit.js` (`POST { instruction, image_urls: [1..5 https URLs], aspect_ratio? }`, signed-in caller, `assertPublicHttpsUrl` on every URL, its own rate limit in `api/_lib/rate-limit.js` named `forgeImageEdit`) answering `200 { image_url, model }`, or `503 { error: 'image_edit_unavailable', retry: false }` when `xaiImageConfigured()` is false, with its test at `tests/api/forge-image-edit.test.js`. It wraps `editXaiImage` from `api/_lib/xai-image.js` (6de32f7) and persists the result with `persistImageBytes` from `api/_lib/image-persist.js`, transcoding non-JPEG/PNG bytes to PNG the way `grokTurnaroundView` in `api/_mcp3d/text-to-image.js` does. Step 0 checks for it; if it exists, use it as is (extend only with backward-compatible fields); if not, build exactly this, commit those two files on their own first, and push, so a sibling order finds it.

## Design (decided; adjust only with evidence)

Two engines behind one entry point, chosen per request, worker first:

1. **GPU worker** (`workers/texture`) when `textureModeFor()` resolves to a configured mode: unchanged, same submit as `retexture_model`.
2. **Grok views plus our own projection** when the worker is not configured and `xaiImageConfigured()`: render N views (default 6: 4 around at elevation 10, one high, one low) with fixed, recorded cameras and a neutral flat-lit material; send each view to the image-edit step with one instruction that names the look and demands the exact same silhouette and framing (pass the front view's painted result as a second source to every later view so colors stay consistent); then back-project the painted views onto the mesh's UV atlas in Node: a new `api/_lib/texture-project.js` that ports the conventions of `workers/texture/texture_projection.py` (camera looks down -Z, V up inside, occlusion by z-buffering surface samples, per-texel weight by how squarely the view sees it, nearest-texel fill where no view reached), plus a seam pass that blends across view boundaries by those weights. A mesh with no UVs gets an automatic unwrap first (no unwrapper is a dependency today, checked 2026-12-18; use box-projected UVs with an honest note in the result: a proper unwrap is roadmap row M4).
3. **Neither available:** the entry stays visible with a designed message that names what is missing in plain words and offers the existing preset looks from `src/forge-materials.js` (which run on the device and need no server).

Image-reference texturing: when the person drops a reference image, it is passed as an extra source to every view edit (Grok path) or as the worker's reference input if its `main.py` supports one (read it; if it does not, the GPU path ignores the image and the UI says so).

## Tasks

1. Step 0. Reuse whatever exists.
2. **Projection, test-first.** `tests/texture-project.test.js`: build a small UV-mapped mesh in code (a cube and a sphere), render known solid-color views with the exact camera math, project them back, and assert texel colors per face, the occlusion rule (a back face never takes a front view's color), V orientation (the bug the Python header warns about), and seam continuity (max color jump across a view boundary under a threshold you justify). Then `api/_lib/texture-project.js`. Commit and push.
3. **Views and cameras:** a small module `api/_lib/texture-views.js` that renders the N views through `renderGlbToPng` with the camera recorded per view, and a test that the camera matrices it records reproduce the renderer's framing (project a known vertex, compare to its pixel in the render within 2 px).
4. **The image-edit step:** use or build `api/forge-image-edit.js` (shared piece above). Prove it no-key: recorded response shape from docs.x.ai, a live call that gets xAI's documented 401 without a key (`curl -s -o /dev/null -w '%{http_code}' https://api.x.ai/v1/images/edits -H 'content-type: application/json' -d '{}'`), and the 503 path.
5. **Endpoint:** `api/forge-texture.js`: `POST { mesh_url, prompt, reference_image_url?, num_views? }` (signed in, SSRF-guarded, allowance via the existing tool limits) answers `202 { job_id, engine: 'worker'|'grok_projection' }`; `GET ?job=` returns progress per view and the final `glb_url`. The Grok path runs as a job the GET advances (the `api/forge-batch.js` pattern: each poll does the next bounded step), so no request exceeds the server's timeout. The result goes through `derivePbrChannels`, is stored like other Forge outputs, and saves as a new version with its parent recorded. `tests/api/forge-texture.test.js` stubs only the network (renderer, xAI, storage).
6. **MCP:** `retexture_model` falls back to the Grok projection path when the worker is not configured, with `engine` in `structuredContent`; update its description and its existing test.
7. **UI:** `src/forge-texture-model.js` plus the smallest hook in `src/forge.js`: a "Texture my model" mode beside text, image and sketch; GLB drop and pick (the library picker the page already has, or a link field); prompt; optional reference image; per-view progress (real, from the GET), before and after toggle in the result viewer. Designed empty, loading, error and unavailable states; keyboard reachable; phone width. Browser proof on port 5003 using a public model and route-intercepted API answers for the paint step (test-only), screenshots in the scratchpad.
8. **Live proof (budget above):** only if the deployed build already has the endpoint (it will not, until the owner deploys) or you can point your dev server at a local API with a real `GROK_API_KEY`, which this session will not have. So: record the one command that proves it live into `docs/forge-texture.md`, and do not spend the budget otherwise.
9. Docs: `docs/forge-texture.md` (both engines, limits, seams, how to prove it live), a row in `docs/forge.md`, the MCP tool doc line, `data/changelog.json`.

## Definition of done

- `npx vitest run tests/texture-project.test.js tests/api/forge-texture.test.js tests/api/forge-image-edit.test.js` passes, including the occlusion, V-orientation and seam assertions.
- A painted sphere and cube from the projection test are saved as PNG atlases in the scratchpad and shown in the report.
- The no-key proof for the image-edit step is in the report (status code of the live 401 call, the 503 body).
- `/forge` on port 5003 shows the Texture my model mode with every state (screenshots), no console errors.
- `retexture_model` returns `engine` and works with the worker unconfigured (its test).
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
| The projection port disagrees with the Python on a case | The Python is tested and documented; match it and add the case to both test suites. |
| No UVs on the uploaded mesh and no unwrapper dependency | Box-projected UVs with an honest note in the result; a proper unwrap is roadmap row M4, not this order. |
| Grok edits change the silhouette | Add the silhouette check: compare the painted view's alpha or edge map with the render's; reject a view that drifts past a threshold and paint from fewer views, reported in the result. |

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
