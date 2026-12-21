# @grok/sdk: what the official Grok TypeScript SDK gives three.ws

Reference for agents working on Grok in this repo. It lists what xAI's official TypeScript SDK covers, where three.ws already does the same thing, and what is still open. Read it with [grok.md](grok.md) (what we ship), [grok-roadmap.md](grok-roadmap.md) (ranked gaps) and [grok-toolkit.md](grok-toolkit.md) (the wider Grok ecosystem).

Checked against `@grok/sdk` 0.2.16 and the SDK README at [xai-org/xai-sdk-ts](https://github.com/xai-org/xai-sdk-ts) on 2026-12-18.

## The package

- **Name:** `@grok/sdk`. It replaced `@xai-official/sdk`, which is deprecated on npm and stopped at 0.2.14. Imports are `@grok/sdk` and `@grok/sdk/tools`.
- **Client:** `Grok`. `SpaceXSI` and the deprecated `SpaceXAI` are aliases of the same class, so older code keeps working.
- **Key:** reads `XAI_API_KEY`, then `GROK_API_KEY`.
- **Runtime:** Node 22.13 or newer, ESM only, no runtime dependencies.
- **Status:** experimental before 1.0. Interfaces can change between releases, so pin an exact version (we do) and read the changelog before bumping.
- **Server only:** the SDK refuses to run in a browser or Worker by default. For the browser, mint a short-lived client secret on the server, as `/voice/grok` already does.
- **Outside contributions:** the SDK repo does not accept outside pull requests yet ([CONTRIBUTING.md](https://github.com/xai-org/xai-sdk-ts/blob/main/CONTRIBUTING.md)). Report bugs as issues.

Where three.ws uses it: [examples/grok-sentence-to-3d](../examples/grok-sentence-to-3d/). Production code in `api/_lib/` calls the xAI REST API directly and does not depend on the SDK.

## What it covers, and where we stand

| SDK capability | Call | three.ws today |
|---|---|---|
| Responses API: text, streaming, multi-turn, compaction | `client.responses.create()` | Chat and model menus in `api/_lib/chat-models.js`, `api/chat.js` |
| Structured output, streamed partial JSON | `text.format` json_schema | `examples/grok-agent-avatar` (reply plus mood) |
| Image understanding (vision), several images per request | `input_image` content parts | `api/_lib/model-critique.js`: Grok reviews six renders of a GLB against a strict JSON schema and names the tool call that fixes each issue ([3d-critique.md](3d-critique.md)) |
| Function tools and the tool loop, shell tool | `tools: [{ type: "function" }]` | Our own tool loop in chat |
| Remote MCP: xAI calls our server's tools itself | `mcp({ server_url, server_label, allowed_tools, authorization })` | Proven by `npm run e2e:xai-mcp` and the sentence-to-3d example. Not yet a production chat route (roadmap item 1) |
| Web search, X search (handles, dates, media) | `webSearch()`, `xSearch()` | `api/_lib/x-search.js` |
| Code execution (Python sandbox) | `codeExecution()` | Not used |
| Collections search (managed RAG) | `collectionsSearch()` | Not used (roadmap item 2) |
| Tool search for large tool sets | `toolSearch()` plus `defer_loading: true` | Not used. Useful once the full three.ws MCP surface is attached |
| Image generation and editing (up to 5 source images) | `client.images.generate()`, `.edit()` | `api/_lib/xai-image.js` (`generateXaiImage`, `editXaiImage`); editing paints the Forge turnaround views in `api/_mcp3d/text-to-image.js` |
| Video generation, edit, extend, image-to-video, voice references | `client.videos.generate()`, `.edit()`, `.extend()`, `.wait()` | `api/_lib/xai-video.js` |
| Files with public URLs | `client.files.upload()`, `.createPublicUrl()` | Not used |
| Batch API (cheaper, outside rate limits) | `client.batches.*` | Not used (roadmap item 3) |
| Text to speech with speech tags and per-character timestamps | `client.voice.speak({ with_timestamps })` | `api/_lib/xai-tts.js` (REST, with a `stripInvalidSpeechTags` equivalent) behind `POST /api/tts/grok`; the timestamps drive avatar visemes exactly through `src/voice/timed-visemes.js` on `/lipsync` and `<agent-3d voice-provider="grok">` ([voice-grok.md](voice-grok.md#text-to-speech-with-exact-lip-sync)) |
| Transcription with diarization and redaction | `client.voice.transcribe()` | Not used |
| Custom voices (Enterprise plan) | `client.voice.custom.create()` | Not used (roadmap item 4) |
| Realtime speech to speech, with function tools | `client.voice.realtime.connect()`, `connectRealtime({ clientSecret })` | Live at `/voice/grok`: `api/voice/grok/session.js`, `src/voice/grok-realtime.js`, lip sync in `src/voice/stream-speech-player.js` ([voice-grok.md](voice-grok.md)). The Anatomy tour guide uses the same client (`src/anatomy/voice-guide.js`, [anatomy.md](anatomy.md#talk-to-grok-the-grok-voice-tour-guide)) |
| Realtime function tools and server-side search in a voice session | `session.update` `tools` (function, `x_search`, `web_search`), `response.function_call_arguments.done`, `function_call_output` | `/voice/grok/world`: browser-run world tools in `src/voice/world-tools.js`, handled by `GrokRealtime` ([voice-grok-world.md](voice-grok-world.md)) |
| Realtime function tools that move an avatar | same `session.update` `tools`, `function_call_output` returned at once, a marked user note (`reportEvent`) when the walk resolves | `/walk` Talk: `walk_to`, `list_places`, `stop_walking` in `src/voice/walk-tools.js` ([navmesh.md](navmesh.md#voice-walk-to-the-old-shade-tree)). `/voice/grok/world` has its own `walk_to` in `src/voice/world-tools.js`, whose result comes back only when the walk ends |
| SIP phone calls into a realtime session | `connect({ call_id })`, `client.voice.calls.refer()`, `.hangup()` | Not built ([grok-ecosystem-opportunities.md](grok-ecosystem-opportunities.md), item 2) |
| Tokenizer, model catalogs with prices, account, usage cost | `client.tokenizer`, `client.models.*`, `response.usage.cost_usd` | Cost tracking in `xai_usage`; `npm run check:xai-models` watches the model list |
| Watermark flag on text output | `response.watermarked` | Not read |

Verified on a full install (2026-12-19): after a clean `npm ci` on Node 24.24.0 at commit 62f7595fd, the image editing and turnaround suites (`tests/xai-image.test.js`, `tests/forge-turnaround-xai.test.js`) and the multi-view path they feed (`tests/forge-multi-view-fail-open.test.js`) passed 57 of 57 tests, and the 107 Forge handler suites (`npx vitest run tests/api/forge-`) passed 3,235 of 3,235, none failed or skipped.

## Gotchas

- **Remote MCP needs a public Streamable HTTP or SSE server.** xAI connects from its side, so `localhost` does not work. Our hosted servers (`https://three.ws/api/mcp-studio` and the rest in `/.well-known/mcp.json`) work as they are. `require_approval` and `connector_id` are not supported yet.
- **Image and video URLs are temporary.** Copy results to our own storage straight away, or pass `output.upload_urls` (signed PUT URLs) so xAI writes images directly to our bucket.
- **Video jobs cannot be cancelled.** A timed-out `wait()` does not stop the job, and it is billed when it finishes.
- **Speech tags are only type-checked in string literals.** Text written by a model can contain invented tags, which are read aloud. Run `stripInvalidSpeechTags()` before `voice.speak()`.
- **Realtime client secrets** last 10 minutes by default and at most an hour.

## Upgrading the example

```bash
cd examples/grok-sentence-to-3d/typescript
npm install --save-exact @grok/sdk@<version>
npm run typecheck && npm test && npm run check
```

`npm run check` needs no xAI key and proves the three.ws side is live. `npm start` makes the full Grok call and needs `XAI_API_KEY`.
