# Report which PBR maps every Forge model really has, show each map on the model page, and add PBR to Standard where a lane can paint it

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/004-studio-g4-pbr-maps-per-lane.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/004-studio-g4-pbr-maps-per-lane.md`.

**Priority:** P1. **Area:** Forge output quality (G4 full PBR). **Dev port:** 5004. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G4 "Full PBR output on every quality tier". **Size:** M.

**What the person gets:** every finished Forge job, through the page, the API and MCP, says which maps the model carries (base color, metallic-roughness, normal, occlusion, emissive, plus extension layers) and where each came from: painted by the engine, or derived by three.ws from the base color. On `/m/<id>`, a **Maps** panel shows each map flat and on the model (isolate one channel at a time), so a creator can see what they got before they export. Where an open lane can paint real PBR at the Standard tier, Standard gets it.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/004-studio-g4-pbr-maps-per-lane` (not a branch); delete that ref (`git push threews :refs/wip/004-studio-g4-pbr-maps-per-lane`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-004-studio-g4-pbr-maps-per-lane`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5004 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/004-studio-g4-pbr-maps-per-lane.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5004 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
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
grep -n "pbr_maps\|pbrMaps\|maps_report" -r api src --include=*.js | head
ls src/model-maps-panel.js api/_lib/glb-map-report.js tests/glb-map-report.test.js 2>&1
grep -n "TIER_DERIVED_SIZE\|export async function derivePbrChannels" api/_lib/glb-pbr-derive.js
grep -n "derivePbr" api/forge.js | head
# Inspect real outputs: which maps do finished public models carry today?
curl -s https://three.ws/api/forged | head -c 1200; echo
tail -30 prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **Every Forge output already goes through material completion.** `api/_lib/forge-store.js` `scoreAndCompress(...)` runs `derivePbrChannels` from `api/_lib/glb-pbr-derive.js` when `derivePbr` is true, which `api/forge.js` passes on every lane (`derivePbr: opts?.derivePbr !== false`, around lines 721, 1000, 2002, 3748). It derives a tangent-space normal map from albedo luminance, packs occlusion, roughness and metallic into one texture, and writes the material class's measured extension layer (`KHR_materials_transmission`, `_clearcoat`, `_sheen`, `_specular`). `TIER_DERIVED_SIZE` is `{ draft: 1024, standard: 2048, high: 4096 }`. It returns `{ changed, materialsCreated, normalsFilled, mimeTypesFixed, materials }`, kept as `durable.pbr` in `forge-store.js`, but **the job result never exposes it**: `api/forge.js` puts `quality: durable.quality` in the response (around lines 778, 1060, 3788) and nothing about maps. No migration stores it either.
- So "PBR on the high tier" in the roadmap row undersells what is there (derived maps on every tier) and oversells it (engine-painted PBR exists only where a lane paints it). Measure, then say it correctly.
- **Lanes that paint real PBR:** `workers/model-hunyuan3d` with Hunyuan3D-2.1 (`app21.py`, README: "PBR: baseColor + metallicRoughness + normal") through its `hy3dpaint` pass; check the others' READMEs (`workers/model-trellis2`, `workers/model-pixal3d`, `workers/model-triposg`). The TRELLIS lanes bake a single baseColor atlas (header of `glb-pbr-derive.js`). `trellis_selfhost` is protected: its request and quality settings do not change in this order.
- **Model page:** `/m/<uuid>` serves `pages/model.html` with `src/model-page.js`, which renders a `<model-viewer>` (around line 194). Model-viewer exposes the scene's materials through `model.materials` (`pbrMetallicRoughness.baseColorTexture`, `metallicRoughnessTexture`, `normalTexture`, `occlusionTexture`, `emissiveTexture`), which is enough to isolate one channel without a second renderer.

## Tasks

1. **Measure first.** Write `scripts/forge-pbr-census.mjs` that takes model URLs from `GET /api/forged` (at least 30, across every backend it names), reads each GLB with `@gltf-transform/core` (decode meshopt and Draco with the decoders the repo already uses), and prints per backend and tier: which texture slots are filled, their sizes, which extensions are present, and whether the maps look derived (the derive pass's signature: a packed ORM texture plus a normal map sized per `TIER_DERIVED_SIZE`; read the derive code for any marker it writes into `extras`, and if there is none, add one in task 2). Save the table to `docs/forge-pbr.md` as the dated measurement. Commit and push.
2. **Report, test-first.** `tests/glb-map-report.test.js` with GLBs built in code: albedo only, derived set, a full engine-painted set, extension layers, KTX2 or WebP textures. Then `api/_lib/glb-map-report.js` `reportMaps(buf) -> { materials: [{ name, maps: { base_color, metallic_roughness, normal, occlusion, emissive }, extensions: [], source: { <map>: 'engine'|'derived' } }], summary: { full_pbr: bool, derived: bool } }`. The derive pass marks what it created (`extras.threews_derived: ['normal','orm']` on the material, written in `glb-pbr-derive.js`), so source attribution is exact rather than guessed; add that marker with a test.
3. **Expose it.** `forge-store.js` computes `reportMaps` on the final buffer it already holds (no second download) and the job result carries `maps` beside `quality`. Do it in a new helper called from the existing return points with one-line edits; check `api/gpt-forge.js` (the ChatGPT twin) for the same response and add it there too. The MCP `generation_status` result in `api/_mcp3d/tools/studio.js` gains `maps`. Pin the field in an API test next to `tests/api/forge-finalize-coverage.test.js`. Commit and push.
4. **Maps panel on `/m/<id>`.** `src/model-maps-panel.js`, mounted by `src/model-page.js` with the smallest edit: lists each material's maps with thumbnails (drawn from the textures model-viewer already loaded), a channel isolate toggle (Base color, Roughness, Metallic, Normal, Occlusion, Lit) that swaps material inputs in place and restores them exactly, and the source label ("painted by the engine" or "derived by three.ws from the base color"). Works for older models with no `maps` field by reading the GLB itself. Designed empty state for an untextured model. Keyboard, focus states, phone width, no console errors. Browser proof on port 5004 against three public models (one engine-PBR if the census found one, one derived, one untextured): screenshots of every channel.
5. **PBR on Standard.** From the census and the worker READMEs, list each lane that can paint PBR and what it costs in time at Standard. For an open (unprotected) lane whose worker supports a PBR paint pass, enable it at Standard in that lane's own request options, test-first (`tests/api/forge-tiers.test.js` or the lane's own suite). Never change `trellis_selfhost`, its quality settings or its request. If no open lane can serve PBR today (no GPU host), write the change behind the lane's existing config so it applies when the lane is configured, and say in the report that it is dark until then.
6. Docs: `docs/forge-pbr.md` (the census, what `maps` means, the panel), `docs/forge.md` result fields, MCP tool doc, `data/changelog.json`.

## Definition of done

- `docs/forge-pbr.md` holds a dated census table of at least 30 public models by backend and tier.
- `npx vitest run tests/glb-map-report.test.js` and the API test pinning `maps` pass.
- A GET of a finished job on your dev server's API (or the handler test) shows `maps`.
- `/m/<id>` on port 5004 shows the Maps panel with every channel isolated (screenshots), and restores the original look.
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
| A public model will not decode (KTX2, Draco) in the census | Use the decoders the repo already ships (`grep -rn "KHRONOS\|MeshoptDecoder\|draco3dgltf" api/_lib | head`); count anything still unreadable as "unreadable" in the table, never drop it silently. |
| The only PBR-capable lane is down | Ship the Standard change dark behind its config, prove it with the lane's request test, say so. |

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
