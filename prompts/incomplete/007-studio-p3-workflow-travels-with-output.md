# Embed the Forge workflow graph inside every GLB and PNG it outputs, and restore the graph by dropping that file on /forge/workflows

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/007-studio-p3-workflow-travels-with-output.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/007-studio-p3-workflow-travels-with-output.md`.

**Priority:** P1. **Area:** Forge Workflows (P3). **Dev port:** 5007. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P3 "The workflow travels with its output". **Size:** S.

**What the person gets:** a GLB or PNG exported from `/forge/workflows` carries the exact graph that made it. Drop that file on the canvas (or use Import and pick it) and the graph comes back, ready to run again. Files from anywhere else import as before (a GLB without a graph becomes a Load 3D node; a JSON workflow loads as now). An agent reading the GLB finds the graph under one documented key.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/007-studio-p3-workflow-travels-with-output` (not a branch); delete that ref (`git push threews :refs/wip/007-studio-p3-workflow-travels-with-output`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-007-studio-p3-workflow-travels-with-output`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5007 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/007-studio-p3-workflow-travels-with-output.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls src/forge-workflows/embed.js tests/forge-workflows-embed.test.js 2>&1
grep -rn "three.ws/forge-workflow\|forge_workflow\|threews_workflow" src api --include=*.js | head
grep -n "export async function readGlb\|export function readGlb\|export function writeGlb" src/shared/glb-material-restyle.js
npx vitest run tests/forge-workflows-graph.test.js 2>&1 | tail -3
tail -30 prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- The workflow file format is `{ kind: "three.ws/forge-workflow", version: 1, name, nodes, edges }` (`WORKFLOW_KIND`, `WORKFLOW_VERSION`, `serializeWorkflow`, `parseWorkflow` in `src/forge-workflows/graph.js`). `parseWorkflow` already treats a file as data: unknown fields dropped, settings coerced, at most 200 nodes and 600 links, names cut to 120 characters, photo URLs must be `https:`. Reuse it unchanged for embedded graphs; an embedded graph is exactly as untrusted as an imported JSON file.
- The Export node is `EXECUTORS.export` in `src/forge-workflows/executors.js` (around line 609): GLB from the mesh blob or a download, FBX through `/api/forge-remesh` (`operation: 'convert'`), STL, OBJ and PLY converted in the browser (`convertInBrowser`). Save (`/api/avatars/from-forge`, `/api/creations`) stores a GLB on the server.
- GLB JSON-chunk rewriting without touching geometry already exists: `readGlb(input)` and `writeGlb(json, rest)` in `src/shared/glb-material-restyle.js` (around lines 202 and 219). Reuse them; do not add a second GLB parser.
- PNG metadata precedent: `api/_lib/ai-image-mark.js` splices an XMP packet into PNG and JPEG bytes without re-encoding and leaves malformed bytes unchanged. Every three.ws-generated image carries that AI mark; the workflow chunk must sit beside it and never remove it.
- Import today: the Import button and file input in `src/forge-workflows/main.js` read JSON only.
- The page has no PNG output yet. The Preview node card renders the model (`src/forge-workflows/results.js`); a "Save still" there is the natural PNG output, and when image nodes exist (roadmap P6) their PNG outputs get the same treatment through the same function.

## Design (decided)

- `src/forge-workflows/embed.js` (pure, no DOM, works in Node and the browser):
  - `embedInGlb(bytes, workflowJson) -> bytes`: writes `asset.extras["three.ws/forge-workflow"] = <serialized workflow>` (the same object `serializeWorkflow` returns, never run results), keeping every other byte of the BIN chunk identical.
  - `embedInPng(bytes, workflowJson) -> bytes`: adds one `iTXt` chunk, keyword `three.ws/forge-workflow`, UTF-8, uncompressed, before `IEND`, replacing an older one with the same keyword; other chunks (the XMP AI mark included) untouched; malformed bytes returned unchanged.
  - `extractWorkflow(bytes) -> object | null`: sniffs GLB, PNG or JSON and returns the raw embedded object for `parseWorkflow` to screen.
  - Size guard: a serialized graph over 512 KB is not embedded (the export still succeeds, and the step's message says the graph was too large to embed).
- Export of GLB and Save embed the graph. STL, OBJ, PLY and FBX cannot carry it: the step's done message says so and offers "Export workflow JSON" next to the file.
- Drop or Import of a `.glb`, `.png` or `.json` on the canvas: with an embedded graph, load it (undo restores the previous canvas, as template loading does); without one, a GLB becomes a Load 3D node (upload as that node already does) and a PNG becomes an Image node.
- Server side: the server workflow runner (roadmap P2), when it exists on main, calls the same `embedInGlb` for its outputs. If `api/_lib/workflow-runner/` exists at Step 0, wire it there too with a test; if not, leave a sentence in `docs/forge-workflows.md` that server outputs carry the graph once runs exist.

## Tasks

1. Test-first `tests/forge-workflows-embed.test.js`: GLB round trip (BIN chunk byte-identical, JSON chunk padded to 4 bytes, `extractWorkflow` returns the graph), a GLB with existing `asset.extras` keeps its other keys, PNG round trip (CRC valid, decodes with `sharp` to the same pixels, XMP AI mark from `api/_lib/ai-image-mark.js` still present), replacing an older embed, the 512 KB guard, malformed PNG and GLB returned unchanged, and a hostile embedded graph (unknown fields, 10 000 nodes, a `javascript:` URL) is screened by `parseWorkflow` exactly like a JSON import. Then `src/forge-workflows/embed.js`. Commit and push.
2. Wire Export and Save in `executors.js` (smallest edits), plus "Save still" (PNG) on the Preview card, plus the done-message notes for formats that cannot carry a graph. Extend `tests/forge-workflows-runner.test.js` or a new jsdom test for the export path.
3. Drop and Import in `main.js`: accept `.glb`, `.png`, `.json`; a full-canvas drop target with hover and focus feedback; an error toast for an unreadable file that says what was wrong; undo. Keyboard path through the Import button.
4. Browser proof on port 5007: build a Load 3D (public GLB) to Preview and Export graph, export the GLB and a still, reload the page with an empty canvas, drop each file, confirm the same graph returns (screenshot before and after, plus `gltf-transform inspect` of the exported GLB showing the extras key). Phone width: the step list view still runs (drop is desktop-only; say so in the doc).
5. Docs: `docs/forge-workflows.md` section "The workflow travels with its output" (the key name, what is and is not embedded, the size guard), `data/changelog.json`.

## Definition of done

- `npx vitest run tests/forge-workflows-embed.test.js tests/forge-workflows-graph.test.js tests/forge-workflows-runner.test.js` passes.
- An exported GLB and PNG from your browser run restore their graph when dropped (screenshots), and `npx gltf-transform inspect <file>` (or a node one-liner) shows `asset.extras["three.ws/forge-workflow"]`.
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
| `sharp` is not installed in your environment for the PNG test | It is a dependency of the repo; `npm ci` installs it. If the native build fails, build the PNG fixture in pure JS (zlib plus CRC) and say so. |
| The GLB has no `asset` object | Create one with `version: "2.0"`; a GLB without it is invalid anyway, and the test covers it. |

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
