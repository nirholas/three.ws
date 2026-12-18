# Model manager for node operators: see which engines and weights a self-hosted node has, and install, update or remove them

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/054-studio-p8-node-model-manager.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/054-studio-p8-node-model-manager.md`.

**Priority:** P3. **Area:** Open inference network and self-hosting (P8). **Dev port:** 5054. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P8 "Model manager (which engines and weights are installed on a self-hosted node, update or remove them)". **Size:** M.

**What the operator gets:** a node operator (someone running `packages/node-operator`, today the embeddings proof workload) can list, install, update and remove the models their node serves, from a CLI on the node and from a **Models** page for their node on three.ws. The node reports exactly what it has installed (model id, version or revision, size on disk, device it runs on) when it registers, so the network page shows real capabilities, and a job is only offered to a node that has its model. Forge Desktop already has a model manager for desktop users (`apps/forge-desktop`); this brings the same control to network nodes.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/054-studio-p8-node-model-manager` (not a branch); delete that ref (`git push threews :refs/wip/054-studio-p8-node-model-manager`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-054-studio-p8-node-model-manager`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5054 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/054-studio-p8-node-model-manager.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls packages/node-operator/src/models.js packages/node-operator/tests/models.test.js pages/node-models.html api/nodes/models.js 2>&1
git show HEAD:packages/node-operator/src/config.js | grep -nE "capability|model|MODEL" | head
grep -n "capabilities" api/_lib/inference-nodes.js | head
grep -n "capabilit" specs/inference-nodes.md | head
(cd packages/node-operator && npm test 2>&1 | tail -5)
grep -n "P8" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **The node client** (`packages/node-operator`, doc `docs/inference-node-operator.md`, wire spec `specs/inference-nodes.md`): one Node.js process; identity is a Solana ed25519 key in `node-identity.json`; engine is `Xenova/all-MiniLM-L6-v2` on ONNX Runtime through `@huggingface/transformers`, weights cached in `./models`; `src/inference.js` picks the device (`DEVICES`, `hasNvidiaDriver`, `deviceCandidates`); `src/config.js` has one `model` and one `capability` (default `text-embedding`); `src/loop.js` registers, polls, executes, signs, submits; `src/platform.js` calls `/api/nodes/register` and `/api/nodes/jobs`. Tests: `packages/node-operator/tests/node-operator.test.js`, `pq.test.js`.
- **The platform side:** `POST /api/nodes/register` (`api/nodes/register.js`) upserts a node by public key with `capabilities: [{ capability, model }]`, signature over `threews-node-register:{publicKey}:{registeredAt}`; optional ML-DSA-87 co-signature key. `GET /api/nodes/list` is the public network view (cached 15 s). Logic in `api/_lib/inference-nodes.js`. Jobs: `api/nodes/jobs.js` and `api/nodes/jobs/`.
- **Prior art for the UI and the download model:** Forge Desktop's `apps/forge-desktop/api/routers/model.py` (`/status`, `/all`, `/switch`, `/unload/{id}`, streamed `/hf-download` with pause and cancel), `apps/forge-desktop/src/areas/models/ModelsPage.tsx`, and `vramFit.ts` (Fits, Tight, Won't fit).
- **Ownership:** registration is by key signature, not by account. Showing a node's Models page to its operator needs a link between the node key and a three.ws account; read `api/_lib/inference-nodes.js` and the earnings endpoint (`api/nodes/earnings.js`) to see whether one exists. If none does, the page proves control by a signed challenge the CLI produces (`node-operator link`), never by trusting a label.

## Design (decided)

- **Allowed models:** a catalog `packages/node-operator/src/model-catalog.js` of models the network can schedule (start with the current embeddings model and one more small ONNX model for a second capability you justify), each with `id`, `capability`, `revision` (pinned Hugging Face commit), `bytes`, `licence`, `min_ram_mb`, `devices`. Nodes may only install catalog models; the platform only schedules catalog models.
- **Node CLI** `packages/node-operator/src/models.js` plus `bin` commands: `models list` (installed, with revision, bytes on disk, last used, device), `models install <id>` (download at the pinned revision with progress, verify file hashes, run that model's self-test), `models update [<id>]` (move to the catalog's newer revision, keep the old until the new passes its self-test, then delete it), `models remove <id>` (refuses while a job is running on it). Installed state in `models/manifest.json`.
- **Reporting:** registration sends one capability entry per installed model with its revision; `api/_lib/inference-nodes.js` stores and validates them against the catalog (unknown models refused with a clear error); job dispatch only matches nodes that report the model.
- **Page** `pages/node-models.html` at `/nodes/<public key>/models`: read-only for everyone (what the node serves, as `/api/nodes/list` shows), with install, update and remove actions for the linked operator that queue a signed command the node picks up on its next poll (`GET /api/nodes/jobs` response gains `commands: []`; the node verifies the platform's signature before acting and reports the outcome). Designed states for offline node, command pending, command done, command failed.

## Tasks

1. Step 0.
2. Test-first in `packages/node-operator/tests/models.test.js` (vitest, as the package already uses): catalog validation, install with hash verification (a tampered file is refused and removed), update keeps the old revision until the new self-test passes, remove refuses during a job, manifest round trip, registration payload lists installed models. Then `model-catalog.js` and `models.js` and the CLI commands. Commit and push.
3. Platform: capability validation against the catalog in `api/_lib/inference-nodes.js`, dispatch filtering, the `commands` channel with platform signatures (reuse the signing helpers the repo already has for node receipts; read `api/nodes/jobs/` first), `tests/api/nodes-models.test.js`. Any new table goes in a migration proven on `scripts/lib/isolated-db.mjs`. Commit and push.
4. The page, with the operator link flow (signed challenge) if no account link exists. Keyboard, phone width, no console errors.
5. End-to-end on this machine: run the node client against your local API (`npx vite --port 5054 --strictPort` for the page, the API on the dev server's proxy target or a local server, per `packages/node-operator/scripts/e2e-local.mjs`, read it first), install the second model, see it on the page, remove it from the page, watch the node act on the command. Screenshots and CLI logs in the scratchpad.
6. Docs: `docs/inference-node-operator.md` "Managing models", `specs/inference-nodes.md` (capabilities with revision, the commands channel), `packages/node-operator/README.md`, `STRUCTURE.md`, `data/pages.json`, `data/changelog.json`.

## Definition of done

- `(cd packages/node-operator && npx vitest run)` and `npx vitest run tests/api/nodes-models.test.js` pass.
- The local end-to-end run (install, list on the page, remove from the page, node acts) is recorded with logs and screenshots.
- A tampered download is refused (test output in the report).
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
| Hugging Face rate-limits the download | Wait the stated time once; then use the copy already in `./models` for the tests and say so. |
| There is no account-to-node link | Build the signed-challenge link in this order (it is needed for the page to be safe). |
| The second model would be large | Pick a smaller one; the point is the manager, not the model. |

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
