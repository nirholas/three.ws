# Raise a clear error when a deferred chat completion fails

## Checklist
- [x] I have read both the [CONTRIBUTING.md](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) documents.
- [ ] I have created an issue or feature request and received approval from xAI maintainers. (minor changes like fixing typos can skip this step) — small bug fix, so I skipped the issue as the template allows for minor changes.
- [x] I have tested my changes locally and they pass all CI checks.
- [x] I have added necessary documentation or updated existing documentation.

## Description

`DeferredStatus.FAILED` ("The request failed due to an internal service error") is part of `deferred.proto`, and video generation handles it since #110. The chat polling loop in `chat.defer()` / `chat.defer_batch()` only matches `DONE`, `EXPIRED` and `PENDING`, so if the server reports `FAILED` for a deferred completion, it falls through to the catch-all and surfaces as:

```
ValueError: Unknown deferred status: 4
```

That reads like an SDK/protocol mismatch rather than a failed request, and `ValueError` suggests the caller passed a bad argument.

This adds a `FAILED` case that raises `RuntimeError(f"Deferred request {request_id} failed.")`, the same exception type the loop already uses for `EXPIRED`, with the request ID so it can be quoted to support. `GetDeferredCompletionResponse` has no error field (unlike `GetDeferredVideoResponse`, which #110 maps to `VideoGenerationError`), so there is no server message to include; a dedicated exception type would be easy to add if you prefer one. Sync and async are changed the same way, and the `_defer` docstrings now say `RuntimeError` covers failure as well as expiry.

## Related Issue
N/A

## Type of Change
- [x] Bug fix
- [ ] New feature
- [ ] Documentation update
- [ ] Other (please specify)

## Additional Notes

- New tests `test_deferred_raises_on_failed_status` in `tests/sync/chat_test.py` and `tests/aio/chat_test.py` patch `GetDeferredCompletion` to return `FAILED`, the same way the video tests do. Both fail on `main` with `ValueError: Unknown deferred status: 4` and pass with the change. (I don't have a way to make the real backend fail a deferred request, so the failure is simulated the same way the video tests do it.)
- `ruff format --check`, `ruff check`, `pyright` (0 errors) and `pytest -n auto` pass locally (Python 3.12).
- Changelog entry under `[Unreleased]` / `### Fixed`.
- Doesn't overlap #243 (which changes the index of the returned `Response`) or #236 (docstring poll interval); all three touch different lines of `_defer`.
