# Grok internal live test, 2026-12-19

Internal only. The owner's rule (2026-12-19): no user and no outside party gets xAI usage on the three.ws key until the team has tested every Grok feature; a caller's own key (BYOK) is fine. Every run below was made from the owner's dev machine with the owner's new xAI key, read from a private file outside the repo (mode 600). The key was sent only to `api.x.ai`. It is not in the repo, in `.env`, on staging or on production.

## Results

| Feature | How it was run | Result |
| --- | --- | --- |
| Key and model catalog | `GROK_API_KEY=... node scripts/check-xai-models.mjs` (free) | Pass. The 7 ids in `GROK_MODELS` match what `GET /v1/models` serves |
| Grok drives three.ws over xAI remote MCP, `/api/mcp-grok` | `node scripts/xai-mcp-e2e.mjs --server mcp-grok` (production server, `grok-4.7`) | Pass. xAI accepted the whole tool list; Grok called `search_catalog` and returned a working viewer link. This is the live proof for order 454's schema gate |
| Same, `/api/mcp-studio` | `node scripts/xai-mcp-e2e.mjs --server mcp-studio` | Pass. Same call and link |
| Same, `/api/mcp-studio/teams` (live since the 21:12 deploy of `df0bb840ec`) | One direct Responses API request with an `mcp` tool for the teams URL, asking for `list_my_models` | Pass. HTTP 200, so xAI accepted all 12 tool schemas; the keyless call answered with the server's own sign-in message and OAuth URL. `xai-mcp-e2e.mjs` has no teams entry in `SERVERS` |
| Grok 3D model review | `node scripts/critique-model.mjs <polyhaven dining_chair_02 GLB> --critic grok` | Pass. 6 views rendered, verdict `fixable`, one real issue found (the leg undersides render white instead of the dark leg finish). 161 s, mostly rendering |
| Grok text to speech with character timings | `synthesizeXaiSpeech` from `api/_lib/xai-tts.js`, one sentence | Pass. 77,568 bytes of audio with `chars` and `times`, 1.9 s |
| Grok Imagine image | `generateXaiImage` from `api/_lib/xai-image.js`, one product-photo prompt | Pass. 99,075-byte JPEG, 13 s |
| X search through Grok | `searchMintPostsDetailed` from `api/_lib/x-search.js` on the $THREE mint, 5 posts | Pass. 5 posts, 26 s |
| Grok Imagine video | `node scripts/hero-clip-e2e.mjs --glb <dining_chair_02> --duration 6 --tier lite` | Clip pass: `grok-imagine-video-1.5-lite`, 6.04 s, 736x400 MP4, done after 36 s, $0.12; a frame at 3 s shows the chair turning. The script then exits 1 at the upload step (`storage is not configured here`) and drops the paid clip; the clip was recovered with `getVideoJob` |
| Grok as the platform LLM rung | `llmComplete` with the Grok rung of `providerChain` from `api/_lib/llm.js` | Pass. `grok-4.7` answered correctly in 2.6 s |

Spend for the runs above: about $0.50, estimated from each lane's own cost fields (video $0.12 is exact). The `xai_usage` ledger was not written, because these runs had no database configured.

## Found

- `scripts/hero-clip-e2e.mjs` spends on the clip before it checks that storage is configured, then fails and leaves the paid clip at xAI. It should check storage first, or save the MP4 to `--out` when storage is missing.
- `scripts/xai-mcp-e2e.mjs` cannot target `/api/mcp-studio/teams` and its pass check expects `search_catalog`, which the teams server does not list. A teams entry should pass on the sign-in answer, matching the connector probe.

## Remaining

- Grok Voice realtime on the lip-synced avatar (`scripts/verify-voice-grok.mjs`, needs the local server and a headless browser).
- `npm run grok:examples-smoke` and one Grok Build turn.
- Material graphs by prompt, Forge Workflows image and video nodes, Edit a part, anatomy narration.
- The LLM eval (`npm run grok:eval-llm`, 250 rows per lane) and the reference-image eval (`npm run grok:eval-ref-image`, 40 prompts): waiting on the owner's budget. Both expect production env through `--prod-env`.
- The internal-only gate (`hostXaiAllowed` in `api/_lib/xai-access.js`) on every path that can spend the platform key. Other sessions gated hero clips, the reviewer, voice, material graphs, Edit a part, Forge image steps, reference images and turnaround views between 20:51 and 21:21; check what is left before the key goes anywhere near production.
- Rotate the key at xAI after testing: it was pasted into a chat transcript.
