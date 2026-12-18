# Studio M8: Finish OpenUSD both ways (USD in to GLB for agents, whole scenes out to USD), add VRM export for rigged avatars, and DAE import

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/033-studio-m8-usd-both-ways-vrm-export.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/033-studio-m8-usd-both-ways-vrm-export.md`.

**Priority:** P2. **Area:** mesh processing and formats. **Dev port:** 5033. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row M8 ("Format coverage: USD (USDA/USDC) import and export, VRM export, DAE import. Today: glTF, FBX, OBJ, STL, PLY, USDZ, 3MF; OpenUSD export work in `docs/openusd-export`. To do: finish USD both ways; add VRM export for rigged avatars", size M, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-033` (not a branch) and delete it (`git push threews :refs/wip/studio-033`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5033 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `033` (M8), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

## Forge protected lanes (binding)

Owner directive 2026-11-26; the full rule is `docs/ops/forge-protected-lanes.md`. **A Forge lane that is measurably working is never switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

- **Measure first:** `npm run forge:lanes` (reads `https://three.ws/api/nvidia/stats`). A lane with 20 or more finished jobs and 85% or better success in the last 7 days is protected.
- **Protected by name:** `trellis_selfhost`. Do not edit `workers/model-trellis/`, its entries in `api/_lib/forge-tiers.js` (`FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH`, the `FORGE_SELFHOST_PRIMARY` behavior), `SELFHOST_TRELLIS_QUALITY`, the body the API sends it, or how its job is polled.
- **Protected in position:** the keyless text-to-image rung in `api/_mcp3d/text-to-image.js`.
- **Allowed:** tests that pin current behavior, read-only metrics, a fallback placed behind a lane, and fixes before or after a lane that leave the request it receives unchanged for inputs that worked before.
- **A real bug inside a protected lane:** write the failing test and the fix, stop before committing that one fix, and ask the owner in the final message. Keep working on everything else.
- **Hosting facts (measured 2026-12-18 about 18:20 UTC; re-measure):** production is the Oracle server `three-ws-amd`. Google Cloud and Cloud Run are gone (billing closed 2026-12-10), so older docs and orders that say "Cloud Run" or "`npm run deploy:gcp:full`" are out of date on hosting. `/api/nvidia/stats` showed `trellis_nvcf` at 393 done and 109 failed in 7 days (78.3%) and `trellis_selfhost` at 0 jobs (no GPU host). `GET https://three.ws/api/forge?health=1` reported every editing worker (`remesh`, `lato2`, `stylize`, `segment`, `rembg`, `text2motion`, `rig`, `texture`) as `unconfigured`. The only workers re-homed on Oracle are CPU containers: the OpenUSD exporter (`https://usd.three.ws`, `deploy/oracle/usd-export.sh`, commit `41b57980`) and the multiplayer server.
- **Hot Forge files:** `api/forge.js`, `api/gpt-forge.js` (a deliberate clone of `api/forge.js`), `api/_lib/forge-tiers.js`, `src/forge.js`, `api/forge-remesh.js`. Prefer a new module plus a one-line call site.

**Live budget (binding):** **CPU only, no generations.** The OpenUSD worker is live in production at `https://usd.three.ws` (a CPU container on `three-ws-amd`, `deploy/oracle/usd-export.sh`, commit `41b57980` of 2026-12-18). You may call its read-only `GET /health`. Do not submit export jobs to production; run the worker locally (`workers/usd-export`, usd-core) for every test. Redeploying it is an owner step.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "M8 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
curl -s https://usd.three.ws/health; echo
git show --stat 41b57980 | head -20
grep -n "@app\.\(get\|post\)" workers/usd-export/main.py
ls src/usd/ api/usd/ api/_lib/usd-*.js api/_mcp3d/tools/openusd.js src/scene-studio/usd-import.js 2>&1
grep -n "name: '" api/_mcp3d/tools/openusd.js
grep -rn "VRMExporter\|exportVRM\|export_vrm\|\.vrm'" src/ api/ --include=*.js | head
ls character-studio/src/library/ | grep -i vrm
ls node_modules/three/examples/jsm/loaders/ | grep -i -E "collada|usd" 2>/dev/null
grep -n "dae\|Collada" src/scene-studio/vendor/js/Loader.js | head -5
npx vitest run tests/forge-export-usd.test.js tests/forge-openusd.test.js tests/mcp-export-openusd.test.js tests/vrm-loader.test.js 2>&1 | tail -5
```

## What is known (re-verify)

- **USD out (done for single Forge models):** `workers/usd-export` (usd-core 26.8; `POST /export`, `GET /tasks/{id}`, `GET /files/{task}/{path}`, `GET /health`; writes `usd`, `usda`, `usdz` and a `zip`, validated with `usdchecker` and NVIDIA's asset validator) builds a simulation-ready package from a GLB (collision hulls, rigid body, mass, semantic labels, UsdSkel). Shared logic `api/_lib/usd-export.js` (`startUsdExport`, `pollUsdExport`, `loadCreationForUsd`; reads `USD_EXPORT_KEY` before `GCP_RECONSTRUCTION_KEY`), HTTP `api/forge/export-usd.js`, MCP `export_openusd` in `api/_mcp3d/tools/openusd.js`, Forge menu row `src/forge-openusd.js`. Docs `docs/openusd-export.md` (its "Cloud Run" sentence is stale since 41b57980), evidence in `docs/openusd-export/`. Tests: `tests/forge-export-usd.test.js`, `tests/forge-openusd.test.js`, `tests/mcp-export-openusd.test.js`, worker `workers/usd-export/test_local_storage.py`.
- **USD in (browser only):** `src/usd/usd-loader.js` `openUsd(source)` reads USDA, USDC and USDZ; on pages without cross-origin isolation it runs a basic mode, and `/usd` (`pages/usd.html`, docs `docs/openusd-in-the-browser.md`) runs the full engine. Scene Studio imports through `src/scene-studio/usd-import.js` (`addUsdToScene`, `importUsdWithFeedback`). Validation: `api/usd/validate.js`, `api/_lib/usd-check.js`, `workers/usd-check`. Asset store: `api/_lib/asset-store/usd.js`. E2E: `tests/e2e/scene-studio-usd.spec.js`, `tests/e2e/usd-viewer.spec.js`, `tests/e2e/agent-3d-usd.spec.js`.
- **The gaps:** (a) an agent or API caller cannot turn a USD file into a GLB (no server import); (b) Scene Studio exports GLB and a USDZ AR bundle only, not a whole scene as USDA or USDC; (c) no VRM export anywhere in the product, although a VRM exporter is vendored with the character studio app (`character-studio/src/library/VRMExporter.js`, `VRMExporterv0.js`, `VRMRigMapMixamo.js`) and VRM loading exists (`src/game/vrm-loader.js`, `@pixiv/three-vrm` in `package.json`, tests `tests/vrm-loader.test.js`, `tests/vrm-real.test.js`); (d) DAE import: the remesh worker reads DAE through pycollada, but check whether the browser surfaces do.
- Skeleton naming across the site is normalized by `src/glb-canonicalize.js`; the humanoid bone map for VRM must come from there.

## Tasks

Ship each piece separately, pushed as it passes.

1. **VRM export for rigged avatars.** `src/formats/vrm-export.js`: take a rigged GLB scene (our canonical skeleton), map bones to VRM humanoid bones from `src/glb-canonicalize.js` names (fail with a specific message listing missing required bones), write VRM 1.0 (`VRMC_vrm`, `VRMC_springBone` left empty unless the avatar carries spring data, `VRMC_materials_mtoon` only when the source used MToon) with meta (name, author from the account display name, license fields the user picks: default "personal use only, no redistribution"). Reuse the vendored exporter's logic where its license allows (check `character-studio/LICENSE`), but the shipped module lives in `src/`. Round-trip test: export, reload with `@pixiv/three-vrm`, assert humanoid bones and expressions. Surface it as "Download VRM" wherever a rigged avatar can be downloaded today (find them: `grep -rn "download" src/avatar* src/forge-* | grep -i glb`), plus MCP tool `export_vrm { model_url, license? }` in `api/_mcp3d/tools/vrm.js` (Node, via `@gltf-transform` writing the VRM extensions, so no DOM is needed), registered in `api/_mcp3d/catalog.js`.
2. **USD in for agents.** Add `POST /import` to `workers/usd-export` (USDA, USDC or USDZ in, GLB out: meshes, transforms, `metersPerUnit` and `upAxis` applied, UsdPreviewSurface to glTF PBR, UsdSkel to glTF skins where present), with a pytest on `tests/fixtures/usd/layered.usda` and the worker USDZ fixtures in `tests/fixtures/usd/worker/`. API `POST /api/usd/import` (or an action on an existing USD route if one fits) in `api/_lib/usd-import.js` sharing `usdWorkerConfig`; MCP tool `import_openusd { usd_url } -> { glb_url, summary }` next to `export_openusd`.
3. **Whole scenes out to USD from Scene Studio.** Export menu "OpenUSD (.usda / .usdc / .usdz)": export the scene GLB with the editor's own exporter, send it to the worker's existing export path with a `scene` flag that keeps the hierarchy and names and skips per-object physics unless asked, and download the chosen file. Sibling module `src/scene-studio/usd-export.js`; never edit `vendor/**`.
4. **DAE import.** If Step 0 shows the browser surfaces cannot open `.dae`, add it to Scene Studio import through a sibling module (ColladaLoader if three r187 still ships it, otherwise convert through the remesh worker contract and say the worker is required), with a test fixture you license-check.
5. **Tests.** `tests/vrm-export.test.js`, `tests/usd-import-api.test.js` (worker boundary stubbed with recorded real responses from your local worker run), worker pytest for `/import`, `tests/e2e/scene-studio-usd-export.spec.js`.
6. **Docs:** `docs/openusd-export.md` (fix the Cloud Run sentence: the worker runs on Oracle at `usd.three.ws`; add scene export and import), `docs/openusd-in-the-browser.md`, a VRM section in the avatar docs you touch, `docs/mcp.md` (three tools), `workers/usd-export/README.md`, changelog entry, tick M8 when all four pieces ship.

## Definition of done

- `npx vitest run tests/vrm-export.test.js tests/usd-import-api.test.js tests/forge-export-usd.test.js tests/mcp-export-openusd.test.js tests/vrm-loader.test.js` passes.
- `cd workers/usd-export && python -m pytest` passes, including the new `/import` test, run against your local worker.
- A VRM exported from a real rigged public model opens in `@pixiv/three-vrm` with all required humanoid bones (listed in the report).
- Owner step listed: redeploy the worker with `deploy/oracle/usd-export.sh` and the site with `deploy/oracle/up.sh`.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-033*'` prints nothing.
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
| usd-core will not install on this disk | Build and run the worker container locally under `/tmp` (its `Dockerfile`), or a venv in `/tmp` with `--cache-dir /tmp/pip-cache`. |
| The vendored VRM exporter's license does not allow reuse | Write the exporter from the VRM 1.0 spec (`VRMC_vrm` schema on GitHub, MIT) yourself. |
| A model lacks bones VRM requires (hips, spine, head, limbs) | Refuse with the exact missing list; never invent bones. |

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
