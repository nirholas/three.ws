# Raw findings (phase 2)

Every finding below is reproduced by a probe in `harness/probes/` (Python, run with the upstream checkout's
`.venv/bin/python`) or `harness/ts-probes/` (Node 26 against the published `@grok/sdk@0.2.17` tarball,
with a stubbed `fetch`). No API key was available, so nothing here was observed on the live API.

## Python (xai-sdk-python @ 884ba42)

| ID | Finding | Evidence (probe -> observed) |
|---|---|---|
| F1 | `repr()`/`print()` of a streamed `Response` shows empty message content until `.content` has been read once. `ProtoDecorator.__repr__` formats `self._proto`, but streamed text lives in the lazy buffers added in #46 and is only copied into the proto by the `proto` property. | `probe_stream_repr.py` -> "repr(response) mentions the text: False", then True after reading `.content` |
| F2 | `chat.defer()` raises `ValueError: Unknown deferred status: 4` when the deferred completion reports `DeferredStatus.FAILED`. The proto documents FAILED; `video.generate()` maps it to `VideoGenerationError` since #110. | `probe_defer_failed.py` -> `ValueError: Unknown deferred status: 4` |
| F3 | Streaming drops logprobs: `Response.process_chunk` ignores `CompletionOutputChunk.logprobs`, so after `chat.stream()` `response.logprobs.content` is empty while `chat.sample()` returns them; `CompletionOutputChunk` has no `logprobs` accessor. | `probe_stream_logprobs.py` -> sample tokens `['Hel','lo']`, stream tokens `[]` |
| F4 | Docstring examples that fail when run: `client.file.create(...)` in `batch.create` (sync+async; there is no `client.file`), `result.file_id` in `files.batch_upload` (File has `id`), module-level `nonlocal completed` in the same example (SyntaxError), and `from xai_sdk.chat import ..._source` in `search.py` (the helpers live in `xai_sdk.search`; `xai_sdk.chat` does not re-export them). | `extract_docstrings.py` + pyright -> 14 errors in these blocks; runtime: ImportError / AttributeError |
| F5 | Chat and video spans hard-code `server.address="api.x.ai"`, `server.port=443`, even when `api_host` is the documented US regional endpoint or a proxy. | `probe_telemetry_host.py` -> api_host localhost:NNNN, span says api.x.ai:443 |
| F6 | `api_host` given as a URL (`https://us.api.grok.com/v1`, the form the REST docs, the TS SDK and the OpenAI SDK use) fails at the first RPC with `UNAVAILABLE: DNS resolution failed for https://... name=https`. | `probe_api_host_url.py` |
| F7 | `chat.parse(Model)` leaves `response_format` set on the chat, so a later `chat.sample()` is still schema-constrained. | `probe_parse_sticky.py` -> both requests carry response_format |
| F8 | If a stream's later deltas leave `role` unset, `process_chunk` overwrites the output's role with `INVALID_ROLE` and `Response.content` becomes `""`. | `probe_stream_role_once.py` |
| F9 | `ProgressCallback` is typed `Callable[[int], None]`, so the documented `on_progress=pbar.update` (tqdm returns `bool | None`) is a pyright error for users. | docstring pyright run |
| F10 | `GetBatchRequestResult` RPC exists in `batch.proto` but is not wrapped. | source grep |
| F11 | docs.grok.com Python snippets: all 140 type-check against the SDK apart from Optional-member access and two snippets whose markdown indentation is broken (`tools/advanced-usage` block 0). | `pyright_docs.txt` |

## TypeScript (@grok/sdk 0.2.17)

| ID | Finding | Evidence |
|---|---|---|
| T1 | `response.reasoning_summary_part.added` / `.done`, which the Streaming guide lists in every reasoning run, are not in `KNOWN_STREAM_EVENT_TYPES`: iteration yields them as `{type:"unknown"}`, and `stream.on("response.reasoning_summary_part.added", ...)` throws `TypeError: Unsupported stream event`, although the SDK docs say `on()` "accepts any server-sent event type". | `probe-reasoning-summary-part.mjs` |
| T2 | An error response whose body exceeds `maxResponseBodyBytes` (or 1 MiB) loses its HTTP status: a 429 becomes `APIProtocolError("Response body exceeds N bytes")`, `status` undefined, and is not retried. | `probe-error-body-limit.mjs` -> `APIProtocolError status=undefined attempts=1` vs `RateLimitError status=429 attempts=3` |
| T3 | No Collections search: `/v1/documents/search` is in the public spec and in `IGNORED_PATHS` as "Not wrapped yet"; the Python SDK has `client.collections.search()`. | `scripts/openapi-paths.mjs` |
