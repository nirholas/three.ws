# Regenerate one region of a generated model and keep the rest, saved as a new version

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/022-studio-g7-regenerate-one-region.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/022-studio-g7-regenerate-one-region.md`.

**Priority:** P2. **Area:** Forge editing (G7 geometry region edit). **Dev port:** 5022. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G7 "Edit part of a generated model". **Size:** L.

**What the person gets:** on a Forge result (and on `/m/<id>` for their own models), an **Edit a part** tool: click or brush over a region of the model (the helmet, one chair leg, the handle), type the change ("make the handle a curved wooden grip"), and only that region is rebuilt; the rest of the mesh stays byte-for-byte the same. The result is a new version with its parent recorded, so Undo and the version list work as they do for Iterate and Restyle. Agents get the same through an MCP tool.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/022-studio-g7-regenerate-one-region` (not a branch); delete that ref (`git push threews :refs/wip/022-studio-g7-regenerate-one-region`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-022-studio-g7-regenerate-one-region`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5022 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/022-studio-g7-regenerate-one-region.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5022 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero new generations while building. The final live proof may spend at most 2 generations (one region regeneration, one retry) with the QA account on a public model from `/api/forged`, and only after every test passes.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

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
npm run forge:lanes                       # which lanes are protected right now
curl -s 'https://three.ws/api/forge?health=1' | head -c 1500; echo
npx vitest run tests/api/forge-protected-lanes.test.js 2>&1 | tail -5
ls src/forge-region-edit.js api/forge-region-edit.js api/_lib/glb-region-replace.js tests/glb-region-replace.test.js 2>&1
grep -rn "region_edit\|regenerate_region\|edit_part" api src --include=*.js | head
curl -s 'https://three.ws/api/forge?catalog=1' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s).tools||{};for(const k of Object.keys(t))console.log(k,t[k]?.available)})'
grep -n "three-bvh-csg\|three-mesh-bvh" package.json
grep -n "G7" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **What exists:** region *texture* repaint (`retexture_region` MCP tool and `api/studio/retexture-region.js`, Magic Brush, GPU texture worker, dark in production); Restyle variants (`/restyle`, `src/restyle.js`, surface only); Iterate (`api/forge-iterate.js` with the lineage core `mcp-server/src/tools/_lineage.js`: `parent_lineage`, `parent_index`, a new owned creation per version) which rebuilds the **whole** model; Segment (`api/forge-segment.js`, `workers/segment`, methods `auto | connected | crease`, `only_part`, returns named parts and a manifest; needs `GCP_SEGMENT_URL`, which went with Google Cloud) and HoloPart (`api/forge-holopart.js`, completes hidden geometry per part).
- **Browser building blocks already in `package.json`:** `three-mesh-bvh` 0.10.1 (fast raycast and shape-cast for brush selection), `three-bvh-csg` 0.0.19 (boolean cut and union), `@gltf-transform/*` (GLB edit on the server).
- **Generation inputs:** `/api/forge` image mode takes a reference image (and up to six views); `api/render/glb.js` renders a GLB with `azimuth`, `elevation`, `fov`; `api/_lib/xai-image.js` `editXaiImage` edits an image by instruction (key-ready).

## Design (decided for the first slice)

1. **Select:** brush select on the result viewer with `three-mesh-bvh` (sphere brush, grow and shrink, connected-component pick on click, clear), producing a face set. When the model already has named parts (a segmented model, or PartCrafter output) a click picks the whole part.
2. **Describe the replacement:** crop a render of the selected region's bounding box from three angles (front and the two most informative sides by projected area), and build a reference image of the *replacement* part: with Grok, `editXaiImage` on the front crop with the instruction plus "only this part, isolated on a plain background, same scale and viewpoint"; without Grok, the text-to-image ladder from the instruction plus the part's description.
3. **Generate the part:** one `/api/forge` image-mode job (normal allowance, normal lanes, no lane change) from that reference.
4. **Fit and replace:** `api/_lib/glb-region-replace.js` removes the selected faces, aligns the new part to the removed region's oriented bounding box (PCA axes, scale to fit, keep the original's up axis), joins it as its own node named `edited_<n>` (no CSG weld in slice one; the seam is covered by the part's own volume), keeps every untouched vertex identical, and writes the GLB.
5. **Save:** a new version through the lineage core with `instruction` and the replaced face count recorded.

Later slices (log what is left): CSG weld at the seam, texture blend at the seam, multi-region edits, a geometry-aware generator conditioned on the surrounding shape.

## Tasks

1. Step 0. If a slice exists, verify it and continue with the next unfinished item.
2. Test-first `tests/glb-region-replace.test.js` with meshes built in code: removing a face set keeps all other vertices byte-identical, the oriented-box fit puts a unit cube into a rotated, scaled target box within tolerance, the up axis is kept, the result validates with `gltf-validator` (a dependency), named node `edited_1`. Then `api/_lib/glb-region-replace.js`. Commit and push.
3. `api/forge-region-edit.js`: `POST { glb_url, face_ids | part_name, instruction }` answers `202 { job_id }`; `GET ?job=` advances: crops rendered, reference made, forge job submitted and polled, fit, store, lineage. Signed in, SSRF guard, allowance through `/api/forge` itself (forward the caller's credentials), refund on failure the way `api/forge-segment.js` does. `tests/api/forge-region-edit.test.js` stubs only renderer, xAI, `/api/forge` and storage.
4. `src/forge-region-edit.js`: the brush tool and panel on the result viewer (smallest hook in `src/forge.js`), with designed states: selecting, nothing selected (help text), working (real per-stage progress from the GET), done (before and after toggle, open the new version), failed (what failed, what to try). Keyboard: a "select whole part" mode reachable without a pointer. Phone: tap-to-pick parts only (brush is desktop), said in the UI.
5. MCP tool `regenerate_region { mesh_url, part_name | bbox, instruction }` in `api/_mcp3d/tools/studio.js` returning a job id for `generation_status`, with its test.
6. Browser proof on port 5022 with intercepted job answers (test-only), screenshots of each state. Then, budget permitting and only if the endpoint is live (owner deploy), the live proof.
7. Docs `docs/forge-region-edit.md`, a row in `docs/forge.md`, `data/changelog.json`, and a progress-log entry listing the remaining slices.

## Definition of done (first slice)

- `npx vitest run tests/glb-region-replace.test.js tests/api/forge-region-edit.test.js` passes, including the byte-identical untouched-vertex assertion.
- The panel works in the browser on port 5022 (screenshots for selecting, working, done, failed).
- `regenerate_region` is in the catalog test.
- The progress log lists the remaining slices.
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
| The segment worker is not reachable | Brush and connected-component selection run in the browser; named parts are used only when the GLB already has them. |
| The generated part is the wrong way round | The fit keeps the original's up axis and picks the forward axis by matching projected silhouettes from the front crop; add the failing case to the fit test. |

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
