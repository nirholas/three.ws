# Multi-view image step: one image in, consistent turnaround views out, as a workflow node and an MCP tool that feeds image-to-3D

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/029-studio-p7-multi-view-node.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/029-studio-p7-multi-view-node.md`.

**Priority:** P2. **Area:** Forge Workflows and 3D Studio MCP (P7). **Dev port:** 5029. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P7 "Multi-view image step", plus the Grok build-queue item "P7 Turnaround views: Grok image edit paints side and back views before multi-view reconstruction (c593d3b)". **Size:** M.

**What the person and the agent get:** a **Turnaround views** node in `/forge/workflows` (image in, a set of views out: front, left, right, back) and an MCP tool `make_turnaround_views` that does the same. The views are painted to keep the exact same subject, each is vetted before it is returned, and the set plugs straight into Generate 3D or `image_to_3d` (which already fuse up to 4 views), so the back of an object is reconstructed from a picture of the back instead of a guess.

**This order starts by measuring what c593d3b already covers and builds only what the row still lacks.** c593d3b gave the in-pipeline painter a Grok fallback; it did not create a node, a tool or an endpoint.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/029-studio-p7-multi-view-node` (not a branch); delete that ref (`git push threews :refs/wip/029-studio-p7-multi-view-node`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-029-studio-p7-multi-view-node`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5029 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/029-studio-p7-multi-view-node.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5029 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero 3D generations. At most 2 live turnaround calls (each paints up to 3 views) and only if the deployed build has the endpoint and a painter is configured; otherwise none, and the proof is tests plus the no-key path.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

## Step 0: measure what c593d3b covers, then what exists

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
git merge-base --is-ancestor c593d3b HEAD && echo "c593d3b on main"
LIVE=$(curl -s https://three.ws/api/version | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).commit||""))'); echo "live $LIVE"
gh api "repos/nirholas/three.ws/compare/c593d3b...$LIVE" --jq '"c593d3b vs live: " + .status + " (behind_by=" + (.behind_by|tostring) + ")"'   # behind_by=0 means c593d3b is live
npx vitest run tests/forge-turnaround-xai.test.js tests/forge-multi-view-fail-open.test.js 2>&1 | tail -6
grep -n "export function laneWantsTurnaroundViews" -A 3 api/_lib/forge-views.js
grep -n "TURNAROUND_VIEW_INSTRUCTIONS\|export async function synthesizeTurnaroundViews" api/_mcp3d/text-to-image.js
ls api/forge-views.js api/forge-turnaround.js tests/api/forge-turnaround.test.js 2>&1
grep -rn "make_turnaround_views\|turnaround" api/_mcp3d/tools src/forge-workflows --include=*.js | head
npm run forge:lanes 2>&1 | grep -E "trellis_selfhost"
grep -n "P7" prompts/finish/_context/studio-PROGRESS.md
```

Write a short "c593d3b coverage" paragraph into your report from that output: which lanes and tiers get painted views, which painter serves today, whether it is live, and how many production jobs could have used it in the last 7 days.

## What is known (re-verify)

- **c593d3b covers (checked 2026-12-18):** inside the Forge job, `synthesizeTurnaroundViews(primaryImageUrl, { count = 2 })` in `api/_mcp3d/text-to-image.js` paints a left side view and a back view with a fixed identity-preserving instruction (`TURNAROUND_VIEW_INSTRUCTIONS`), through the Vertex edit lane when configured, else Grok Imagine editing (`grokTurnaroundView`, first when `FORGE_REF_IMAGE_PROVIDER=xai`), transcoding non-JPEG/PNG to PNG. `api/_lib/forge-views.js` `extendWithTurnaroundViews` calls it only when `laneWantsTurnaroundViews(backendId, tierId)` is true, which is **only `trellis_selfhost` at tiers other than draft**, with one view in, a 30 s budget (`FORGE_VIEWS_BUDGET_MS`) and vetting (`vetViews`, `judgeView`: a view that shows a different subject or is blank is dropped). Tests: `tests/forge-turnaround-xai.test.js` (5 cases), `tests/forge-multi-view-fail-open.test.js`.
- **So the row still lacks:** a standalone step (no endpoint, no node, no MCP tool), any use outside `trellis_selfhost` (which had 0 jobs in the 7 days to 2026-12-18 because its GPU host went with Google Cloud, so in practice the painter ran for nobody), a right view (only left and back), and a way for a person to see and choose the views before reconstruction.
- **Consumers that already take several views:** MCP `image_to_3d` accepts `image_urls` with 2 to 4 views (`api/_mcp3d/tools/studio.js`, around line 873), `/api/forge` photo mode takes up to six, and `backendAcceptsInlineViews` in `api/_lib/forge-tiers.js` says which lanes fuse them (`provider === 'gcp'`). `narrowToSingleView` in `api/forge.js` hands a one-view lane only the front and says so.
- **Workflow ports** are single-valued `image | text | mesh` (`PORT_TYPES` in `src/forge-workflows/graph.js`); Generate 3D has one `image` input today.

## Design (decided)

- Endpoint `api/forge-turnaround.js`: `POST { image_url, views?: ['left','right','back'] }` (signed in, SSRF guard, a small rate limit) runs a generalised `synthesizeTurnaroundViews` (add a right-view instruction to `TURNAROUND_VIEW_INSTRUCTIONS` and a `views` option, keeping the default call `{ count = 2 }` byte-for-byte the same so the in-pipeline behavior does not change), vets the results with `vetViews`, and answers `200 { views: [{ label, image_url }], dropped: [{ label, reason }], painter }` or `503 { error: 'turnaround_unavailable' }` when no painter is configured.
- MCP tool `make_turnaround_views` (paid catalog in `api/_mcp3d/tools/`, and the free studio if its tool list takes it; update the count pin in `tests/mcp-studio.test.js` if so), whose description tells the agent to pass the result plus the original to `image_to_3d` as `image_urls`.
- Workflow: a new port type `images` (an ordered list of labelled images) with one coercion rule: an `image` output may connect to an `images` input (a list of one). A **Turnaround views** node (image in, images out; settings: which views) and Generate 3D's image input accepting `images` (its executor sends `image_urls`). The card shows the views as a strip with each one removable before the next step runs (a removed view is not sent). `parseWorkflow` and `preflight` learn the new type with tests; older files load unchanged.
- No change to `laneWantsTurnaroundViews` or to what `trellis_selfhost` receives (protected). Widening the in-pipeline painter to other lanes is a protected-lane decision for the owner: put it in the report as a recommendation with the evidence, do not do it.

## Tasks

1. Step 0 and the coverage paragraph.
2. Test-first `tests/api/forge-turnaround.test.js`: the default `synthesizeTurnaroundViews` call unchanged (same instructions, same count, same order, compared to a snapshot taken at Step 0), the `views` option paints exactly the asked labels, vetting drops a blank view with its reason, 503 when no painter, SSRF refusal, rate limit. Then the endpoint and the small `text-to-image.js` change. Run `tests/forge-turnaround-xai.test.js`, `tests/forge-multi-view-fail-open.test.js` and `tests/api/forge-protected-lanes.test.js`: all green. Commit and push.
3. The MCP tool with its test.
4. The `images` port type, the node, Generate 3D's list input, the view strip with remove, with tests in `tests/forge-workflows-graph.test.js` and a new `tests/forge-workflows-turnaround.test.js`. A template "Photo to 3D with painted back": Image, Turnaround views, Generate 3D, Preview.
5. Browser proof on port 5029 with intercepted painter answers built from real images (test-only): the strip, removing a view, the Generate 3D request carrying `image_urls` (from the network log), screenshots, phone step list.
6. No-key proof of the Grok painter: recorded shape test plus the documented 401 from a live keyless call to the xAI image edit endpoint. Write the one command that proves the endpoint live into `docs/forge-workflows.md`.
7. Docs: node table, MCP tool doc, `docs/forge-pipeline.md` (or wherever the views step is documented; find it with `grep -rln "turnaround" docs | head`), `data/changelog.json`. Update the Grok build-queue line in `docs/3d-studio-roadmap.md` for P7 only if needed to stay true (one line).

## Definition of done

- The c593d3b coverage paragraph is in the report.
- `npx vitest run tests/api/forge-turnaround.test.js tests/forge-turnaround-xai.test.js tests/forge-multi-view-fail-open.test.js tests/forge-workflows-graph.test.js tests/forge-workflows-turnaround.test.js` passes, including the unchanged-default snapshot.
- `make_turnaround_views` is in the catalog test.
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
| Neither Vertex nor Grok is configured | Expected (the xAI key is held on purpose). The endpoint answers its designed 503, the node says which painter it needs, tests prove the paths. Never list the key. |
| A painted view changes the subject | `vetViews` drops it; the card shows which and why. Do not loosen the vetting thresholds in this order. |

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
