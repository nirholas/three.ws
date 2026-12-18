# Run the multi-view and Forge API test suites on a full install, fix this campaign's red tests, report the rest

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/021-studio-grok-forge-suites-full-install.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/021-studio-grok-forge-suites-full-install.md`.

**Priority:** P1. **Area:** Forge tests (Grok build queue). **Dev port:** 5021. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` section "Grok build queue (2026-12-18)", item "Run `tests/forge-multi-view-fail-open.test.js` and the `tests/api/forge-*` suites on a host with a full `npm ci`". **Size:** S.

**Why:** the Grok work in `api/_lib/xai-image.js` (6de32f7, Grok Imagine image editing) and `api/_mcp3d/text-to-image.js` (c593d3b, Grok-painted turnaround views) was proven only by its own new tests, because the host that wrote it had no disk for a full `npm ci`. The suites that exercise the whole multi-view path (`tests/forge-multi-view-fail-open.test.js`) and the 107 Forge handler suites under `tests/api/forge-*.test.js` were never run against it. This order runs them on a full install, fixes every red test caused by this campaign's code (test-first, the test is already there), and reports every other red with evidence.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/021-studio-grok-forge-suites-full-install` (not a branch); delete that ref (`git push threews :refs/wip/021-studio-grok-forge-suites-full-install`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-021-studio-grok-forge-suites-full-install`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5021 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/021-studio-grok-forge-suites-full-install.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

## Live budget

Zero generations, zero live xAI calls, zero edit-tool calls. This order runs tests only. The only network calls allowed are `git`, `npm ci`, and the free read-only endpoints in Step 0.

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
# Are the Grok commits on main and in the live build?
git merge-base --is-ancestor c593d3b HEAD && echo "c593d3b on main"
git merge-base --is-ancestor 6de32f7 HEAD && echo "6de32f7 on main"
LIVE=$(curl -s https://three.ws/api/version | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).commit||""))')
git cat-file -e "$LIVE^{commit}" 2>/dev/null && { git merge-base --is-ancestor c593d3b "$LIVE" && echo "c593d3b is LIVE" || echo "c593d3b NOT live"; } || echo "live commit $LIVE not in this clone (shallow?): git fetch --unshallow or use gh api compare"
ls tests/api/forge-*.test.js | wc -l
tail -30 prompts/finish/_context/studio-PROGRESS.md   # did an earlier run of this order record results?
```

The full install is the point of this order. Do it in `/tmp` whatever `/home` shows, so the run is clean and repeatable:

```bash
rm -rf /tmp/three-ws-studio-021 && git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-studio-021
cd /tmp/three-ws-studio-021 && git config user.name nirholas && git config user.email 22895867+nirholas@users.noreply.github.com
node -v && npm -v   # record both; the repo's engines field says which Node it expects
npm ci --cache /tmp/npm-cache 2>&1 | tail -20
```

## What is known (re-verify)

- Measured while writing (2026-12-18 18:25 UTC): production runs `6c04cf10c` (built 2026-12-18 08:40 UTC), which already contains both c593d3b and 6de32f7 (GitHub compare: live is 57 and 60 commits ahead of them). The roadmap line "undeployed" was true when written and is stale now: re-check with the Step 0 commands.
- c593d3b touched `api/_mcp3d/text-to-image.js` (`grokTurnaroundView`, `turnaroundPainter`, `synthesizeTurnaroundViews`), `data/changelog.json`, `docs/grok-sdk.md`, and added `tests/forge-turnaround-xai.test.js`. 6de32f7 touched `api/_lib/chat-models.js`, `api/_lib/xai-image.js` (`editXaiImage`, `XAI_IMAGE_EDIT_MAX_SOURCES = 5`) and `tests/xai-image.test.js`.
- `tests/forge-multi-view-fail-open.test.js` drives `api/_lib/forge-views.js` with real image bytes made by `sharp`, then the real `api/forge.js` handler with only the gcp worker call, the image painter and the byte fetch stubbed. It mocks DNS through `tests/api/_helpers/reserved-dns.js`.
- `tests/api/` holds 107 `forge-*.test.js` files on 2026-12-18 (`ls tests/api/forge-*.test.js | wc -l`), including `forge-protected-lanes.test.js`, `forge-multiview-photo.test.js`, `forge-trellis-selfhost.test.js`, `forge-lane-routing.test.js`, `forge-tiers.test.js` and `forge-free-first.test.js`.
- "This campaign's code" means: `api/_lib/xai-image.js`, the turnaround painter in `api/_mcp3d/text-to-image.js`, `api/_lib/forge-views.js` where it handles painted views, `api/_lib/xai-video.js`, and any file a `studio-` order has committed (find them with `git log --oneline --grep='studio' -- api src tests | head -40` and the entries in `prompts/finish/_context/studio-PROGRESS.md`).

## Tasks

1. **Run the named suites** in the `/tmp` clone, each with its full output saved to your scratchpad (`SCRATCH=<your session scratchpad directory>`):
   ```bash
   npx vitest run tests/forge-multi-view-fail-open.test.js tests/forge-turnaround-xai.test.js tests/xai-image.test.js 2>&1 | tee $SCRATCH/multiview.log | tail -30
   npx vitest run tests/api/forge- 2>&1 | tee $SCRATCH/forge-api.log | tail -60
   ```
   (`vitest run <filter>` matches by path substring, so `tests/api/forge-` runs all 107.) Record the totals: files, tests, passed, failed, skipped, duration.
2. **Triage every failure.** For each failing test write one line: file, test name, the assertion message, and the cause class: (a) this campaign's code is wrong, (b) the test is stale against an intentional change elsewhere, (c) environment (missing native module, network, timezone, a secret the test expects), (d) a real product bug outside this campaign. Reproduce each in isolation (`npx vitest run <file> -t '<name>'`) before classifying; a failure that only happens in the full run is an isolation bug, class (b) or (c).
3. **Fix class (a)** test-first. The red test already exists: confirm it fails for the reason its assertion states, fix the product code with the smallest diff, re-run the file, commit test-adjacent changes with the fix, push. Never change a protected lane's request (see the protected-lanes section): if the fix would, write it, stop before committing that one fix, and ask in the final message.
4. **Class (b)** where the stale test covers this campaign's code: update the test to the intended behavior, citing the commit that changed it in the commit message. Elsewhere: report only.
5. **Class (c):** fix the environment for this run (install the missing system library, set the env var the test's own `beforeAll` documents) and re-run. If it cannot be fixed on this host, report the exact error.
6. **Class (d):** report under "Found, not fixed" with file, test and evidence. Do not widen the work.
7. Re-run both commands at the end and save the final totals. Then the full unit run once, `npx vitest run 2>&1 | tail -40`, and record its totals as context (not a gate).
8. Write the results into the doc that owns the claim: add a dated "Verified on a full install" line with the totals to `docs/grok-sdk.md` where c593d3b's paragraph is (re-read it first; one small anchored edit). No changelog entry unless you changed product behavior.

## Definition of done

- `$SCRATCH/multiview.log` and `$SCRATCH/forge-api.log` exist with first-run and final-run totals, and the report quotes both.
- Every failing test from the first run is classified (a) to (d) in the report.
- Every class (a) failure passes now: `npx vitest run <its file>` green, with the fixing commit named.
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
| `npm ci` runs out of space in `/tmp` | `df -h /tmp`; delete only your own `/tmp/three-ws-studio-021` and `/tmp/npm-cache`, retry once. Still short: report the exact free space and the step that failed. |
| A native module (`sharp`, `canvas`, `gl`) fails to build | Read its install log, install the system package it names if you have rights, retry. Otherwise run the suites that do not import it and report which could not run. |
| A test needs a live secret or network | That is class (c). Never add a real key. Report it. |
| The whole run takes over 20 minutes | Run `tests/api/forge-` in four slices by first letter, save each log. |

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
