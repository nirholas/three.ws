# Keep logprobs when streaming chat completions

## Checklist
- [x] I have read both the [CONTRIBUTING.md](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) documents.
- [ ] I have created an issue or feature request and received approval from xAI maintainers. (minor changes like fixing typos can skip this step) — small bug fix; happy to open an issue first if you prefer.
- [x] I have tested my changes locally and they pass all CI checks.
- [x] I have added necessary documentation or updated existing documentation.

## Description

With `logprobs=True`, `chat.sample()` returns per-token logprobs in `response.logprobs`, but `chat.stream()` loses them:

```python
chat = client.chat.create("grok-3", messages=[user("hi")], logprobs=True)
for response, chunk in chat.stream():
    pass
response.logprobs.content   # [] even when the streamed chunks carry logprobs
```

`CompletionOutputChunk` in `chat.proto` has a `logprobs` field (2) next to `delta`, `finish_reason` and `index`, but `Response.process_chunk` copies only the delta, citations and finish reason into the accumulated output, and the `CompletionOutputChunk` wrapper has no accessor, so the only way to see them is `chunk.proto.outputs[i].logprobs`.

This change:
- appends each chunk's `logprobs.content` to the matching output's `logprobs` in `process_chunk`, so the streamed `Response.logprobs` matches what `sample()` returns (and works per index for `stream_batch`). Chunks without logprobs leave the field unset;
- adds `CompletionOutputChunk.logprobs`, matching `Response.logprobs`, so `chunk.choices[0].logprobs` gives the logprobs of the tokens in that chunk.

The [models page](https://docs.grok.com/developers/models) says logprobs are not supported by `grok-4.20` and newer and are silently ignored there, so this matters for the older models that still return them.

## Related Issue
N/A

## Type of Change
- [x] Bug fix
- [x] New feature (a small one: the `CompletionOutputChunk.logprobs` accessor)
- [ ] Documentation update
- [ ] Other (please specify)

## Additional Notes

- New tests in `tests/chat_test.py`: `test_process_chunk_accumulates_logprobs`, `test_process_chunk_accumulates_logprobs_per_index` and `test_completion_output_chunk_logprobs` fail on `main` and pass with the change; `test_process_chunk_without_logprobs_leaves_them_unset` guards the no-logprobs case.
- End to end against a local in-process gRPC server (not the live API) that streams two chunks with logprobs, one token each: before, `sample()` gives tokens `['Hel', 'lo']` and `stream()` gives `[]`; after, both give `['Hel', 'lo']`.
- `ruff format --check`, `ruff check`, `pyright` (0 errors) and `pytest -n auto` pass locally (Python 3.12).
- Changelog: the accessor under `[Unreleased]` / `### Added`, the streaming fix under `### Fixed`.
- Open PR #240 also edits `process_chunk` (its top and `__init__`), not the lines this changes; a rebase on either side is mechanical.
- This assumes each chunk carries the logprobs of its own tokens, not a running total. That matches the [streaming guide](https://docs.grok.com/developers/model-capabilities/text/streaming), where each `response.output_text.delta` event has a `logprobs` array next to its `delta`. I haven't checked it against the live gRPC API with a model that still returns logprobs, so if the backend sends running totals, `extend` would duplicate tokens; please say if so.
