# Navmesh and `walk_to`: agents walk around obstacles to a goal, by click, by MCP, and by voice through Grok

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/015-studio-w3-navmesh-and-walk-to.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/015-studio-w3-navmesh-and-walk-to.md`.

**Priority:** P1 (Now) · **Area:** 3D studio, interactive worlds, agents, Grok · **Dev port:** 5015 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W3 ("Navigation mesh and pathfinding", Gap, M, Now) plus its "Grok build queue (2026-12-18)" item "W3 Voice 'walk to' for agents: navmesh is ours, Grok realtime voice function tools issue the command"

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/015-studio-w3-navmesh-and-walk-to` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/015-studio-w3-navmesh-and-walk-to`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5015 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/015-studio-w3-navmesh-and-walk-to.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W3 " docs/3d-studio-roadmap.md

# Has any navmesh work landed?
ls src/shared/navmesh/ 2>&1
grep -n "registerNavmesh\|findPath\|three-pathfinding" src/game/npc/nav-graph.js
grep -n "three-pathfinding\|recast" package.json
grep -rn "walk_to\|walkTo" src/ api/ --include=*.js | grep -v node_modules | head

# The remote-control channel for a running /walk page
sed -n 1,40p "api/walk/control/[action].js"
grep -n "control=\|controlSession\|/api/walk/control" src/walk.js | head

# Grok Voice function calling: present or missing?
grep -n "function_call\|tools\|onToolCall\|tool_choice" src/voice/grok-realtime.js
grep -n "buildSessionConfig\|tools" api/_lib/grok-voice.js | head
npx vitest run tests/grok-voice-realtime.test.js tests/grok-voice-session.test.js tests/grok-voice-element.test.js 2>&1 | tail -5

# Which MCP server already carries authenticated agent or avatar tools?
grep -ln "authenticateBearer\|getSessionUser" api/mcp*.js api/_mcp*/*.js 2>/dev/null | head

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **No navmesh baker exists** (checked 2026-12-18). `src/game/npc/nav-graph.js` (158 lines) is a deterministic navigation graph for the `/play` crowd. It already exposes `NavGraph.registerNavmesh({ geometry, zoneId })` and an async `findPath(from, to)` that lazy-imports `three-pathfinding` (^1.3.0, already in `package.json`) once a navmesh is registered. Its header says "When W01 ships a real navmesh it registers it via `registerNavmesh()`": this order's bake output is that navmesh.
- `three-pathfinding` consumes a navmesh geometry but cannot bake one from arbitrary scene geometry. Baking needs Recast. `@recast-navigation/core` and `@recast-navigation/three` (MIT, WASM, latest 0.44.0 on 2026-12-18) bake from three.js meshes (`threeToSoloNavMesh`), query paths (`NavMeshQuery.computePath`) and export a navmesh as bytes. It is an open-source library, not a paid API: lazy-import it so it never lands on a page that does not bake or walk.
- **The `/walk` remote-control channel** (`api/walk/control/[action].js`): `POST /api/walk/control/session` (avatar owner auth) returns `{ sessionId, controlToken, controlUrl, expiresAt }`; `POST /api/walk/control/move` `{ sessionId, x, z, speed?, key? }` enqueues a move; also `gesture`, `say`, `env`; `GET .../state` returns the live position. The walk page opened as `/walk?control=<sessionId>&ck=<controlToken>` (consumer near line 5590 of `src/walk.js`) drains the queue and applies commands. Today a move goes toward the point under the character controller (`PhysicsWorld` in `src/physics/physics-world.js`), which slides along walls but does not plan around them.
- **Avatar locomotion pieces:** `src/animation-state-machine.js` (pure; `fire('walk')` and `fire('walk-end')` crossfade idle and walk), `src/animation-manager.js`. The corner companion has click-to-walk across the page (`src/walk-companion-click-to-walk.js`), which is DOM-space and out of scope.
- **Scene Studio** (`src/scene-studio/`, Agent tab tools in `agent-tab.js`) and the vendored player (`vendor/js/libs/app.js`) have no navigation. Scene Forge traits include `navigable: true | 'walkable' | 'blocked'` and `agent: { behavior, waypoints, target, ... }` (`api/_lib/scene-forge/three-live-guide.md`): use the same `navigable` vocabulary.
- **Grok Voice:** `/voice/grok` is live (`pages/voice-grok.html`, broker `api/voice/grok/session.js` and `api/_lib/grok-voice.js` with `buildSessionConfig`, client `src/voice/grok-realtime.js`, `GrokRealtime`). On 2026-12-18 the client's `_onMessage` handled transcripts, audio, `response.done` and `error` but no tool events, and the constructor took no `tools`. The client sends `session.update` with `_sessionPayload()`, which spreads the broker's session object, so function tools can be added on the client without changing the broker. Read `docs/voice-grok.md` and `docs/grok-sdk.md`. The xAI docs are reachable through the `xai-docs` MCP server in `.mcp.json` or `npm run sync:xai-docs` (writes `docs/vendor/xai-docs/`). The official SDK README shows `session.update` carrying `tools: [{ type: 'function', name, description, parameters }]`, then `response.function_call_arguments.done` with `call_id` and `arguments`, answered by `conversation.item.create` of type `function_call_output` plus `response.create`. Use only event shapes the docs show.
- **Grok function calling may land from another campaign too** (the grok-world work plans the same capability in the same file). This order does not wait for it. If Step 0 finds function-call support in `src/voice/grok-realtime.js`, use it as it is. If it is missing, add the minimal handler in that file yourself, with exactly this API so whichever change lands second finds it and merges cleanly: constructor options `tools` (array) and `onToolCall(name, args, callId)` (async, returns a JSON-safe result); `_sessionPayload()` adds `tools` and `tool_choice: 'auto'` only when `tools` is given, so every existing caller is byte-for-byte unchanged; handle `response.function_call_arguments.done`; de-duplicate by `call_id`; bad JSON in `arguments` becomes an error output, never a throw; send `function_call_output` then `response.create`, but no second `response.create` while a reply is already active after a barge-in; emit a `tool` event `{ name, args, status, ms }`; never block the audio path on a tool. Say in the report which case you found.

### Shared scene-component contract (check, then reuse or create)

Several studio orders attach data-driven components (physics, behaviors, audio, particles, in-world UI, navigation) to scene objects. They meet in one small registry so Scene Studio, published builds and `<three-scene>` all run the same code. This order may be the first to need it, or another order may have built it already; Step 0 tells you which.

- Paths: `src/shared/scene-components/index.js` (registry) and `src/shared/scene-components/runtime.js` (runner), test `tests/scene-components.test.js`. Does not exist yet (checked 2026-12-18).
- Data lives on `object.userData.components.<name>` as plain JSON, so it survives Scene Studio autosave (`editor.toJSON()`), the collab Yjs document, the publish zip and GLB export (`extras`).
- Registry API: `registerComponent(name, { schema, defaults, attach(object, data, ctx) -> handle, detach(handle, ctx), update?(handle, dt, ctx) })`, `getComponent(name)`, `listComponents()`. `schema` is a small JSON-schema-style field list used to render editor panels and validate agent input.
- Runtime API: `createSceneRuntime({ scene, camera, renderer, domElement })` returns `{ start(), update(dt), stop(), dispose(), services }`. `start` walks the scene and attaches every registered component found in `userData.components`; `stop` detaches in reverse order and restores the scene; `ctx` is `{ scene, camera, renderer, domElement, runtime, services }`, where `services` is a `Map` components use to share one singleton each (one physics world, one audio listener, one pointer raycaster).
- Field names follow the three-live trait vocabulary in `api/_lib/scene-forge/three-live-guide.md` where a trait exists (`physics`, `joint`, `audio`, `particles`, `navigable`, `zone`, `character`), so a Scene Forge trait and a Scene Studio component mean the same thing.
- If Step 0 finds the registry: register into it and change its API only additively. If it is missing: create exactly the API above with its test, commit and push it on its own first (`feat(scene-components): shared component registry and runtime`), then build on it. Another order may create it in parallel: on a rebase conflict keep one copy and merge both sides' additions.
- Scene Studio play hook: the vendored player is `src/scene-studio/vendor/js/libs/app.js` (`APP.Player`; `await renderer.init()` path for `WebGPURenderer`, `WebGLRenderer` otherwise), copied to `public/scene-studio/app/app.js` for the publish zip, and started by `src/scene-studio/vendor/js/Player.js` on `signals.startPlayer` (`player.load(editor.toJSON()); player.play()`). If Step 0 finds no hook, add the smallest one: an optional `runtimeFactory` option on `APP.Player` (both copies, kept identical) that is called after `load`, ticked inside the update loop and disposed on `stop`; `Player.js` passes `createSceneRuntime`. The publish zip keeps working without it. Record the change in `src/scene-studio/vendor/README.md`, which lists every local change to vendored files.

## Tasks

1. **Bake and query** in `src/shared/navmesh/`: `bake.js` `bakeNavmesh(scene, { agentRadius, agentHeight, maxClimb, maxSlope, cellSize })` collects walkable geometry (static meshes, plus anything with `userData.components.navigable` = `walkable`; `blocked` objects and dynamic physics bodies become obstacles), bakes with Recast, and returns `{ navmesh, debugGeometry, bytes, stats }`; `query.js` `findPath(navmesh, from, to)` returns waypoints or `{ unreachable: true, nearest }`, and `closestPoint`. Bakes over about 50 ms run in a Web Worker. `bytes` round-trips (`loadNavmesh(bytes)`) so a baked scene saves its navmesh.
2. **`walkTo` for avatars** in `src/shared/navmesh/walk-to.js`: `walkTo(avatar, target, { navmesh, speed, onStep, signal })` follows the path with smooth steering and arrival easing, turns the avatar to its heading, fires `walk` and `walk-end` on the avatar's state machine when it has one, resolves `{ status: 'arrived', distance_m, ms }`, rejects with `unreachable` or `cancelled`. With a `PhysicsWorld` character it moves through the controller so collisions stay real.
3. **The `navigable` component** registered in the scene-component registry, and NavGraph integration: when a scene is baked in a world that uses `src/game/npc/nav-graph.js`, pass the bake's geometry to `registerNavmesh()` so its `findPath()` upgrades in place.
4. **Scene Studio:** a Navigation panel with "Bake navmesh", a debug overlay toggle, the bake stats, and per-object `navigable` (walkable or blocked). In Play, clicking the floor makes the first avatar in the scene walk there (an object with `userData.components.agent`, or the first skinned mesh). Agent tab tools `bake_navmesh` and `walk_to` (object name, target object name or x, y, z).
5. **`/walk` control path:** when the environment has a baked navmesh, a `move` command plans a path and walks it instead of heading straight for the point; `state` reports `walking`, `arrived` or `unreachable`. Bake the walk environments once at load (in a worker) and cache by environment id.
6. **MCP tools** to move an agent through a world, in the MCP server Step 0 shows already authenticates avatar owners: `walk_session_open` (avatar id; returns `controlUrl` for the owner to open), `walk_to` (session id, x and z or a named landmark), `walk_state`. They wrap the existing control endpoints; do not add a second queue. Register them with the server's normal annotations and add them to that server's docs and tool list tests.
7. **Voice "walk to" with Grok:** on `/walk`, a "Talk" control that opens a `GrokRealtime` session with three function tools run in the browser: `walk_to({ place?: string, x?: number, z?: number })`, `list_places()` (named landmarks of the current environment plus named scene objects), `stop_walking()`. The tool returns at once with `{ status: 'walking', place, eta_s }` so Grok keeps talking, and the page tells Grok nothing false: "arrived" is only spoken after the walk resolved. Add function-call support to `GrokRealtime` as described above if Step 0 found it missing. Keep `/voice/grok` and the `voice-provider="grok-realtime"` embed unchanged (their existing tests must pass untouched). Provide a "Type instead" input that sends the same text as a user turn (accessibility path and test harness).
8. **No-key proof** per `prompts/finish/_context/grok-startups-00-CONTEXT.md`: unit tests drive `GrokRealtime` with the documented event shapes (copied into fixtures with their doc path), including duplicate `call_id`, bad JSON and a barge-in during a tool; one live call that reaches xAI and gets its documented 401 or 400; the page's no-key path shows an honest message.
9. **Docs:** `docs/navmesh.md` (bake parameters, `walkTo`, the component, Scene Studio panel, the `/walk` behavior, the MCP tools with an example, the voice tools and the live-proof command). Link it from `docs/scene-studio.md` and `docs/voice-grok.md`, add a row to `docs/grok-sdk.md` (realtime function tools used). Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/navmesh*.test.js tests/grok-voice-realtime.test.js tests/grok-voice-session.test.js tests/grok-voice-element.test.js` passes; the navmesh tests bake a real scene with a wall between start and goal and assert the path goes around it (no waypoint inside the wall's bounds) and that a sealed-off goal returns `unreachable`.
- [ ] A `GrokRealtime` test feeds a documented `response.function_call_arguments.done` event and asserts the `function_call_output` and `response.create` it sends; constructing `GrokRealtime` without `tools` sends the same `session.update` as before (asserted).
- [ ] Playwright on `http://localhost:5015/scene`: bake, Play, click behind a wall, the avatar arrives around it. Screenshot under `prompts/finish/_context/studio-shots/w3/`.
- [ ] Playwright on `/walk?control=...` against the local API (or the control queue fed directly in a test): a queued `move` behind an obstacle ends with `state` = `arrived`.
- [ ] Playwright on `/walk` "Type instead": "walk to the fountain" (or a landmark `list_places` really returns) triggers the `walk_to` tool path with the xAI socket stubbed only at the network boundary using the documented fixtures, and the avatar moves.
- [ ] The MCP tools appear in that server's `tools/list` (curl on the dev server) and have tests.
- [ ] `docs/navmesh.md` exists with the live-proof command; changelog updated; roadmap row W3 and the Grok queue line ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| Recast WASM will not load in Vitest | Load it the way its README shows for Node (`await init()` from `@recast-navigation/core`); if the test runner still fails, run the bake tests with `node --test` and keep them in the suite. |
| No microphone in a headless session | Use the "Type instead" path. It sends a normal user turn through the same session. |
| Live Grok calls are not possible here | Follow the no-key proof rules. Build the whole feature anyway; do not mention the key in the report. |
| Function calling already landed from another order with a different shape | Use what is on main and adapt your page to it. Do not add a second handler. |
| `/api/walk/control/session` needs an owner login | Use the QA account per the `self-unblock-playbook` skill, or test the page side by feeding the drained command shape directly. |
| A walk environment has no named landmarks | `list_places` returns named scene objects and compass points relative to the avatar; never invent places. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/015-studio-w3-navmesh-and-walk-to main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5015` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/015-studio-w3-navmesh-and-walk-to`, log the state in the progress file, delete the ref later once the work is on main. |
| You want to see it in production | Owner step. Put the deploy command (`deploy/oracle/up.sh` per `docs/ops/oracle-production.md`) in the owner message; never run it. |

## Report

End the session with exactly this, nothing else:

1. **Step 0 output:** the measured starting state in a few lines (what already existed, what was missing).
2. **Commits pushed:** each hash with its subject, and `git log threews/main --oneline -5`.
3. **Tests:** the commands you ran and their pass/fail summary; screenshots or recordings with their paths.
4. **Live vs main:** what is only on main (everything, until the owner deploys) and what `curl -s https://three.ws/api/version` reported.
5. **Owner steps (one batched list):** deploys, publishes or anything else gated, each with its exact command.
6. **Judgment calls:** one line each.
7. **Found, not fixed:** bugs outside this order's scope, with file paths.
