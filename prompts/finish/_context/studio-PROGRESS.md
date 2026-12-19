# studio: progress log

Handoff log for the `studio-` campaign: one work order per open row of [docs/3d-studio-roadmap.md](../../../docs/3d-studio-roadmap.md) (orders `002` to `065` in [../../incomplete/](../../incomplete/)), plus the Grok build-queue items in that page. The orders are independent: none needs another to run first. Append a dated entry when you stop, finished or not: the order, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## 2026-12-18: filed

One order per roadmap row and Grok queue item, written from the roadmap as of commit 1bb54d9d. Nothing built yet by these orders.

## 2026-12-19: order 019, Grok exact lip sync (done)

Shipped on main (none of it is live until the owner deploys):

- `4732683092` catalog: `XAI_TTS_URL`, `XAI_TTS_MODEL` (ledger key `xai-tts`; `POST /v1/tts` takes no model id), $15 per 1M characters from docs.grok.com/developers/models, read 2026-12-19.
- `3c813c852c` `api/_lib/xai-tts.js`: `synthesizeXaiSpeech`, `XaiTtsError` kinds, speech-tag stripping, ledger on the `voice` lane. Fixture `tests/fixtures/xai/tts-with-timestamps.json` (docs example plus the live no-key bodies).
- `97843ec1cd` `POST /api/tts/grok` (zod, TTS rate limits, 503 `grok_tts_unavailable` with `fallback`), Grok provider row on a new `xai` billing rung, `/api/tts/voices` reports the lane.
- `66abfe00c8` `src/voice/timed-visemes.js`: timeline from xAI timings on the shared letter table, `playTimedSpeech` on the audio clock minus output latency (`outputLatencySec` now shared with `StreamSpeechPlayer`).
- `998667c6bc` `<agent-3d voice-provider="grok">` (`src/runtime/grok-tts.js`, `tts-voice`, `voice:lane`, browser-voice fallback).
- `b145f8d89d` `/lipsync` gains "Grok (exact timing)" and an honest lane line; the demo avatar never loaded (meshopt GLB through a bare GLTFLoader), fixed test-first.
- `a978aebaa6` docs (voice-grok, web-component, grok-sdk, voice README, roadmap tick) and changelog.

Measured: Step 0 both `api.x.ai` and `api.grok.com` answer 401 without a key; a dummy bearer gets 400 "Incorrect API key provided" (the client reports `auth`). Local `node server/index.mjs` with no key: `POST /api/tts/grok` 503 with the documented shape, validation 400 with `issues`, Grok row unavailable in `/api/tts/catalog`. Browser on Vite 5019: the option is listed, the Grok request gets 503 and the page names the next lane. On 2026-12-19 production `/api/tts/speak` answered Cloudflare 502 after about 30 s, and headless Chromium has no speech voice, so no lane could make sound in that run. Order tests: 8 files and 77 tests pass, plus 2 in `tests/lipsync-tts-demo-meshopt.test.js`.

Left: owner deploy. Outside this order: the production `/api/tts/speak` 502, and the red files in the full suite listed in the run report.

## 2026-12-19: order 028, P6 image nodes in Forge Workflows (built; production deploy left)

Shipped on main (none of it is live until the owner deploys):

- `741373548f` `POST /api/forge-image-edit`: the shared Grok image-edit endpoint (sign-in, SSRF-checked image URLs, own limiter `forge:image-edit` 40/h, 503 `image_edit_unavailable` without Grok).
- `10852ec9fc` `POST /api/forge-image` and `api/_lib/forge-image-steps.js`: `generate` (the same text-to-image ladder Forge uses, or Grok), `edit`, `guided`, `inpaint` (Grok answer blended back only inside the mask, unmasked pixels byte-identical), `upscale` (Lanczos resize labelled "Resize (not AI)", 4096 px cap). Limiter `forge:image-step` 60/h; provider pacing answers 429 `queued: true`.
- `188ca4c7ac` the Image palette group (Text to image, Edit image, Inpaint, Upscale, Guided image), page executors, the Inpaint mask painter, image previews with Download on cards, the `grok_image` catalog tool, the `text-image-model` template, and the same nodes in headless runs (`api/_lib/workflow-runner/image-steps.js`).
- `1b35fdeb11` docs (`docs/forge-workflows.md#image-steps`, node and template rows, code map) and changelog. `7bee1290cb` roadmap P6 ticked.
- `d52a219c29` fix found in the browser proof: a painted mask left Re-run from here disabled until something redrew the inspector (test-first).

Measured: upscale models on this devbox under load, onnxruntime-node CPU: Real-ESRGAN General x4v3 (BSD-3-Clause, 4.8 MB) 0.74 CPU-s per 128 px tile, Swin2SR lightweight x2 (Apache-2.0, 8 MB) 1.9 CPU-s per tile, so about 75 CPU-s for a 1024 px image; shipped as a resize. Live calls: one keyless text-to-image (Pollinations 200 in 4.5 s), one local resize (1.9 s); keyless `POST api.x.ai/v1/images/edits` and `/generations` both 401 `unauthenticated:no-credentials`. Zero 3D generations. Browser proof on 5028 (template run 19 s, inpaint 13.6% of pixels changed for a 14% mask, edit, Grok-offline palette, phone list): no console errors. Scoped suites 13 files, 251 tests green.

Left: owner production deploy (`deploy/oracle/up.sh`), after the staging check of main `837fc1d03c` on the Oracle host.
