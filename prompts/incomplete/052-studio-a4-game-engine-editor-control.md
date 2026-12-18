# 052 studio A4: An agent drives a game engine editor (Godot first, then Unity and Unreal) on the bridge contract

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/052-studio-a4-game-engine-editor-control.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P2 (Next) · **Area:** engine bridges, MCP · **Size:** L · **Dev port:** 5052 (only if you serve a docs page locally) · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row A4 ("Agent drives a game engine editor: scenes, objects, scripts (create and edit), console logs, play mode, tests"; Today: "Engine bridges import Forge models (`docs/engine-bridges.md`)"; To do: "Editor-control MCP for each supported engine, on the same bridge contract")

The goal: a developer has their game open in the engine editor. Their agent (Claude, Cursor, Grok Build, any MCP client) reads the open scene tree, adds and edits nodes, creates and edits scripts, reads the editor console, enters and leaves play mode, runs the project's tests, and pulls a Forge model or a catalog asset straight into the scene. One MCP server speaks to whichever engine is open through one written contract, so each engine bridge is a thin adapter.

**First slice if the session runs out** (ship this, tested, before anything else): the contract written down, the local MCP server, and the Godot adapter with scene read, node add and edit, script create and edit, console log tail, play and stop, and Forge import, proven against a real Godot 4 editor on this machine. Unity and Unreal adapters follow as later slices on the same contract.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- This row is sized **L** (a month or more of work). If it cannot all land in this session, ship the first slice named under Tasks as a usable, tested feature on `main`, then log exactly what is left in the progress log. The order stays runnable: the next run's Step 0 finds what shipped and continues from there.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-052` (not a branch) and delete it (`git push threews :refs/wip/studio-052`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5052 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 052, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "052" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- packages/godot-bridge/ packages/unity-bridge/ packages/unreal-bridge/ specs/ENGINE_BRIDGE.md docs/engine-bridges.md
ls packages/engine-mcp specs/ENGINE_EDITOR_CONTROL.md packages/godot-bridge/addons/three_ws_bridge/editor_control.gd 2>&1   # an earlier run?
git show HEAD:specs/ENGINE_BRIDGE.md | grep -n "^#"
which godot godot4 || ls /tmp/godot*/Godot* 2>/dev/null
which dotnet || echo "no dotnet (Unity adapter compiles only inside Unity anyway)"
```

Read the progress log entries for order 052: if the Godot slice shipped, continue with the next adapter.

## What is known (re-verify)

- **Contract today** `specs/ENGINE_BRIDGE.md` (Engine Bridge Spec v1): sections Auth, Catalog browse, Generate (and upload a local reference image), Poll, Download the GLB, Import settings (`generate_colliders`, `import_materials`, `scale`, `destination`), "What a bridge must never do", Conformance. It covers importing Forge models, not editor control. Overview: `docs/engine-bridges.md`.
- **Godot** `packages/godot-bridge/`: Godot 4 addon `addons/three_ws_bridge/` (`plugin.gd` is an `@tool` `EditorPlugin` that builds a dock in code and keeps the API key in EditorSettings, `three_ws_client.gd`, `forge_importer.gd` using Godot's own `GLTFDocument`), example project, headless smoke test `test/smoke_test.gd` run as `godot --headless --path packages/godot-bridge --script test/smoke_test.gd`.
- **Unity** `packages/unity-bridge/` (UPM: `Editor/ThreeWsForgeWindow.cs`, `Runtime/ThreeWsClient.cs`, `Runtime/ThreeWsForgeImporter.cs` with glTFast) and **Unreal** `packages/unreal-bridge/` (plugin with `ThreeWsBridge` runtime and `ThreeWsBridgeEditor` modules, Interchange glTF, `Private/Tests/ThreeWsClientTests.cpp`).
- **Pattern to follow for a local MCP server that drives a desktop tool**: `packages/blender-mcp` (`@three-ws/blender-mcp`: stdio MCP server, tools in `src/tools/`, tests with a real MCP client over stdio in `test/*.test.mjs` that skip when the tool is not installed, README with client configs, `server.json` for the MCP Registry, `smithery.yaml`). Reuse its structure, its catalog and Forge client code where it fits (`src/lib/forge.js`, `src/lib/assets.js`), and its testing approach.
- No engine-control package exists yet (checked 2026-12-18: no `packages/engine-mcp`, no `specs/ENGINE_EDITOR_CONTROL.md`).

## Design (decided; record it in the spec)

- **Editor control contract** `specs/ENGINE_EDITOR_CONTROL.md` (v1), engine-neutral: transport is a WebSocket the editor plugin serves on `127.0.0.1` only, a per-editor-session token written to a mode-600 discovery file (path per OS and engine, listed in the spec), JSON-RPC 2.0 messages. Methods: `editor.status` (engine, version, project path, open scene, play state), `scene.tree` (nodes or game objects with type, path or id, transform, attached script, components, filtered by root and depth), `scene.add` (type, parent, name, transform, properties), `scene.set` (path, properties), `scene.remove`, `scene.save`, `script.create` (path, language, source, attach to), `script.read`, `script.edit` (whole-file replace or a unified diff), `console.tail` (since cursor, level filter), `play.start`, `play.stop`, `tests.run` (the engine's test runner when present: GUT for Godot, the Unity Test Framework, Unreal Automation; returns pass, fail and messages), `asset.import` (a GLB URL or a Forge job id, with the four import settings from Engine Bridge Spec v1), `viewport.screenshot`. Every mutation is an undoable editor action where the engine has an undo system (Godot `EditorUndoRedoManager`, Unity `Undo`, Unreal transactions).
- **One MCP server** `packages/engine-mcp` (`@three-ws/engine-mcp`): discovers running editors from the discovery files, exposes MCP tools named `engine_status`, `engine_scene_tree`, `engine_add`, `engine_set`, `engine_remove`, `engine_save_scene`, `engine_script_create`, `engine_script_read`, `engine_script_edit`, `engine_console`, `engine_play`, `engine_stop`, `engine_run_tests`, `engine_import_model`, `engine_screenshot`, with an `editor` argument when several are open. Forge generation reuses the Engine Bridge Spec v1 flow (the API key from `THREE_WS_API_KEY`).
- **Safety**: loopback only, token on every call, script edits land in the project folder only (path checks against the project root), no shell execution method in the contract.

## Tasks

1. **Spec** `specs/ENGINE_EDITOR_CONTROL.md` as designed, with a conformance checklist like Engine Bridge Spec v1's, linked from `specs/ENGINE_BRIDGE.md` and `docs/engine-bridges.md`.
2. **MCP server** `packages/engine-mcp/` modelled on `packages/blender-mcp` (package.json with `bin`, `src/index.js`, `src/lib/discovery.js`, `src/lib/rpc-client.js`, `src/tools/*.js`, README with configs for Claude, Cursor and Grok Build, `server.json`, LICENSE). Unit tests for discovery, the RPC client (against an in-process WebSocket server speaking the contract), argument validation and path checks.
3. **Godot adapter** `packages/godot-bridge/addons/three_ws_bridge/editor_control.gd` (plus small helpers), started from `plugin.gd` behind a dock toggle "Allow agent control" (off by default, shows the token, writes the discovery file). Use `TCPServer` + `WebSocketPeer`, `EditorInterface` for the edited scene root, `EditorUndoRedoManager` for undoable changes, `ScriptEditor` / `ResourceSaver` for scripts, `EditorInterface.play_main_scene()` / `stop_playing_scene()`, and the editor log for `console.tail` (capture through a custom `Logger` if the Godot version supports it, otherwise the Output panel's text; record which in the spec). `tests.run` calls GUT when the project has it and answers "no test runner in this project" otherwise. `asset.import` reuses `forge_importer.gd`.
4. **Real test, Godot**: download a Godot 4 Linux editor binary into `/tmp` if none is installed, open `packages/godot-bridge` (or a copy under `/tmp`) in the editor under `xvfb-run` with the plugin enabled and control allowed by a startup script, then run `packages/engine-mcp/test/godot-live.test.mjs` over a real MCP stdio connection: status, scene tree, add a `MeshInstance3D`, set its transform, create and attach a script, read the console line that script prints in play mode, start and stop play, import a catalog GLB (free, no key) with colliders, screenshot. Skips cleanly when Godot cannot run, like `blender-mcp`'s live test.
5. **First slice checkpoint**: docs (task 7 parts for Godot), changelog, push, progress log. Continue only after this is on `main`.
6. **Unity adapter** `packages/unity-bridge/Editor/EditorControl/*.cs` on the same contract (a `[InitializeOnLoad]` server on the editor update loop, `Undo` for changes, `AssetDatabase` for scripts, `EditorApplication.isPlaying`, `Application.logMessageReceived` for the console, Test Runner API for tests). It cannot be compiled without Unity here: keep it small, mirror the Godot behaviour method by method, and mark it "untested in an editor" in its README until someone runs it; never claim it works. Then the **Unreal adapter** the same way in the `ThreeWsBridgeEditor` module. Each is its own commit and progress-log entry.
7. **Docs**: an "Agent control of the editor" section in `docs/engine-bridges.md` and each bridge README; `packages/engine-mcp/README.md`; a new row in `integrations/README.md` beside the Blender MCP note; `STRUCTURE.md` row for the new package; roadmap row A4 status and checkbox in `docs/3d-studio-roadmap.md` (**Partial** with "Godot" until the other adapters are proven in an editor); `data/changelog.json` entry. Publishing `@three-ws/engine-mcp` to npm and the MCP Registry is an owner step.

Commit after each of: task 1, task 2 with its tests, task 3, task 4, task 5 checkpoint, each adapter in task 6, task 7.

## Definition of done

- [ ] `cd packages/engine-mcp && npm test` passes (unit tests).
- [ ] `node --test packages/engine-mcp/test/godot-live.test.mjs` passes against a real Godot 4 editor under Xvfb (not skipped); output and screenshot path in the report.
- [ ] `specs/ENGINE_EDITOR_CONTROL.md` exists and is linked from `specs/ENGINE_BRIDGE.md` and `docs/engine-bridges.md`.
- [ ] The existing Godot smoke test still runs (`godot --headless --path packages/godot-bridge --script test/smoke_test.gd` with or without a key, as its README says).
- [ ] Roadmap row A4 states exactly which engines are proven.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 052 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No Godot on this machine | Download the official Godot 4 Linux editor zip into `/tmp`; it is one binary, no install. |
| No display for the editor | `xvfb-run -a` with software GL (`LIBGL_ALWAYS_SOFTWARE=1`), or Godot's `--rendering-driver opengl3` with Mesa llvmpipe. |
| Unity or Unreal cannot run here | Write the adapters to the contract, mark them untested in an editor in their READMEs, keep the roadmap row **Partial**, and log what a person with the engine must run. |
| GUT is not in the test project | Add GUT to a copy of the example project under `/tmp` for the test only, or test the "no test runner" answer; never vendor GUT into the bridge without checking its licence (MIT). |
| npm or MCP Registry publish | Owner step; write the exact commands in the owner message. |
| `/home` is full | `git worktree add /tmp/studio-052 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5052 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
