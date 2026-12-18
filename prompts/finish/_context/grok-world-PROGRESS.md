# grok-world: progress log

Handoff log for the `grok-world-` campaign: Grok Voice builds a 3D world around its avatar while you talk. The only memory between sessions. Append an entry when you stop, finished or not: date, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

Work order: [../../incomplete/001-grok-world-01-talk-a-world.md](../../incomplete/001-grok-world-01-talk-a-world.md)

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
