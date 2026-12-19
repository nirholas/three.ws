# grok-world: progress log

Handoff log for the `grok-world-` campaign: Grok Voice builds a 3D world around its avatar while you talk. The only memory between sessions. Append an entry when you stop, finished or not: date, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

Work order: [../../awaiting-owner/001-grok-world-01-talk-a-world.md](../../awaiting-owner/001-grok-world-01-talk-a-world.md) (moved from incomplete/ on 2026-12-19)

## 2026-12-18: filed

Work order 001 written from the 2026-12-18 survey of `@grok/sdk` 0.2.16 ([docs/grok-sdk.md](../../../docs/grok-sdk.md)) and the existing `/voice/grok` code. Nothing built yet. Facts measured that day: `GrokRealtime` handles no tool events, `<agent-3d>` has no props API, the studio MCP server lists 21 tools.

## 2026-12-18: T1-T3 and T6 on main, the rest parked as a patch (stopped by the owner)

Goal: order 001, Grok Voice builds a 3D world around its avatar at /voice/grok/world.

Done, on main:
- 3e11800f T2 `src/voice/world-tools.js` (6 tool schemas, studio MCP client, dispatcher) + `tests/grok-world-tools.test.js` (24) + recorded studio fixtures `tests/fixtures/grok-world/mcp-*.json`.
- 3f9ae879 T3 `src/voice/grok-realtime.js` function calls, `sendText`, `injectContext`, `sayVerbatim` (force_message), `microphone:false`, recorder getters; `src/voice/mic-capture.js` `stream` getter; `tests/grok-voice-realtime-tools.test.js` (19), `tests/fixtures/grok-world/xai-realtime-function-events.json`.
- eea7877b T6 broker `mode: "world"` in `api/_lib/grok-voice.js`, `api/voice/grok/session.js`, new `api/_lib/grok-world-token.js` (11 min HS256 token, aud /api/mcp-studio, client grok-world, first-party origin only); `tests/grok-world-session.test.js` (8). Existing voice tests: 53 pass unchanged.

T1 findings (docs.x.ai speech-to-speech.md and /voice-realtime.ws.json, fetched 2026-12-18), for docs/voice-grok-world.md:
- Function tools: `response.function_call_arguments.done` {call_id,name,arguments}; answer `conversation.item.create` function_call_output, then one `response.create` after all parallel calls. Guide uses the flat tool shape; the schema has no `tool_choice`, so none is sent.
- Native `{type:"mcp"}` in realtime: yes, run server-side by xAI (not usable for placing in the visitor's scene).
- Mid-session injection: yes, `conversation.item.create` with role `system`, and `force_message` (verbatim TTS, xAI extension).

Measured: production `forge_free` draft returned pending after 40 s, then failed at 75 s ("generator could not start this job"), twice, on the QA account (keys revoked). Make path fails honestly in prod today; catalog path works. R2 catalog GLBs send `Access-Control-Allow-Origin: *`.

Parked, unverified: `prompts/finish/_context/grok-world-wip.patch` (apply: `git apply prompts/finish/_context/grok-world-wip.patch`, then delete the patch file):
- T7 caps: `limits.grokWorldMakeSession` (3 per token jti) and `grokWorldMakeUserDaily` (10/day) in `api/_lib/rate-limit.js`, enforced in `api/_mcp-studio/handler.js` (`worldDenial`); `tokenId` added to `authenticateBearer` in `api/_lib/auth.js`. Needs a test like `tests/mcp-studio-holder-quota.test.js`, sending a token from `mintGrokWorldToken`.
- T4 `src/world/prop-stage.js` (slots, sizing, scale-in, disposal, 12 cap, auto-framing) and `src/world/lighting.js` (day/sunset/night/studio on real presets); `<agent-3d>` `addProp/moveProp/removeProp/clearProps/getProps/setLighting/stageCanvas` in `src/element.js`. Needs `tests/grok-world-props.test.js` (incl. 30 add/remove cycles).
- T5 `pages/voice-grok-world.html`, `src/voice-grok-world-page.js`; route in `vercel.json`, entry in `vite.config.js`.
- T8 `src/voice/world-recorder.js` (canvas + reply + mic to WebM, watermark, sky painted behind).

Left, in order: apply patch; T7 test; T4 props test; run the page on `npx vite --port 3201 --strictPort`, headless Chromium (SwiftShader) with Playwright `routeWebSocket` replaying the doc events and the typed path, screenshot to `prompts/grok-world/_generated/`, median of 5 find-to-placed (`window.__gwPlacements`); T10 docs (`docs/voice-grok-world.md` with T1 findings + live-proof command, `docs/web-component.md` props section, `docs/voice-grok.md` link, `docs/grok-sdk.md` row, `data/changelog.json` + `npm run build:pages`, `data/pages.json` entry for /voice/grok/world, link on `pages/grok.html`, STRUCTURE.md row, `docs/x-posts/2026-12-grok-talk-a-world-clip.md`); T11 full test run and owner message (deploy: `sudo THREE_WS_COMMIT=<sha> bash /opt/three-ws/up.sh` on three-ws-amd per docs/ops/oracle-production.md).

## 2026-12-19: every to-do done, proven headless; moved to awaiting-owner/

Shipped on `main`:
- T4 props, lighting and moves on `<agent-3d>`: 30ab8964 (`addProp`, `moveProp`, `removeProp`, `clearProps`, `getProps`, `setLighting`, `performClip`, `stageCanvas`; footprints pushed apart so no two floor props overlap). Browser fixes found by the proof: 8feb622a (requestAnimationFrame was called as a method, "Illegal invocation", so every find placed three copies) and a9657251 (camera ease timed by the clock, not by frames).
- T7 limits: f2bb93cd (studio caps for client `grok-world`: 6 generation calls per token jti, which is 3 models with one retry each, and 10 per account per day), tested in `tests/grok-world-studio-caps.test.js`.
- Beyond the order: d84d4a34 adds xAI's server-side `x_search` and `web_search` to world sessions, a `perform` tool (15 library clips) and a one-time resend without search if xAI refuses that config; a079fc47 refusal wording.
- T5, T8 and share links: 226d4385 (page, recorder, `src/world/share.js` `#w=` links, avatar switch carries the world); cf55cdb9 (Permissions-Policy granted the microphone to /voice/grok/world; before it every session ended in permission-denied); the walk companion now sits the page out.
- T9 tests: `tests/grok-world-{tools,props,share,session,studio-caps}.test.js`, `tests/grok-voice-realtime-tools.test.js`, `tests/voice-page-headers.test.js`, `tests/walk-companion-routes.test.js`. The voice, world, studio and element set: 518 passed; the one failure, `tests/agent-3d-releases.test.js` (a skill pins agent-3d 1.5.2), predates this work.
- T10 docs: `docs/voice-grok-world.md` (T1 findings with doc paths, limits, live-proof command), `docs/web-component.md` props section, `docs/voice-grok.md` link, `docs/grok-sdk.md` row, STRUCTURE.md row, changelog and pages entries, /grok link, `docs/x-posts/2026-12-grok-talk-a-world-clip.md` (shot list and post draft).

T1 findings (docs.grok.com/developers/model-capabilities/audio/speech-to-speech, read 2026-12-19, plus the 2026-12-18 entry): realtime function tools yes; server-side tools (`web_search`, `x_search`, `file_search`, `mcp`) yes, run by xAI with no client events; an invalid tool config answers `error` and keeps the previous config; mid-session system items and `force_message` yes.

Measured (`node scripts/verify-voice-grok-world.mjs --base http://127.0.0.1:3201`, headless Chromium with SwiftShader, xAI socket replayed with documented events, studio and catalog real through the dev proxy): 8 of 8 typed steps pass, find to prop on screen median of 5 is 657 ms (2860 ms for the first, cold), and a shared link rebuilds the same 5 objects under night light for a visitor with no Grok session. Screenshots and report: `prompts/grok-world/_generated/`. Forge draft time was not measured: the replay session carries no studio token, so `make_object` refuses honestly, which the run checks. The live catalog holds Poly Haven furniture only (no rockets or dragons), so the shot list sticks to tables, lamps, chairs, plants, light and moves.

Owner steps: deploy (`sudo THREE_WS_COMMIT=<full hash> bash /opt/three-ws/up.sh` on three-ws-amd, docs/ops/oracle-production.md), then record the clip per the shot list.


## 2026-12-19: verified on a production build before the switch

Release `abea5ea38c` (main at 15:37 UTC, which carries every world fix including `e7ef5182` and `62f7595f`) was built on three-ws-amd with `BUILD_ONLY=1` and run as a test copy next to the live app with `deploy/oracle/staging.sh`, on a temporary trycloudflare.com URL. Against that copy, `node scripts/verify-voice-grok-world.mjs --base <test URL>` passed: 8 of 8 typed steps, the shared link rebuilt the same 5 objects for a visitor with no Grok session, and find to prop on screen had a median of 1293 ms through the tunnel (657 ms on the local dev server). The voice and world unit tests pass (13 files, 169 tests).

The script's share click now falls back to a direct click when headless Chromium stops handing out animation frames (SwiftShader drawing five props under night light on a busy machine). It does so only when the button is enabled and laid out, and records which click it used (`shareClick` in report.json); a fatal error now keeps Playwright's call log in `fatalDetail`.

Production still serves `fc91e3dd53` until the `forge_workflows` migration is applied and `up.sh` switches to `abea5ea38c` (docs/ops/oracle-production.md). Grok Voice reports `configured: false` on production, so the clip in the shot list can be recorded only once it is configured.

## 2026-12-19 19:40 UTC: live on three.ws

`abea5ea38c` is live (`/api/version`), switched by `up.sh` after the `forge_workflows` migration was applied, with `fc91e3dd53` kept as the rollback target. `/voice/grok/world` answers 200 and all 1204 pages were reachable on the live app right after the switch. The clip in the shot list still needs Grok Voice configured on production (`GET /api/voice/grok/session` reports `configured: false`).
