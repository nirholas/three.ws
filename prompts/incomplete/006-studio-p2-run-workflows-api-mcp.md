# Run a saved Forge workflow headless by id, from the API and from MCP, so an agent (Grok included) runs a whole pipeline in one call

**Status (2026-12-19):** built, tested and pushed (see studio-PROGRESS.md, order 006). One owner step left: the production deploy with the two forge_workflows migrations applied, when the owner decides; internal testing only until then.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/006-studio-p2-run-workflows-api-mcp.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/006-studio-p2-run-workflows-api-mcp.md`.

**Priority:** P1. **Area:** Forge Workflows (P2, covers A5). **Dev port:** 5006. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` rows P2 "Run a saved workflow headless by id" and A5 "Agent runs whole pipelines", plus the Grok build-queue item "P2 Run saved workflows by API and MCP (`run_workflow`), so Grok can run whole pipelines over remote MCP". **Size:** M.

**What the person and the agent get:** a workflow built on `/forge/workflows` can be saved to the account and run later without the browser: `POST /api/workflows/<id>/run` with inputs (a prompt, image links, a GLB link) returns a run id; `GET /api/workflows/runs/<run_id>` shows each step's state and, at the end, every output (GLB links, exports). The same is exposed as MCP tools `run_workflow`, `workflow_run_status` and `list_workflows` on the 3D Studio servers, including `https://three.ws/api/mcp-grok`, so Grok (or any MCP client) can run a whole pipeline over remote MCP in one tool call and collect the result. The server runs the same graph model, preflight and runner the page uses, so a graph behaves the same in both places.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/006-studio-p2-run-workflows-api-mcp` (not a branch); delete that ref (`git push threews :refs/wip/006-studio-p2-run-workflows-api-mcp`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-006-studio-p2-run-workflows-api-mcp`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5006 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/006-studio-p2-run-workflows-api-mcp.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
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

- **Production** is Forge at `https://three.ws/forge`, served from `three-ws-amd`. An API change is proven by its tests; a page change in a real browser on your dev server (`npx vite --port 5006 --strictPort`, which proxies `/api` to production by default through `DEV_API_PROXY` in `vite.config.js`).
- **The QA account** is `AUDIT_EMAIL` / `AUDIT_PASSWORD` in `.env`; its Playwright storage state is `.auth/audit-state.json` (gitignored, created by `npm run audit:web:login`). Never run `npm run audit:web:provision` when `.env` already holds the pair. Cookie for curl:

```bash
COOKIE=$(node -e 'const s=require("./.auth/audit-state.json");process.stdout.write(s.cookies.filter(c=>c.domain.includes("three.ws")).map(c=>c.name+"="+c.value).join("; "))')
curl -s https://three.ws/api/auth/me -H "cookie: $COOKIE" | head -c 300
```

- **Headless browser:** Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` so WebGL works; record console errors, page errors and every `/api/` response with its status.
- **Handler tests** import the handler or module directly under vitest and stub only the network boundary (`tests/api/forge-nim-cooldown.test.js` and `tests/text-to-image-fallbacks.test.js` show the pattern). One file: `npx vitest run <file>`.
- **Free, read-only endpoints:** `/api/forge?health=1`, `/api/forge?catalog=1`, `/api/nvidia/stats`, `/api/forged` (public feed of finished models: use these as inputs instead of generating), `/api/version`.
- **Live generation budget (binding): zero new generations. Prove the runner with graphs whose steps need no generation (Load 3D from a public `/api/forged` GLB, then Remesh or Stylize, then Export), which cost edit calls only: at most 4 in total.** Never retry a throttled request before the wait it states. Tools that edit a finished model share one hourly bucket for the QA account across every session: spend at most 4 such calls. Never pay for anything (a paid tier, an x402 call): stop-and-ask.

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
ls api/_lib/migrations | grep -i workflow; ls api/workflows.js api/workflows api/_lib/forge-workflows-store.js api/_lib/workflow-runner 2>&1
grep -rn "run_workflow\|workflow_run_status\|list_workflows" api --include=*.js | head
grep -n '"/api/workflows' vercel.json | head
npx vitest run tests/forge-workflows-graph.test.js tests/forge-workflows-runner.test.js 2>&1 | tail -4
tail -30 prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **The page:** `/forge/workflows` (`pages/forge-workflows.html`, `src/forge-workflows/`), documented in `docs/forge-workflows.md`. Graph file format `kind: "three.ws/forge-workflow"`, `version: 1` (`WORKFLOW_KIND`, `WORKFLOW_VERSION` in `graph.js`). Saving is browser-only today: `localStorage` key `forge-workflows:v1:current`, plus JSON import and export. No table, no endpoint (checked 2026-12-18: no `workflow` migration among the 716 in `api/_lib/migrations/`).
- **Reusable and DOM-free:** `src/forge-workflows/graph.js` (`parseWorkflow`, `preflight`, `buildPlan`, `topoSort`, `stepSignature`, `serializeWorkflow`) and `src/forge-workflows/runner.js` (`createRunner({ types, executors, onChange, wait })`, `StepError`, `STEP_STATES`, `AUTO_RETRY_MAX_SECONDS = 180`) import only each other and `src/forge-tool-availability.js`; `node-types.js` (`NODE_TYPES`) also imports `api/_lib/gameready-presets.js`. **Not reusable on the server as is:** `src/forge-workflows/executors.js` (browser `fetch` to relative `/api/...` paths, `src/three-access.js`, Modly on localhost, `CLIENT_HEADERS`). The server needs its own executor table with the same names and the same input and output shapes.
- **Endpoints each node calls** (from the doc's node table): Generate 3D `POST /api/forge` then `GET /api/forge?job=`; Remesh `/api/forge-remesh`; Auto-rig `/api/forge?action=rig`; Segment `/api/forge-segment`; Stylize `/api/forge-stylize`; Game-ready `/api/forge-gameready`; Image `/api/forge-upload`; Load 3D `/api/scene-glb-upload`; Save `/api/avatars/from-forge` or `/api/creations`. Preview and Export are local; on the server, Export becomes "return the URL" (GLB) or a server conversion where one exists, and Preview becomes a no-op that passes its input to the outputs list. "Your GPU (Modly)" is browser-only and is refused by server preflight with a plain message.
- **Advance-on-poll precedent:** `api/forge-batch.js` runs a queue whose `GET ?batch=<id>` does the next bounded step, so no request outlives the server's timeout and nothing needs a cron (production on Oracle runs no cron today; `docs/ops/oracle-production.md`, "Scheduled jobs").
- **MCP surfaces:** paid 3D Studio tools are defined in `api/_mcp3d/tools/*.js` and merged in `api/_mcp3d/catalog.js` (served by `api/mcp-3d.js`); the free studio (served by `api/mcp-studio.js`, `api/mcp-grok.js` with `surface: 'grok'`, and `api/mcp-chatgpt.js`) is `api/_mcp-studio/tools.js` plus `dispatch.js` (`SURFACES`), and `tests/mcp-studio.test.js` pins its tool count: update the pin. Grok calls MCP from xAI's cloud with no published timeout (header of `api/mcp-grok.js`), so every call must answer inside its budget with a result or a pending run id.
- **Auth:** account via session cookie or a three.ws API key (Bearer), the same way `/api/v1/models/hero-clip` accepts both (`docs/hero-clips.md`). A run spends the owner's allowances exactly as the same steps would on the page; the run never bypasses a limit.
- **Shared piece other orders also look for: saved workflows on the server** (does not exist yet, checked 2026-12-18). Migration `api/_lib/migrations/<fresh UTC timestamp>_forge_workflows.sql` creating `forge_workflows (id uuid primary key default gen_random_uuid(), owner_id <same type as users.id> not null, name text not null, graph jsonb not null, visibility text not null default 'private' check (visibility in ('private','unlisted','public')), created_at timestamptz default now(), updated_at timestamptz default now())` with an index on `(owner_id, updated_at desc)`; store module `api/_lib/forge-workflows-store.js` (`saveWorkflow`, `getWorkflow(id, viewer)`, `listWorkflows(owner)`, `deleteWorkflow`), which validates every graph with `parseWorkflow` from `src/forge-workflows/graph.js` before it is stored; endpoint `api/workflows.js` (`GET ?id=`, `GET ?mine=1`, `POST` save, `DELETE ?id=`), signed-in for writes; test `tests/api/workflows-store.test.js`. Step 0 checks `ls api/_lib/migrations | grep forge_workflows` and `ls api/_lib/forge-workflows-store.js`. If they exist, use them and add columns only in a new migration. If not, build exactly this, prove the migration on `scripts/lib/isolated-db.mjs`, commit those files on their own first and push, so a sibling order finds them. Gallery fields (published, preview, forks, ratings) belong to the gallery order and go in their own later migration, never in this one.

## Design (decided)

- **Run storage:** a second migration `forge_workflow_runs (id uuid, workflow_id, owner_id, graph_snapshot jsonb, inputs jsonb, state jsonb, status text, lease_until timestamptz, created_at, updated_at)`. The graph is snapshotted at run start so editing the workflow mid-run changes nothing.
- **Runner:** `api/_lib/workflow-runner/` with `server-executors.js` (one function per node type, calling the handlers' shared library functions directly where they exist, otherwise the public endpoint on `APP_ORIGIN` with the caller's own credentials forwarded) and `advance.js` (`advanceRun(runId, { budgetMs })`: take the lease, run `createRunner` from `src/forge-workflows/runner.js` over the snapshot with executors that **submit then return** for long jobs (a Generate step stores its job id in state and finishes on a later advance), persist every step's state and outputs keyed by `stepSignature`, release the lease). A cached step is never re-run, so a crash or restart resumes where it stopped.
- **HTTP:** `POST /api/workflows/<id>/run` (body `{ inputs: { <node id>: { text | image_urls | glb_url } } }`, which overrides that node's params, sanitized with `sanitizeParams`) runs preflight and answers `202 { run_id, poll_url }` or `422 { issues }` in the same words the page shows. `GET /api/workflows/runs/<run_id>` advances for at most a few seconds and returns `{ status, steps: [{ node, type, state, progress, message, outputs }], outputs }`. `POST .../cancel`. Routes added to `vercel.json` next to the other dynamic `/api/...` routes.
- **MCP:** `list_workflows`, `run_workflow { workflow_id, inputs }`, `workflow_run_status { run_id }` in both the paid catalog (`api/_mcp3d/tools/workflows.js`, merged in `catalog.js`) and the free studio (`api/_mcp-studio/tools.js`), sharing one implementation. `run_workflow` advances once inside its budget, so a short graph can finish in the first call. Descriptions tell the agent to poll `workflow_run_status` and to share the GLB links.
- **Page:** a "Save to account" action and a "Run by API" panel on `/forge/workflows` showing the workflow id and a copyable curl and MCP example.

## Tasks

1. Step 0; reuse whatever exists. Build the shared store if missing (above), commit and push it alone first.
2. Test-first `tests/api/workflow-runs.test.js`: preflight refusal (422 with issues), input overrides sanitized, a Load 3D, Remesh, Export graph runs to `done` across several advances with the network stubbed at the handler boundary, a Generate step that is still running leaves the run `running` and resumes on the next advance, a crash mid-advance (throw after one step) resumes from the cache, cancel, lease contention (two advances at once: one wins), owner-only access, private workflow invisible to others, Modly engine refused server-side.
3. Build `api/_lib/workflow-runner/`, the run migration (prove on `scripts/lib/isolated-db.mjs`), the two routes and `vercel.json` rows. Commit and push after the tests pass.
4. MCP tools with their tests (`tests/mcp-workflows.test.js`; update the count pin in `tests/mcp-studio.test.js`; check `public/.well-known/mcp.json` and `docs/mcp.md` list them).
5. **Grok over remote MCP, no key:** extend `scripts/xai-mcp-e2e.mjs` (read it first) with a `--workflow <id>` mode that asks Grok to call `run_workflow` and then `workflow_run_status`. Without a key it must stop at xAI's documented 401 and print the exact request it would send; record that output. Write the one command that proves it live into `docs/forge-workflows.md`.
6. Page: Save to account, the Run by API panel (copy buttons with focus and hover states, signed-out state offering sign in, designed error when save fails). Browser proof on port 5006 signed in as the QA account against your local API if the cookie holds on localhost, otherwise intercepted (say which).
7. Live proof (budget above): with your local server pointed at a throwaway database, run one real Load 3D, Remesh, Export graph end to end against production's edit endpoints with the QA account's API key, and record run id, step timings and the output URL.
8. Docs: `docs/forge-workflows.md` sections "Save to your account", "Run by API" and "Run from MCP" (with the Grok example); `docs/mcp.md`; `data/changelog.json`. Tick P2 and A5 in `docs/3d-studio-roadmap.md` only if every line below holds (the row edit is part of this order; keep it one line each).

## Definition of done

- `npx vitest run tests/api/workflow-runs.test.js tests/api/workflows-store.test.js tests/mcp-workflows.test.js tests/mcp-studio.test.js` passes, and the existing `tests/forge-workflows-*.test.js` still pass.
- Both migrations apply cleanly on an isolated database (command and output in the report); production apply listed as an owner step.
- A real run (task 7) is recorded with its run id and output URL.
- `scripts/xai-mcp-e2e.mjs --workflow` prints the documented 401 without a key (output in the report).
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
| A node's endpoint has no importable core | Call the public endpoint on `APP_ORIGIN` with the caller's credentials forwarded; do not copy handler code. |
| The page and the server disagree on a step's result | The page is the reference: make the server executor return the page's shape and add the case to `tests/api/workflow-runs.test.js`. |
| No database on this machine | `scripts/lib/isolated-db.mjs` makes one; if Postgres is not installable, prove the SQL with the store tests against the isolated helper's fallback and say so. |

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
