# Feature-coverage matrix (2026-12-18)

Sources: docs.grok.com developer pages (118 pages fetched as markdown, Python examples via
`Accept-Language: python-xai`, TS via `javascript-xai`), `xai-org/xai-proto` @ 7c1372f,
`xai-sdk-python` @ 884ba42 (v1.21.0 + unreleased cyber guideline), `xai-sdk-ts` @ 7f31aa4 (0.2.17).

Transport: the Python SDK speaks gRPC (`xai_api.*` services in xai-proto). The TS SDK speaks REST
(`/v1/responses` and friends, types generated from the public OpenAPI spec). So "supported" means the
same API capability, not the same wire method.

Legend: Y = supported, typed; P = partial; N = not exposed; - = not applicable.
Columns: Py sync / Py async / Py stream / TS / TS stream / docs (Py example in docs?) / tested in SDK suite.

| Feature | Py sync | Py async | Py stream | TS | TS stream | Docs show Py SDK | Py tests | Notes |
|---|---|---|---|---|---|---|---|---|
| Text generation (chat / Responses) | Y | Y | Y | Y | Y | Y | Y | Py: `chat.create().sample()/stream()`; TS: `responses.create()` |
| Reasoning content / effort | Y | Y | Y | Y | Y | Y | Y | |
| Encrypted reasoning replay | Y | Y | Y | Y | Y | Y | Y | |
| Structured outputs | Y | Y | N | Y | P (`json` partial helper) | Y | Y | Py has no streaming `parse`; TS streams partial JSON |
| Logprobs | Y | Y | **N** (dropped) | P (wire field only) | P | n/a (docs: ignored on grok-4.20+) | unary only | FINDING F3 |
| Function calling | Y | Y | Y | Y | Y | Y | Y | `Function.strict` not exposed in Py, but docs say strict is implicitly always on |
| Web search tool | Y | Y | Y | Y | Y | Y | Y | |
| X search tool | Y | Y | Y | Y | Y | Y | Y | |
| Code execution tool | Y | Y | Y | Y | Y | Y | Y | |
| Image generation tool | Y | Y | Y | Y | Y | Y | Y | |
| Collections search tool | Y | Y | Y | Y | Y | Y | Y | |
| Attachment search tool | P (proto only) | P | P | ? | ? | N | N | helper proposed in open PR #145 |
| Remote MCP tool | Y | Y | Y | Y | Y | Y | Y | |
| Citations / inline citations | Y | Y | Y | Y | Y | Y | Y | |
| Multi-agent (agent_count) | Y | Y | Y | Y | Y | Y | Y | |
| Custom moderation guidelines | Y | Y | Y | Y | Y | Y | Y | |
| Priority processing (service_tier) | Y | Y | Y | Y | Y | Y | Y | |
| Context compaction | Y | Y | - | Y | - | Y | Y | |
| Stored completions (get/delete) | Y | Y | - | Y | - | Y | Y | |
| Deferred completions | Y (FAILED status mis-mapped) | Y (same) | - | N (legacy path ignored) | - | Y | DONE/EXPIRED only | FINDING F2 |
| Batch API | Y | Y | - | Y | - | Y | Y | Py: `GetBatchRequestResult` RPC not wrapped (not in REST docs either, so dropped) |
| Files (upload/list/get/delete/content/public URL) | Y | Y | Y (upload stream) | Y | - | Y | Y | |
| Collections management | Y | Y | - | N | - | Y | Y | TS has no collections client; `/v1/documents/search` in TS `IGNORED_PATHS` "Not wrapped yet" -> TS issue T3 |
| Image generation / edit | Y | Y | - | Y | - | Y | Y | |
| Video generate / extend / edit | Y | Y | - | Y | - | Y | Y | |
| Imagine file storage outputs | Y | Y | - | Y | - | Y | Y | |
| Voice: TTS (REST) | N | N | - | Y | - | N | - | Py: open outside PR #211 |
| Voice: STT (REST) | N | N | - | Y | - | N | - | |
| Voice: realtime speech-to-speech (WS) | N | N | N | Y | Y | N | - | |
| Voice: custom voices / client secrets / SIP calls | N | N | - | Y | - | N | - | |
| Voice: streaming TTS / STT (WS) | N | N | N | N | N | N | - | neither SDK |
| Phone numbers (SIP) | N | N | - | N | - | N | - | neither SDK |
| Tokenize | Y | Y | - | Y | - | Y | Y | |
| Models (language/image/video/embedding) | Y | Y | - | Y | - | Y | Y | |
| Embeddings | N (RPC in proto, unwrapped) | N | - | N (ignored) | - | N | - | not in current public docs nav |
| API key info | Y | Y | - | Y | - | Y | Y | |
| Management API: billing / usage / cost | N | N | - | N | - | N | - | issue #196 open in Py |
| Regional endpoint (us.api.grok.com) | Y (`api_host`) | Y | Y | Y (`baseURL`) | Y | Y | N | telemetry still reports api.x.ai:443 -> FINDING F5 |
| mTLS endpoint | N (no client-cert option on the gRPC channel) | N | N | P (custom `fetch`) | P | N (docs show OpenAI SDK only) | - | no evidence a gRPC mTLS endpoint exists; not pursued |
| Prompt-cache routing (`x-grok-conv-id`) | P (manual metadata) | P | P | Y (`prompt_cache_key`) | Y | Y | - | open Py issue #256 / PR #260 already |
| OpenTelemetry | Y | Y | Y | N | N | Y | Y | |
| Retries | P (fixed gRPC service config) | P | P | Y | Y (`retryBeforeOutput`) | Y | Y | open Py PRs #212/#226 already |

## Python <-> TypeScript gaps worth noting

- Python lacks every voice product (TTS, STT, realtime, custom voices). Large, and an outside PR (#211) is already open.
- TypeScript lacks Collections (management and search) and Deferred completions; the SDK lists
  `/v1/documents/search` as "Not wrapped yet".
- Streaming structured outputs: TS has a partial-JSON `"json"` event; Python has no streaming `parse`.
