# Show streamed content in repr() of a streamed chat Response

## Checklist
- [x] I have read both the [CONTRIBUTING.md](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) documents.
- [ ] I have created an issue or feature request and received approval from xAI maintainers. (minor changes like fixing typos can skip this step) — one-line bug fix, so I skipped the issue as the template allows for minor changes.
- [x] I have tested my changes locally and they pass all CI checks.
- [x] I have added necessary documentation or updated existing documentation.

## Description

During `chat.stream()`, `print(response)` (and `repr()`, so also logging and debuggers) shows the response proto with empty `content`, `reasoning_content` and `encrypted_content`:

```python
for response, chunk in chat.stream():
    print(response)      # { message { role: ROLE_ASSISTANT } ... } with no content
    if "stop" in chunk.content:
        break
print(response)          # still no content after a break
print(response.content)  # the full text so far
print(response)          # now shows the content
```

Since #46, streamed text is collected in per-output buffers and copied into the proto only when the `proto` property or a content property is read. `ProtoDecorator.__repr__` formats `self._proto` directly, so it skips that sync.

When the loop runs to the end, the stream's telemetry span happens to read `response.content`, which syncs the buffers, so `print(response)` after a full loop looks right. With `XAI_SDK_DISABLE_SENSITIVE_TELEMETRY_ATTRIBUTES=1` that read is skipped and the content is missing after a full loop too.

The fix makes `__repr__` go through the `proto` property. For every other `ProtoDecorator` subclass `proto` returns `_proto` unchanged, so their output is identical.

## Related Issue
N/A

## Type of Change
- [x] Bug fix
- [ ] New feature
- [ ] Documentation update
- [ ] Other (please specify)

## Additional Notes

- New test `test_lazy_buffering_repr_includes_buffered_content` in `tests/chat_test.py` streams three chunks and checks `repr()`/`str()` before anything else reads the response. It fails on `main` and passes with the change. Through `chat.stream()` against the in-process test server, `main` shows no content inside the loop, after a `break`, or after a full loop with sensitive attributes disabled; this branch shows it in all three.
- `ruff format --check`, `ruff check`, `pyright` (0 errors) and `pytest -n auto` pass locally (Python 3.12).
- Changelog entry under `[Unreleased]` / `### Fixed`.
- Independent of #240 (which shares buffers between `stream_batch` responses); the two touch different lines.
