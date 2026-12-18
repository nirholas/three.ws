# 017 studio A2: Any MCP client (Grok included) edits a live Scene Studio session

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/017-studio-a2-mcp-live-scene-studio-session.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P1 (Now) · **Area:** Scene Studio co-editing, MCP, Grok · **Size:** M · **Dev port:** 5017 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row A2 ("Agent edits a live three.ws scene open in the user's browser, from any MCP client") and the "Grok build queue (2026-12-18)" item "A2 Agent edits a live Scene Studio session: Grok 4.7 tool calling plus remote MCP tools `scene_get`, `scene_add`, `scene_set`, `scene_screenshot` over the collab channel".

The goal: a person has `/scene` open in a co-editing room. From Claude, Cursor, Grok or any other MCP client they say "add a lamp next to the sofa and make the floor darker", and their open editor changes in front of them: the agent appears as a named collaborator, every edit is one undoable step attributed to it, and the agent can take a screenshot of the viewport to check its work. Grok 4.7 drives the same tools two ways: as the model in the in-editor Agent tab, and as a remote MCP client through xAI's Responses API.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-017` (not a branch) and delete it (`git push threews :refs/wip/studio-017`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5017 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 017, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "017" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ api/_lib/scene-collab-server.js api/_lib/scene-collab-store.js api/_mcp-studio/ api/scene/
grep -rn "scene_get\|scene_add\|scene_set\|scene_screenshot\|agentRequests" api/ src/ docs/ | head
ls src/scene-studio/scene-api.js src/scene-studio/catalog-place.js 2>&1     # shared modules other studio orders may have built
git show HEAD:src/scene-studio/agent-tab.js | grep -n "name: '"             # the Agent tab's current tool set
curl -s https://three.ws/api/mcp-studio -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -o '"name":"[a-z_]*"' | sort -u
npx vitest run tests/scene-collab.test.js tests/mcp-studio.test.js
```

If the four tools already answer on the studio server, measure each against the Definition of done and finish only what is missing.

## What is known (re-verify)

- **Agent tab** `src/scene-studio/agent-tab.js` (`createAgentPanel`): a chat that posts each turn to `POST /api/scene/agent` (`api/scene/agent.js`), which only picks a model off `providerChain()` in `api/_lib/llm-tool-chain.js` and returns tool calls; the browser executes them (`runTool(name, rawArgs)`) as real `editor.execute(Command)`s. Tools today: `list_objects`, `add_object`, `build_world`, `move_object`, `rotate_object`, `scale_object`, `set_material_color`, `delete_object`. It snapshots a version plus a viewport screenshot per mutating prompt (`captureScreenshot`) and dispatches `tws:agent-activity` / `tws:agent-version` events that `collab/collab.js` turns into the shared `agents`, `activity` and `versions` entries.
- **Co-editing** (`docs/scene-studio-co-editing.md`): `GET /api/scene/collab/<room>[?k=<token>]` upgrades to a y-websocket connection served by `api/_lib/scene-collab-server.js` (`attachSceneCollab`, `recheckSceneRoom`, `COLLAB_PATH`), with rooms, invite links (role `viewer` or `editor`, sha256-hashed tokens), the update log and snapshots in `api/_lib/scene-collab-store.js` (`resolveAccess({ roomId, userId, token })`, `loadState`, `appendUpdate`, `readUpdatesAfter`). The server drops every write from a viewer. Schema: `src/scene-studio/collab/doc-schema.js` (`SCHEMA_VERSION = 1`, `docMaps(doc)`); the doc says other features may add their own top-level keys without touching the existing ones. Scripts are never synced, on purpose.
- **Local harness**: `node scripts/scene-collab-dev-server.mjs --port 3377` (real handlers, in-process Postgres, prints session cookies), then `DEV_API_PROXY=http://127.0.0.1:3377 npx vite --port 5017 --strictPort`; two-browser spec `playwright.scene-collab.config.js`; server tests `tests/scene-collab.test.js`.
- **Studio MCP server** `https://three.ws/api/mcp-studio` (`api/mcp-studio.js`, `api/_mcp-studio/handler.js`, `dispatch.js`, `tools.js`, `catalog-tools.js`): free, OAuth (`?auth=oauth`) or API key for account tools. Listed in `public/.well-known/mcp.json`, documented in `docs/mcp.md`.
- **Grok**: model ids only in `GROK_MODELS` in `api/_lib/chat-models.js` (`grok-4.7` has `tools: true, vision: true`); `providerChain({ grokKey, grokModel })` in `api/_lib/llm.js`; remote MCP through the Responses API is proven by `scripts/xai-mcp-e2e.mjs` (`npm run e2e:xai-mcp`) and described in `docs/grok-sdk.md` (remote MCP needs a public Streamable HTTP server; `localhost` cannot work). No-key rules: `prompts/finish/_context/grok-startups-00-CONTEXT.md`.
- `src/scene-studio/scene-api.js` and `src/scene-studio/catalog-place.js` do not exist yet (checked 2026-12-18). Other studio orders look for them at exactly those paths.

## Design (decided; record it in the doc)

The browser owns the scene, exactly as the Agent tab does. An MCP call does not rebuild three.js objects on the server; it writes a request into the room's shared document, the open editor executes it through the same commands as the Agent tab, and writes the result back. Reads that need no renderer (`scene_get`) are answered from the room's document on the server, so they work even with no browser open.

- New top-level doc key `agentRequests` (a `Y.Map`, id to `Y.Map { op, args, by, at, status: pending|running|done|failed, result, error }`), added to `doc-schema.js` without changing existing keys. Results are capped (screenshot as a persisted image URL, never a multi-megabyte data URL in the doc), and entries older than 10 minutes are pruned by the executing browser.
- Exactly one connected editor executes each request: the lowest awareness client id among editors whose tab is visible claims it by setting `status: running` with its client id; others skip. A claim older than 20 s with no result is re-claimable.
- No path to code: the request ops are a fixed list mapped to commands; scripts, `#file=` loads and arbitrary JS are never reachable.

## Tasks

1. **Shared command layer** `src/scene-studio/scene-api.js` (Step 0 said whether it exists; if it does, extend it). Pure functions over an `editor`: `describeScene(editor, { query, limit })` (uuid, name, type, parent, transform, material colors, bounding box, `userData.catalog`), `addToScene(editor, spec)` (spec: `{ catalog_id }`, `{ glb_url }`, or `{ primitive: box|sphere|plane|cylinder, size, color }`, plus `position`, `rotation`, `scale`, `name`), `setOnObject(editor, target, patch)` (`name`, `position`, `rotation`, `scale`, `visible`, `material: { color, roughness, metalness, emissive }`, `parent`), `removeFromScene(editor, target)`. Each mutating call is one `editor.execute(...)` (a `MultiCmdsCommand` when a patch touches several fields) so one Ctrl+Z undoes it. Refactor `agent-tab.js` `runTool` to call these functions so the Agent tab and MCP share one implementation; its existing tests must still pass. For `catalog_id`, use `placeCatalogItem` from `src/scene-studio/catalog-place.js` if it exists; otherwise create that file with the smallest `resolveCatalogItem` plus `placeCatalogItem` this needs (fetch `/api/catalog?id=`, load with `loader.js`, set `userData.catalog`), unit-tested, committed on its own first.
2. **Browser executor** `src/scene-studio/collab/agent-requests.js`, mounted from `collab.js` after join: observes `agentRequests`, claims, runs `scene-api.js` ops, attributes the work through the same `tws:agent-activity` events the Agent tab uses (agent name = the MCP client's label, for example "Grok via MCP"), and for `screenshot` renders the viewport with `forceRender` + canvas readback, uploads it with the existing presigned image path (reuse what `api/scene-glb-upload.js` or `api/_lib/image-persist.js` offer) and returns the URL. A viewer-role tab never executes.
3. **Server side** `api/_lib/scene-agent-bridge.js`: `openRoomDoc(roomId)` (the in-process room from `scene-collab-server.js` when open, otherwise `loadState` into a fresh `Y.Doc` and write through `appendUpdate`, so it works across instances), `enqueue(roomId, op, args, by)` and `awaitResult(id, timeoutMs)`, plus `liveEditors(roomId)` (connected editor count from awareness). Export the minimum hooks needed from `scene-collab-server.js` with small anchored edits; keep its wire protocol untouched.
4. **MCP tools** in a new `api/_mcp-studio/scene-tools.js`, registered the way `catalog-tools.js` is:
   - `scene_get { room, invite?, query?, limit? }`: from the server doc, no browser needed.
   - `scene_add { room, invite?, catalog_id | glb_url | primitive, position?, rotation?, scale?, name? }`, `scene_set { room, invite?, target, patch }`: need an open editor; when none is connected, answer `isError` with "No editor has this room open. Open https://three.ws/scene?room=<id> and try again." Never pretend it worked.
   - `scene_screenshot { room, invite?, width? }`: returns an MCP image content block plus the URL.
   - Access: the room owner through the account the MCP call is signed in with, or an `invite` token whose role is `editor` (`resolveAccess`); a viewer token gets `scene_get` and `scene_screenshot` only. Rate-limit per room and per caller with the existing `api/_lib/rate-limit.js` limits pattern. Tool descriptions say plainly that the scene must be open in a browser for edits.
   - Add the tools to `public/.well-known/mcp.json` metadata if that file lists tools, and to `docs/mcp.md`.
5. **Collab tab affordance**: in the Collab tab, an "Connect an agent" panel that shows the MCP server URL, the room id and an editor invite link, and a copyable config snippet for Claude, Cursor and Grok (remote MCP `server_url` + `server_label` + `authorization`). Revoking links (existing button) also cuts agents off.
6. **Grok angle, key-ready**:
   - Agent tab: when a Grok key is configured server-side, `api/scene/agent.js` can be asked for the `grok-4.7` rung (request field `model: "grok-4.7"`, validated against `GROK_MODELS`), with the free chain unchanged as the default and the fallback.
   - Remote MCP: `scripts/scene-agent-xai-e2e.mjs`, modelled on `scripts/xai-mcp-e2e.mjs`, calls the Responses API with `grok-4.7` and a `mcp` tool pointing at `https://three.ws/api/mcp-studio` with `allowed_tools` set to the four scene tools and a room invite; it prints each tool call. Without a key it must reach xAI and get the documented 401 (prove endpoint, header and body shape), per the no-key rules. Write that command into the doc.
7. **Tests**:
   - `tests/scene-api.test.js`: each op against a headless `Editor` instance (the vendored `Editor` runs under vitest with jsdom as `tests/scene-studio-actions.test.js` shows; if it does not, test the pure parts and cover the rest in the browser spec), one undo per call.
   - `tests/scene-agent-bridge.test.js`: enqueue, claim, result, timeout, viewer token refused for `scene_add`, no-editor error, against the isolated Postgres the collab tests use.
   - A Playwright spec on the collab harness: an editor tab joins a room, a Node MCP client calls `scene_add` (catalog chair) then `scene_set` (move it) then `scene_screenshot`; assert the object exists in the tab, the activity feed names the agent, one Ctrl+Z in the tab removes the move only, and the screenshot URL returns a PNG. Save the screenshot.
8. **Docs**: `docs/scene-studio-agent-mcp.md` (what it does, the design above, tool reference, access rules, limits, the Grok live-proof command, a client config example), linked from `docs/scene-studio-co-editing.md`, `docs/mcp.md` and `docs/grok-sdk.md`; schema addition recorded in `docs/scene-studio-co-editing.md`; roadmap row A2 status and checkbox plus the Grok queue line ticked in `docs/3d-studio-roadmap.md`; `data/changelog.json` entry.

Commit after each of: task 1, task 2, tasks 3 and 4 with their tests, task 5, task 6, tasks 7 and 8.

## Definition of done

- [ ] `npx vitest run tests/scene-api.test.js tests/scene-agent-bridge.test.js tests/scene-collab.test.js tests/mcp-studio.test.js` passes.
- [ ] The Playwright scene-agent spec passes on the local collab harness and its screenshot shows the chair.
- [ ] Local `tools/list` on the studio server includes `scene_get`, `scene_add`, `scene_set`, `scene_screenshot`.
- [ ] `node scripts/scene-agent-xai-e2e.mjs` reaches xAI (documented 401 with no key) and the command is written in `docs/scene-studio-agent-mcp.md`.
- [ ] The Agent tab still passes its own tests and now calls `src/scene-studio/scene-api.js`.
- [ ] Roadmap row A2 shows **Have** and the Grok queue A2 line is ticked.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 017 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No xAI key | Intended. Unit tests use documented Responses API shapes copied from docs.x.ai with their source path; the live call proves the 401; the Agent tab falls back to the free chain with no message change. |
| Remote MCP cannot reach `localhost` | Correct, it cannot. The local proof uses a Node MCP client against the local server; the xAI proof targets the public URL and only needs the 401 until a deploy lands. |
| The vendored `Editor` will not construct under vitest | Test the pure command mapping in vitest and the full path in Playwright. Do not edit `vendor/**`. |
| Two editors race for one request | The claim rule (lowest visible editor client id, 20 s re-claim) decides; the test covers it. |
| A screenshot is large | Persist it as an image file and return its URL plus a downscaled inline image block; never store image bytes in the Yjs document. |
| `/home` is full | `git worktree add /tmp/studio-017 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5017 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
