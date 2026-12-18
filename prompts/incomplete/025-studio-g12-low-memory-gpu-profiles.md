# Low-memory GPU profiles for every self-hostable engine, picked automatically from the detected GPU

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/025-studio-g12-low-memory-gpu-profiles.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/025-studio-g12-low-memory-gpu-profiles.md`.

**Priority:** P2. **Area:** Self-hosting and node operators (G12). **Dev port:** 5025. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row G12 "Run on a smaller GPU". **Size:** S.

**What the person gets:** someone with an 8, 12 or 16 GB card (a self-hoster running our engine containers, a node operator, or a Forge Desktop user) can run each three.ws engine that fits, with a documented profile per engine and VRAM class (precision, resolution, steps, offloading, batch), and the worker picks the right profile by itself from the GPU it finds, says which it picked in `/health`, and refuses honestly ("needs 24 GB, this GPU has 12") when nothing fits. Today only one engine has a low-VRAM switch and nothing picks it.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/025-studio-g12-low-memory-gpu-profiles` (not a branch); delete that ref (`git push threews :refs/wip/025-studio-g12-low-memory-gpu-profiles`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-025-studio-g12-low-memory-gpu-profiles`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5025 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/025-studio-g12-low-memory-gpu-profiles.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

For this order that means: **`workers/model-trellis/` is not edited at all** (protected by name). Its profile row in the doc is written from reading its code and README, and its auto-pick is applied outside the worker (documented env values the operator sets), never by changing the worker.

## Live budget

Zero generations and zero GPU spend: there is no GPU on this machine or on production. Every profile is proven by unit tests of the pick logic with recorded `nvidia-smi` outputs, and by reading each engine's code. Measured VRAM numbers come from the engines' own READMEs and logs in the repo, each cited; numbers you could not find are marked "not measured" in the table, never estimated as fact.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls workers/gpu_profile.py docs/self-host-gpu-profiles.md tests/gpu-profile.test.js 2>&1
grep -rnoE "os\.environ\.get\(['\"][A-Z_]*(VRAM|OFFLOAD|LOW|FP16|HALF|DTYPE)[A-Z_]*['\"]" workers --include=*.py | sort -u
grep -rn "vram\|VRAM" workers/*/README.md | head -40
sed -n 1,40p scripts/check-vendored-workers.mjs
grep -n "G12" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **Engines that can run on a self-hosted GPU:** the `workers/model-*` containers (TRELLIS, TRELLIS.2, Hunyuan3D 2.1, TripoSG, TripoSR, TripoSplat, Pixal3D, PartCrafter, HoloPart, AniGen, LATO.2, LHM, SAM 3D Body and Objects, text2motion, Kimodo, video2motion, video2scene, panodepth, pano2splat, Cosmos, Phi, Florence-2, image), the editing workers (`texture`, `texture-ultratex`, `remesh`, `rig`, `segment`, `stylize`, `rembg`) and `workers/modly` (Modly in the cloud). Desktop: `apps/forge-desktop` (Modly-based; `apps/forge-desktop/api/routers/model.py` manages models, `apps/forge-desktop/api/routers/extensions.py` detects NVIDIA GPUs with `_detect_nvidia_gpu`, `apps/forge-desktop/src/shared/components/ui/vramFit.ts` shows Fits, Tight or Won't fit from a model's estimated footprint). Node operators: `packages/node-operator` (`packages/node-operator/src/inference.js` `hasNvidiaDriver`, `deviceCandidates`; embeddings proof workload today).
- **Only one engine has a low-VRAM switch today:** `workers/model-pixal3d` reads `LOW_VRAM` (`main.py` around line 163, `mv_adapter_fill.py` around line 35). Several workers recycle themselves on memory growth (`instance_health.py`: `MEMORY_RECYCLE_FRACTION`, `VRAM_RECYCLE_FRACTION`). `workers/model-sam3d-objects` README: needs a 32 GB+ GPU (an L4 with 24 GB cannot hold it).
- **Shared Python is vendored byte-identical per worker** (each Docker build context is its own directory): add a new shared file to `VENDORED` in `scripts/check-vendored-workers.mjs` and copy it into every worker that uses it; `npm run check:vendored` fails on divergence.

## Design (decided)

- `gpu_profile.py` (vendored): `detect_gpu()` (parses `nvidia-smi --query-gpu=name,memory.total,compute_cap --format=csv,noheader,nounits`, falls back to `torch.cuda.get_device_properties` when importable, returns `None` on CPU) and `pick_profile(engine_profiles, gpu, override=os.environ.get("GPU_PROFILE"))` returning the largest profile whose `min_vram_gb` fits, or a typed refusal naming what is needed. `GPU_PROFILE=<name>` always wins.
- Each engine that has real knobs declares its profiles in its own `profiles.py` (or a dict in `main.py` when tiny): `name`, `min_vram_gb`, the settings it changes (dtype, resolution, sampler steps, CPU offload of a sub-model, texture size, max concurrent jobs = 1), the expected quality cost in one plain line, and the source of each number. Start with the engines whose code already exposes the knobs; for an engine with no knob, the profile table lists only its minimum and says "no low-memory mode".
- `/health` (each worker's existing health route) reports `gpu` and `profile`. A job refused for memory answers with a typed `insufficient_vram` error the API maps to a designed message.
- Forge Desktop: `vramFit.ts` reads the same per-engine minimums (export the table as JSON beside the doc, consumed by both), so the desktop badge and the server pick agree.
- The doc `docs/self-host-gpu-profiles.md`: one table, engines by VRAM class (8, 12, 16, 24, 48 GB), with sources.

## Tasks

1. Step 0.
2. Test-first `workers/<first engine>/test_gpu_profile.py` (pytest, vendored with the module) on recorded `nvidia-smi` lines for an RTX 3060 12 GB, RTX 4060 8 GB, RTX 4080 16 GB, L4 24 GB, A100 80 GB, no GPU, and a malformed line; override wins; refusal names the need. Then `gpu_profile.py`, vendored, `check-vendored-workers.mjs` updated. Commit and push.
3. Profiles for each engine with real knobs (Pixal3D first, then Hunyuan3D 2.1, TripoSG, TRELLIS.2, texture, video2scene and any other whose code has a dtype, resolution or offload setting), each with a test that the picked profile changes exactly the declared settings. Never `workers/model-trellis/`: its row documents the existing settings and the minimum read from its README.
4. Health and refusal wiring per engine, plus the API mapping of `insufficient_vram` to a designed message (lane failures are worded in `api/_lib/forge-public-error.js` and `api/_lib/provider-job-error.js` on the server and `src/forge-errors.js` on the page; read them first).
5. `data/gpu-profiles.json` (the shared table) and the Forge Desktop badge reading it (`apps/forge-desktop`, with its own test style `vramFit.test.mjs`).
6. `docs/self-host-gpu-profiles.md`, links from `docs/inference-node-operator.md`, `docs/modly.md` and each touched worker README; `data/changelog.json`.

## Definition of done

- `python -m pytest workers/*/test_gpu_profile.py` passes (or each worker's pytest, if they cannot run together), and `npm run check:vendored` passes.
- The doc table covers every engine listed above with a source or "not measured" in every cell.
- `apps/forge-desktop` test for the badge passes (`node --test apps/forge-desktop/src/shared/components/ui/vramFit.test.mjs` or that package's runner; read its `package.json`).
- No commit touches `workers/model-trellis/` (`git show --stat`).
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
| No GPU to measure on | Expected. Cite repo sources, mark the rest "not measured", and add one owner-optional line: the command that measures a profile on a real card (`nvidia-smi --query-gpu=memory.used --format=csv -l 1` during one job). |
| An engine's upstream library has no low-memory mode | Its row says so; do not invent one. |
| pytest is not installed | `python3 -m pip install --user pytest` in a venv under `/tmp`; never system-wide. |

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
