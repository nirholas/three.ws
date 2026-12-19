# 001 grok-world-01: Talk a 3D world into existence with Grok Voice

**How to run:** paste this whole file into a fresh Claude Code chat at the root of this repo, or say "run prompts/incomplete/001-grok-world-01-talk-a-world.md". It is self-contained.

Filed 2026-12-18 by the owner's decision to focus on Grok / SpaceXSI and Coinbase. Handoff log: [../finish/_context/grok-world-PROGRESS.md](../finish/_context/grok-world-PROGRESS.md). Append to it when you stop, finished or not.

## Operating clause (binding)

- Finish 100%. Never end with a question, a plan you did not execute, or "next steps" an agent could have done.
- Follow CLAUDE.md. The rules that bite most often here: no mocks or fake results in product code, no TODOs, no em-dash characters anywhere, bug fixes are test-first, commit by explicit path (other agents share this worktree), and commit and push to `main` after every verified piece (CLAUDE.md "Git").
- Production deploys, X posts and anything that contacts xAI, X or Cursor people are owner steps. Batch them into one message at the end.
- CLAUDE.md "The xAI key is held on purpose" applies in full: build key-ready, prove it with the no-key rules in [../finish/_context/grok-startups-00-CONTEXT.md](../finish/_context/grok-startups-00-CONTEXT.md), and do not raise the key in your report.
- Keep this demo additive. `/voice/grok` and the `voice-provider="grok-realtime"` embed must behave exactly as before.

## The goal

A visitor talks to Grok out loud and Grok builds a 3D world around its own 3D body while the conversation continues. "Put a wooden table here." A table appears. "Add a crystal dragon on it." Grok says it is making one, keeps talking, and the dragon appears when it is ready. "Make it night." The lighting changes. No typing.

It must be good enough to record as a 30-second, one-take clip that makes people say "I didn't know Grok could do that". Smoothness, speed and honesty matter more than features.

## To-do (tick in the PROGRESS log as you go)

- [ ] Step 0: measure the current state
- [ ] T1: confirm how Grok Voice realtime takes tools, record the answer
- [ ] T2: world tools module (find, make, place, remove, clear, set lighting)
- [ ] T3: function-call support in `GrokRealtime`
- [ ] T4: props in the scene (add, remove, clear, auto-layout, scale-in)
- [ ] T5: the `/voice/grok/world` page
- [ ] T6: world-builder session instructions and the broker's `mode: "world"`
- [ ] T7: limits and safety (generation cap, session cap, prop cap)
- [ ] T8: record a clip (canvas plus both voices to a downloadable file)
- [ ] T9: tests
- [ ] T10: docs, changelog, the 30-second shot list
- [ ] T11: final verification and the single owner message

## Step 0: re-derive the current state (do this first, trust nothing below)

Status lines rot. Measure, and skip what already shipped.

```bash
git pull --rebase
ls prompts/finish/_context/grok-world-PROGRESS.md && tail -40 prompts/finish/_context/grok-world-PROGRESS.md
git log --oneline -15 -- src/voice/ api/_lib/grok-voice.js api/voice/grok/ pages/voice-grok*.html
grep -n "tools\|function_call" src/voice/grok-realtime.js api/_lib/grok-voice.js
grep -rn "voice-grok" vite.config.* server* api/_lib/routes* 2>/dev/null | head   # how /voice/grok maps to pages/voice-grok.html
npx vitest run tests/grok-voice*.test.js tests/stream-speech-player-lipsync-offset.test.js
curl -s https://three.ws/api/mcp-studio -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 400
df -h /home /tmp
```

What was true on 2026-12-18 (verify, do not trust):

- `/voice/grok` is live: [pages/voice-grok.html](../../pages/voice-grok.html), broker [api/voice/grok/session.js](../../api/voice/grok/session.js) and [api/_lib/grok-voice.js](../../api/_lib/grok-voice.js) (mints a short-lived client secret; `buildSessionConfig` returns `instructions`, `voice`, `turn_detection: server_vad`), client [src/voice/grok-realtime.js](../../src/voice/grok-realtime.js) (`GrokRealtime`: mic at 16 kHz, barge-in, reconnect, latency marks; `_onMessage` handles transcript, audio, `response.done` and `error`, and **no tool events at all**), lip sync in [src/voice/stream-speech-player.js](../../src/voice/stream-speech-player.js). Read [docs/voice-grok.md](../../docs/voice-grok.md) in full.
- The free studio MCP server `https://three.ws/api/mcp-studio` offers 21 tools. The ones this demo uses: `search_catalog` (free, no account; `q`, `kind` = object | character | animation; returns ids, titles, licenses, CDN GLB urls), `get_catalog_item`, `forge_free` (text to textured GLB; `prompt`, `tier` draft | standard | high; needs a signed-in three.ws account; may return `status: "pending"` with a `job_id`), `check_job` (`job_id`), `look_at_model`.
- `<agent-3d>` has no API for adding props to its scene ([docs/web-component.md](../../docs/web-component.md): attributes, `lookAt`, `play`, `speak`, `environment` presets or a 360 photo, `<agent-stage>` for several agents). T4 adds one.
- [docs/grok-sdk.md](../../docs/grok-sdk.md) maps the official SDK to this repo. [docs/grok-roadmap.md](../../docs/grok-roadmap.md) item 1 already names "a voice avatar could make a 3D model while it talks".
- If `/home` is full, work in a worktree under `/tmp` (see CLAUDE.md "Known traps" and the workspace notes) and keep build output there.

## T1: how realtime voice takes tools

Read the speech-to-speech and realtime pages of the xAI docs (the `xai-docs` MCP server in `.mcp.json`, or `npm run sync:xai-docs` then `docs/vendor/xai-docs/`). The official SDK README shows `session.update` carrying `tools: [{ type: "function", name, description, parameters }]`, then `response.function_call_arguments.done` with `call_id` and `arguments`, answered by `conversation.item.create` of type `function_call_output` plus `response.create`.

Decide and record in the doc (T10):

1. **Browser-run function tools are the primary path.** Placement happens in the visitor's browser, so the browser must run the tools, call `/api/mcp-studio` itself and place the result. Server-side remote MCP cannot put a model in the visitor's scene.
2. Whether a native `{ type: "mcp" }` tool is accepted in a realtime session. Note the answer with the doc path. Do not build on it in this order.
3. Whether a conversation item can be injected mid-session (for "the dragon is ready") and with which role. If there is no documented way, the finished model is placed silently and the avatar turns to look at it.

Use only event shapes that appear in the xAI docs or the SDK README. Copy them into the test fixtures with their source path.

## T2: world tools module

Create `src/voice/world-tools.js`. It exports the tool schemas (one source of truth, also imported by the broker in T6) and a dispatcher `runWorldTool(name, args, ctx)` that returns a small JSON-safe result for the model (ids, titles, what was placed). Never return whole MCP payloads to the model.

| Tool | Does | Notes |
|---|---|---|
| `find_object` | `search_catalog` with `kind: "object"`, then places the best match | Instant path. Returns the title placed and up to 3 alternatives. Ask for the CC0 licence and keep it for credits. |
| `make_object` | `forge_free` with `tier: "draft"` | Returns at once with `{ status: "making", job_id, eta_s }` so Grok keeps talking. Polls `check_job` in the background at the suggested interval and places the GLB when done. One retry on failure, then reports it honestly. |
| `place_object` | Moves a placed prop: `where` = left, right, front, behind, center, on_top_of `<prop id>` | Uses the layout slots from T4. |
| `remove_object` | Removes one prop by id or by a title match | |
| `clear_world` | Removes every prop | |
| `set_lighting` | Sets the `environment` attribute to a built-in preset | Map day, sunset, night and studio to presets that exist (list them in Step 0). Never a free URL from the model. |

JSON-RPC calls go to same-origin `/api/mcp-studio` (Streamable HTTP, POST, `accept: application/json, text/event-stream`; parse an SSE `data:` line when one comes back). Timeouts: 6 s for catalog calls. A failed call returns `{ error: "<plain sentence>" }` to the model, never a made-up object.

## T3: function calls in `GrokRealtime`

In [src/voice/grok-realtime.js](../../src/voice/grok-realtime.js):

- Accept an optional `tools` array and `onToolCall(name, args, callId)` handler in the constructor. Include `tools` and `tool_choice: "auto"` in `_sessionPayload()` only when given, so every existing caller is unchanged.
- Handle the documented function-call events from T1. De-duplicate by `call_id`. Parse arguments defensively (bad JSON becomes an error output, not a throw).
- Send `function_call_output` then `response.create` when the handler resolves. If the visitor barged in, still send the output but not a second `response.create` while a reply is active.
- Emit a `tool` event (`{ name, args, status, ms }`) so the page can show the activity feed and the tests can assert it.
- Never block the audio path on a tool.

## T4: props in the scene

Find the smallest documented way to put extra GLBs into the avatar's scene: locate the viewer's three.js scene from `<agent-3d>` (grep the element source under `src/` for the GLTF loader and the scene object). Add public methods to `<agent-3d>`: `addProp(url, opts) -> id`, `moveProp(id, slot)`, `removeProp(id)`, `clearProps()`, plus `agent:prop-added` and `agent:prop-removed` events. Document them in [docs/web-component.md](../../docs/web-component.md).

- Normalise size from the bounding box (a sensible target height per kind, max footprint), sit the model on the floor, place it in the next free slot on an arc in front of and beside the avatar, never inside the avatar or the camera.
- A short scale-in (about 300 ms) when a prop appears. No pop-in of a half-loaded model.
- Cap at 12 props. Dispose geometry, materials and textures on removal. Check the GPU memory does not grow across 30 add and remove cycles.
- Turn the avatar's gaze to each new prop for a moment.
- Catalog CDN urls must load cross-origin. If a host lacks CORS, report it in the tool result rather than failing silently.

## T5: the page

Add `/voice/grok/world` as a new page (copy the routing and the head, nav and theme boot of [pages/voice-grok.html](../../pages/voice-grok.html); keep the existing page untouched).

- Large stage with the avatar and its props, the mic controls from the existing page (hold to talk and open mic), a live transcript, and an activity feed: each tool call with its title, status (finding, making 40 s, placed, failed) and the CC0 credit.
- A "Type instead" input that sends the same text as a user turn. It is the accessibility path and the test harness.
- Three starter chips the visitor can say or click ("Put a wooden table here", "Add a glowing crystal dragon on it", "Make it night").
- Honest states: signed out (sign-in prompt), engine unavailable (the broker's 503 message, and the page explains the world builder needs Grok Voice), generation limit reached.
- Meta tags, JSON-LD and breadcrumb like the existing page. Add the page to the sitemap and nav the way other voice pages are listed.

## T6: session instructions and the broker

- Extend `buildSessionConfig` in [api/_lib/grok-voice.js](../../api/_lib/grok-voice.js) with `mode: "world"`: it adds the world tools (imported from T2) and appends world-builder instructions. `POST /api/voice/grok/session` accepts `mode` in the body and validates it. Without `mode` the response is byte-for-byte what it was.
- Instructions (keep them short, it is a voice): replies of one or two sentences; always try `find_object` before `make_object`; say "making it now" and keep talking while a generation runs; never say an object is there until its tool returned placed; offer the alternatives when the match is weak; keep the existing crisis instructions first.

## T7: limits and safety

- At most 3 `make_object` generations per session and 10 per user per day (reuse the broker's per-user rate limiting and the existing forge limits; do not invent a parallel system).
- End the session after 10 minutes with a spoken goodbye line; the existing per-minute voice cost stays recorded in `usage_events`.
- Prompts to `forge_free` go through the same content checks forge already applies. A refused prompt returns a plain sentence Grok can say.
- Never send the visitor's three.ws session token to any host other than three.ws.

## T8: record a clip

A "Record 30 s" button: `MediaRecorder` over the stage canvas `captureStream()` plus a mixed audio track (Grok's reply audio from the speech player and the visitor's mic) to a WebM the visitor downloads, with a small three.ws watermark in a corner. This is how the owner records the launch clip. Show a clear recording indicator.

## T9: tests

- Unit (vitest): the dispatcher against real recorded MCP responses (capture them now from the live `search_catalog`, `forge_free` pending result and `check_job`, and store them with the date), the function-call handling in `GrokRealtime` against the documented event shapes from T1 (including duplicate `call_id`, bad JSON, barge-in during a tool), `buildSessionConfig` with and without `mode`, and the broker rejecting an unknown `mode`.
- Props: add, move, remove, clear and the 12 cap, plus disposal.
- Browser: load `/voice/grok/world` on the dev server in headless Chromium with SwiftShader WebGL, drive the "Type instead" path with the tool calls stubbed only at the network boundary to recorded real responses, and assert a prop appears in the scene and in the feed. Save a screenshot.
- No-key proof per the grok-startups context: unit tests with documented shapes, one live call that reaches xAI and gets its documented 401 or 400, and the page's no-key path degrading with an honest message. Write the exact live-proof command into the doc.
- Run the existing voice tests again: they must pass unchanged.

## T10: docs and the shot list

- `docs/voice-grok-world.md`: what it does, the flow diagram (browser, three.ws, xAI), the tools, limits, the T1 findings with doc paths, the live-proof command, and how to embed or extend it. Link it from [docs/voice-grok.md](../../docs/voice-grok.md) and add a row to [docs/grok-sdk.md](../../docs/grok-sdk.md) (realtime function tools now used).
- CHANGELOG entry per CLAUDE.md "Changelog and documentation".
- `docs/x-posts/2026-12-grok-talk-a-world-clip.md`: a 30-second shot list for the owner (three spoken lines, what appears after each, where to pause), and a short plain-text post draft in the owner's voice. Facts only: it is three.ws built on Grok Voice; never "partner", "integration with xAI" or anything implying SpaceXSI endorsement. No token mention.

## T11: final verification and the owner message

Run every command in the definition of done, append the PROGRESS entry, push, and end with the report below.

## Definition of done (every line mechanically checkable)

- [ ] `npx vitest run tests/grok-voice*.test.js tests/stream-speech-player*.test.js` passes, and the new world tests pass.
- [ ] `POST /api/voice/grok/session` without `mode` returns the same session object as before (asserted by a test).
- [ ] `src/voice/world-tools.js` exists and its schemas are imported by both the page and `api/_lib/grok-voice.js`.
- [ ] `GrokRealtime` handles the documented function-call event and sends `function_call_output` (test with the documented shape).
- [ ] `<agent-3d>` exposes `addProp`, `moveProp`, `removeProp`, `clearProps`, documented in `docs/web-component.md`.
- [ ] `/voice/grok/world` loads on the dev server, and the headless run places a catalog prop through the typed path (screenshot saved under `prompts/grok-world/_generated/`).
- [ ] `docs/voice-grok-world.md` contains the live-proof command and the T1 findings with doc paths.
- [ ] The shot list and post draft exist under `docs/x-posts/`.
- [ ] `grep -rnP '\\x{2014}' <changed files>` finds nothing.
- [ ] Every commit is pushed to `main`; `git status` shows none of your files left uncommitted.

## Never blocked

| Blocker | Answer |
|---|---|
| No microphone in a headless session | Use the "Type instead" path. It sends a normal user turn through the same session. |
| Live Grok calls are not possible in this session | Follow the no-key proof rules in the grok-startups context. Build the whole feature anyway. |
| `forge_free` is slow, queued or down | The catalog path still works. Grok says the model could not be made right now. Never place a placeholder pretending to be the result. |
| Unsure whether realtime accepts a native MCP tool | It does not matter for this order: browser function tools are the design (T1). |
| A catalog GLB fails cross-origin | Report it in the tool result, skip that item, try the next match. |
| WebGL in headless Chromium | SwiftShader with canvas readback works in this workspace. |
| `/home` is full | Worktree and build output under `/tmp`; commit and push from there. |
| Another agent edits the same files | Commit by explicit path, rebase, keep your diff small in shared files. |
| Deploy | Owner step. Write the exact command from the CLAUDE.md deploy runbook into the owner message. |

## Report format (end the session with this, nothing else)

1. **Shipped:** each to-do item with its commit hash.
2. **Proof:** the test command output summary, the screenshot path, the live-proof command.
3. **T1 findings:** realtime tool support, native MCP in realtime yes or no, mid-session injection yes or no, each with its doc path.
4. **Measured:** time from "find" to a prop on screen (median of 5 typed runs), and the forge draft time seen.
5. **Owner message (one block):** the deploy command, how to record the clip on production, and the shot list path.
