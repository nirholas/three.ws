# 020 studio Grok: Quality critique loop (Grok vision reviews six angles and proposes targeted fixes)

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/020-studio-grok-quality-critique-loop.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P1 (Now) · **Area:** 3D Vision, MCP, Grok · **Size:** M · **Dev port:** 5020 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md`, section "Grok build queue (2026-12-18)", item "Quality critique loop: Grok vision reviews the six-angle render from `/api/3d/look` and proposes targeted fixes (Medium)".

The goal: an agent or a person hands three.ws any GLB and gets back a specific, actionable review, not a score. "The back of the chair is untextured (back view, upper half): retexture that region with the front's material." "The left hand has fused fingers (side view): refine with this instruction." Each issue names the view and region it saw, how bad it is, and the exact existing three.ws tool call that would fix it. An optional loop applies the safe fixes, looks again, and stops when the critique is clean or after a fixed number of rounds, keeping every version as lineage.

This order is a review tool beside the generation pipeline. It does not change how Forge routes, judges or retries jobs (protected lanes: `docs/ops/forge-protected-lanes.md`).

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-020` (not a branch) and delete it (`git push threews :refs/wip/studio-020`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a `--filter=blob:none` clone under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack.
- Public copy and policy promise only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- Never call Coinbase or xAI a "partner" (one engineer at each, a program membership).
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name); a bug inside one needs a failing test and the owner's yes before the fix is committed.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. Prove a migration on an isolated database (`scripts/lib/isolated-db.mjs`).
- No GitHub Actions. Any commit referencing a crypto project other than $THREE is a stop-and-ask.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs).
- Start a dev server only on this order's port: `npx vite --port 5020 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 020, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "020" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- api/3d/ api/_lib/3d-vision.js api/_lib/vision.js api/_lib/forge-quality-gate.js api/_mcp-studio/
ls api/3d/critique.js api/_lib/model-critique.js 2>&1                      # built already?
grep -rn "critique_model\|model-critique" api/ src/ docs/ | head
curl -s https://three.ws/api/3d/look | head -c 800; echo                   # discovery doc: views and limits
curl -s https://three.ws/api/mcp-studio -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -o '"name":"[a-z_]*"' | sort -u
grep -n "vision: true" api/_lib/chat-models.js | head -3
npx vitest run tests/grok-model-literals.test.js tests/xai-image.test.js
```

## What is known (re-verify)

- **Six-angle render**: `POST /api/3d/look` (`api/3d/look.js`) takes `{ glb_url, views?, size?, stats? }`, needs a three.ws account or API key (`requireCreator`), draws on the shared render bucket, persists frames (`api/_lib/image-persist.js`) and returns `{ views: [{ view, theta, phi, image_url }], stats?, notes?, viewer_url, ar_url }`. The renderer is `renderTurntable({ glbUrl, views, size })` in `api/_lib/3d-vision.js`; `VIEW_ANGLES` holds exactly six views (`front`, `three-quarter`, `side`, `back`, `top`, `bottom`), `DEFAULT_VIEWS` is four, `MAX_VIEWS = 6`; `describeGeometry(stats)` writes the plain-language geometry notes. The MCP twin is `look_at_model` in `api/_mcp-studio/tools.js`, which returns the frames as MCP image blocks.
- **Existing judges** (read, do not change their behaviour): `api/_lib/forge-quality-gate.js` (`runQualityGate`, Vertex Gemini first, then the platform vision chain `describeImageJson` from `api/_lib/vision.js`, fail-open, returns `{ pass, score, realism, completeness, defects, reason, suggested_retry_hint }`), `api/_lib/cosmos-reason-judge.js` (physical plausibility, dormant until `COSMOS_REASON_URL`). These judge one front render for the router; this order critiques all six views for the user.
- **Fix tools that already exist** (the critique may only propose these): `refine_model` (instruction-driven refinement with lineage, `api/_mcp-studio/tools.js`), the region retexture endpoint `api/studio/retexture-region.js`, mesh operations (repair, smooth, decimate, remesh: `src/mesh-ops/`, Forge Optimize), `rig_mesh`, and a re-generation with an adjusted prompt (`forge_free` / `mesh_forge`). Confirm each tool's input schema from `tools/list` before mapping to it.
- **Grok**: `grok-4.7` in `GROK_MODELS` (`api/_lib/chat-models.js`) has `vision: true`; chat completions URL `XAI_CHAT_COMPLETIONS_URL`; ids typed only in that file (`tests/grok-model-literals.test.js`). Usage via `recordXaiUsage` (`api/_lib/xai-usage.js`, lane `eval` or `chat`). Structured output with a JSON schema is documented on docs.x.ai; copy the documented request and response shape into the fixtures with its source path. No-key rules: `prompts/finish/_context/grok-startups-00-CONTEXT.md`.
- Model page: `/m/:id` is `pages/model.html` + `src/model-page.js`.
- `api/_lib/model-critique.js` and `api/3d/critique.js` do not exist yet (checked 2026-12-18).

## Tasks

1. **Critique core** `api/_lib/model-critique.js`:
   - `critiqueModel({ glbUrl, prompt?, views = all six, size = 512, critic = "auto" })`: renders with `renderTurntable` (or accepts already-rendered frames), adds `describeGeometry` stats, and asks the critic for JSON matching one schema: `{ verdict: "clean" | "fixable" | "regenerate", summary, issues: [{ id, view, region, problem, severity: 1..3, evidence, fix: { tool, args, why } | null }] }`. `fix.tool` must be one of an allowlist built from the tools listed above; anything else is dropped and counted.
   - Critic order: Grok (`grok-4.7`, vision, structured output) when a Grok key is configured; otherwise the existing platform vision chain (`describeImageJson`) with the same schema and a smaller rubric; neither available returns `{ critic: "unavailable" }` with a plain message. The response always says which critic answered (`critic: "grok" | "platform-vision" | "unavailable"`).
   - The rubric is one module constant: completeness of each side, texture seams and untextured regions, floating or fused parts, holes, symmetry where the subject implies it, prompt match when a prompt is given. It never asks for a numeric aesthetic score alone.
2. **Fix runner** `applyCritiqueFixes({ critique, glbUrl, account, maxRounds = 2, apply = "safe" })`: runs the proposed fixes through the same internal clients the MCP tools use (no HTTP self-calls), in severity order, one fix per issue, re-renders and re-critiques after each round, stops on `clean`, on no improvement, or at `maxRounds`. "safe" means only non-destructive steps that produce a new version (refine, region retexture, repair); a full regeneration is proposed but never auto-applied. Every produced model is kept with its lineage so the user can go back.
3. **Endpoint** `POST /api/3d/critique` (`api/3d/critique.js`, same auth and render bucket as `/api/3d/look`, plus a per-account daily cap for the apply loop): `{ glb_url, prompt?, views?, apply?: false | "safe", max_rounds? }` returns the critique, and with `apply` the rounds with their model URLs. `GET` returns a discovery doc like `/api/3d/look`. Register it where `/api/3d/look` is registered.
4. **MCP tool** `critique_model` on the studio server next to `look_at_model`: same inputs; returns the critique as text plus the six frames as image blocks with each issue's view labelled, and with `apply` the new model URLs. Document it in `docs/mcp.md` and add it to `public/.well-known/mcp.json` if tools are listed there.
5. **UI**: on the model page (`src/model-page.js`), a "Review this model" action for the owner: shows the six frames in a grid, issues pinned to their view with severity, each fix as a button that runs that one fix, and "Apply safe fixes" for the loop. Loading uses a skeleton grid; the unavailable critic shows its message and the frames still show.
6. **Tests**:
   - `tests/model-critique.test.js`: schema validation, allowlist filtering of fix tools, critic selection with and without a key, the documented xAI chat completion response with image inputs parsed into issues (fixture under `tests/fixtures/xai/` with source path and date), the platform-vision fallback, `unavailable` when neither exists.
   - `tests/model-critique-loop.test.js`: the loop stops on clean, on no improvement and at `maxRounds`; regeneration is never auto-applied; lineage is recorded. Use real recorded responses from the existing clients at the network boundary only.
   - `tests/api-3d-critique.test.js`: auth (401 anonymous), validation, the discovery doc.
   - Live, with no key: one `critiqueModel` call against a real public GLB (for example `https://three.ws/avatars/default.glb`) on the local server, which renders six real frames and answers through the platform vision chain; paste its issues in the report. Then the Grok request with a dummy bearer reaches xAI and gets the documented 401. Write both commands into the doc.
   - Browser: `npx vite --port 5020 --strictPort`, open a model page you own on the local server, run "Review this model", screenshot.
7. **Docs**: `docs/3d-critique.md` (what it does, the rubric, critic order, allowlisted fixes, the loop rules, limits, the live-proof commands), linked from `docs/mcp.md` and `docs/grok-sdk.md` (vision row); the Grok queue line in `docs/3d-studio-roadmap.md` ticked; `data/changelog.json` entry.

Commit after each of: task 1 with `tests/model-critique.test.js`, task 2 with its test, tasks 3 and 4, task 5, tasks 6 and 7.

## Definition of done

- [ ] `npx vitest run tests/model-critique.test.js tests/model-critique-loop.test.js tests/api-3d-critique.test.js tests/grok-model-literals.test.js` passes.
- [ ] A local `POST /api/3d/critique` on a real GLB returns six frames and a schema-valid critique naming its critic (output in the report).
- [ ] The no-key Grok command returns xAI's 401 and is written in `docs/3d-critique.md`.
- [ ] Local `tools/list` on the studio server includes `critique_model`.
- [ ] `git log origin/main --since="2 days ago" --format='%h %s' -- api/_lib/forge-tiers.js api/_lib/forge-quality-gate.js workers/` lists none of your commits (no Forge lane touched).
- [ ] The Grok queue line "Quality critique loop" is ticked in `docs/3d-studio-roadmap.md`.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 020 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No xAI key | Intended. The platform vision chain answers with the same schema and the response names it; the Grok path is proven by documented shapes and the 401. |
| The headless renderer is slow or unavailable locally | `renderTurntable` uses the same headless browser as `/api/3d/look`; install Playwright Chromium into `/tmp` (`PLAYWRIGHT_BROWSERS_PATH=/tmp/pw`) and use SwiftShader. |
| The platform vision chain is cooling down (429) | Wait for its cooldown as `api/_lib/llm.js` reports, retry once; the test path uses recorded real responses. |
| A fix tool needs a paid lane | Only propose it; the safe loop runs only the free tools. |
| Temptation to wire the critic into the Forge router | Out of scope and a protected-lane change. Note the idea under "Found, not fixed". |
| `/home` is full | `git worktree add /tmp/studio-020 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5020 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
| A deploy is needed to see it live | Owner step. Name `deploy/oracle/up.sh` per `docs/ops/oracle-production.md` in the one owner message. |
| An account, listing or human-only step | Build everything around it, write the exact click path into the doc, list it once in the owner message. |
| `npm test` is red in files you did not touch | One line under "Found, not fixed", then keep going. |

## Report

Your final message contains, in this order:

1. Step 0 output, summarized: what already existed on `main`, what you skipped because of it.
2. Commits pushed (`git log origin/main --oneline` for yours), one line each.
3. Test output: the exact commands and their pass counts, plus the browser check and its screenshot path.
4. What is live versus only on `main` (nothing is live until the owner deploys).
5. Owner steps, batched in one list (deploy, publish, anything only a human can do). Never the xAI key.
6. "Found, not fixed": bugs outside this order's scope, one line each with the file path.
7. For a partial run: the slice that shipped and the exact remaining list (the same list goes in the progress log).
