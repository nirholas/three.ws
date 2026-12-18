# Community node packs for Forge Workflows: a manifest, sandboxed execution, install from a registry page, and versions

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/026-studio-p4-community-node-packs.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/026-studio-p4-community-node-packs.md`.

**Priority:** P2. **Area:** Forge Workflows (P4). **Dev port:** 5026. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P4 "Community node packs". **Size:** L.

**What the person gets:** anyone can write a node (for example "Center and scale to 1 m", "Mirror on X", "Bake vertex colors to a texture") as a small pack, publish it, and anyone else can install it on `/forge/workflows` from a registry page and use it like a built-in node. Installed nodes run in a sandbox on the person's device with no network and no access to the page, their account or their storage; they receive only the bytes wired into them and return bytes. Every pack has versions, and a workflow records the exact version it used.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/026-studio-p4-community-node-packs` (not a branch); delete that ref (`git push threews :refs/wip/026-studio-p4-community-node-packs`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-026-studio-p4-community-node-packs`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5026 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/026-studio-p4-community-node-packs.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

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
ls src/forge-workflows/packs src/forge-workflows/pack-sandbox.js api/node-packs.js pages/forge-node-packs.html 2>&1
ls api/_lib/migrations | grep -i "node_pack"
grep -n "NODE_TYPES = {\|PALETTE" src/forge-workflows/node-types.js
cat apps/forge-desktop/src/areas/workflows/nodes/mesh-optimizer/manifest.json
grep -n "P4" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- **The web editor has a fixed registry:** `NODE_TYPES` and `PALETTE` in `src/forge-workflows/node-types.js`; executors in `src/forge-workflows/executors.js` (`EXECUTORS`); typed ports `text | image | mesh` (`PORT_TYPES` in `graph.js`); `parseWorkflow` drops unknown node types today, which a pack-aware loader must change only for nodes whose pack is installed.
- **A manifest shape already exists in this repo** for the desktop app (Modly-based, MIT): `apps/forge-desktop/src/areas/workflows/nodes/<pack>/manifest.json` with `id`, `name`, `type: "process"`, `entry`, `version`, `author`, `description`, `nodes: [{ id, name, input, output, params_schema: [{ id, label, type, default, min, max, tooltip }] }]`; the desktop side types it in `mockExtensions.ts` (`WorkflowExtension`, multi-input `inputs`). Adopt the same shape so one pack can target both, and add only what the web needs: `runtime: "js-sandbox"`, `entry` pointing at an ES module, `sha256` per file, `license` (SPDX), `min_editor_version`.
- **Five first-party desktop packs** (`mesh-exporter`, `mesh-optimizer`, `mesh-remesher`, `mesh-repair`, `mesh-smoother`) are Python or TypeScript processors for the desktop runtime; they are examples of the shape, not web code.
- **Pages are served with a CSP** (`server/index.mjs`, `server/csp-hashes.mjs`). A sandbox iframe needs its own document with a strict policy; read how the server hashes inline scripts before adding one.
- `apps/forge-desktop/api/routers/extensions.py` shows the desktop's install, reload and error model (`/reload`, `/setup/{ext_id}`, `/errors`).

## Design (decided for the first slice)

- **Sandbox:** `pages/node-pack-sandbox.html` served with `Content-Security-Policy: default-src 'none'; script-src blob:; worker-src blob:` (no `connect-src`), loaded in `<iframe sandbox="allow-scripts">` (opaque origin, no same-origin, no storage, no top navigation). The host page sends the pack's verified module source and the input bytes by `postMessage` with transferables; the iframe runs the module in a dedicated Worker from a blob URL with a hard time limit (default 30 s) and a memory guard (input and output size caps), and returns `{ outputs }` or a typed error. A pack module exports `async function run({ node, params, inputs: { mesh?: ArrayBuffer, image?: ArrayBuffer, text?: string } })`. `three` and `@gltf-transform/core` are offered to packs as a vetted, versioned runtime bundle the host injects, so packs do not fetch anything.
- **Verification:** the host fetches pack files from three.ws storage only, checks each file's `sha256` against the manifest, and refuses a mismatch.
- **Registry:** tables `forge_node_packs (id text primary key, owner_id, name, description, license, created_at)` and `forge_node_pack_versions (pack_id, version semver, manifest jsonb, files jsonb, published_at, yanked bool, primary key (pack_id, version))`; `api/node-packs.js` (`GET` list and search, `GET ?id=&version=`, `POST` publish a version from an uploaded zip, signed in, manifest validated, files stored, immutable once published, `POST ?action=yank`); `pages/forge-node-packs.html` at `/forge/workflows/packs` (list, search, detail with nodes and params, versions, licence, install button).
- **Install:** the person's installed packs and pinned versions live on their account (`forge_node_pack_installs (user_id, pack_id, version)`), mirrored to `localStorage` for signed-out use; the palette shows installed nodes in a "Community" group with the author and version; a workflow stores `type: "pack:<pack_id>@<version>/<node_id>"` so it always runs the version it was built with.
- **First-party proof pack:** "Center and scale" (center the mesh at the origin, scale its largest dimension to a chosen size, with `@gltf-transform/core`), published by the three.ws account through the same path.

Later slices (log what is left): ratings and reports, an update notice when a newer version exists, multi-input nodes, image packs, server-side execution for headless runs (roadmap P2), a desktop bridge so a web pack installs in Forge Desktop.

## Tasks

1. Step 0; continue from what exists.
2. Test-first `tests/forge-node-pack-manifest.test.js` (valid desktop-shaped manifest accepted; unknown fields dropped; bad semver, missing `sha256`, oversized params list, non-SPDX licence, port types outside `text|image|mesh` refused) and `src/forge-workflows/packs/manifest.js`. Commit and push.
3. The sandbox with `tests/e2e/forge-node-pack-sandbox.spec.js` (Playwright on port 5026): a pack that tries `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` from a URL, `parent.document`, `localStorage` and an infinite loop is refused or killed each time with a typed error, and a well-behaved pack returns the transformed GLB. Commit and push.
4. Migration (prove on `scripts/lib/isolated-db.mjs`), `api/node-packs.js` with `tests/api/node-packs.test.js` (publish validation, immutability, yank, ownership, listing). Commit and push.
5. Editor integration: palette group, node rendering from the manifest's params, executor that calls the sandbox, workflow type string with version, `parseWorkflow` accepting installed pack types. Extend `tests/forge-workflows-graph.test.js`.
6. The registry page with designed empty (no packs yet: how to write one), loading skeleton, error, detail and installed states; keyboard and phone width.
7. The first-party pack, published through the API on your dev server against an isolated database, installed, and run in a workflow on a public model (screenshots).
8. Docs: `docs/forge-node-packs.md` (writing a pack, the manifest, the sandbox rules, publishing, versions), `docs/forge-workflows.md` link, `STRUCTURE.md` row, `data/pages.json` entry for the new page, `data/changelog.json`. Progress-log entry with the remaining slices.

## Definition of done (first slice)

- `npx vitest run tests/forge-node-pack-manifest.test.js tests/api/node-packs.test.js tests/forge-workflows-graph.test.js` passes; `E2E_PORT=5026 npx playwright test tests/e2e/forge-node-pack-sandbox.spec.js` passes with every escape attempt refused.
- The first-party pack runs in a workflow in the browser (screenshots), and the saved workflow records `pack:<id>@<version>/<node>`.
- Migration applied cleanly on an isolated database (output in the report); production apply is an owner step.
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
| The CSP machinery hashes inline scripts and blocks the sandbox page | Serve the sandbox page with its own explicit header in `server/index.mjs` for that one path, with a test that the header is exact. |
| A pack needs a library the runtime bundle lacks | Out of slice one. The manifest declares `requires: []`; the host refuses unknown requirements with a clear message. |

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
