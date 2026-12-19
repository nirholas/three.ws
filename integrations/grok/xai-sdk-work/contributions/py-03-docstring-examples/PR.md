# docs: fix docstring examples that fail when run

## Checklist
- [x] I have read both the [CONTRIBUTING.md](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) documents.
- [ ] I have created an issue or feature request and received approval from xAI maintainers. (minor changes like fixing typos can skip this step) — docstring-only fix, so I skipped the issue as the template allows for minor changes.
- [x] I have tested my changes locally and they pass all CI checks.
- [x] I have added necessary documentation or updated existing documentation.

## Description

Four docstring examples raise when copied into a script, and a fifth doesn't type-check:

| Where | Example | What happens | Fix |
|---|---|---|---|
| `client.batch.create` (sync and async) | `file = client.file.create("requests.jsonl")` | `AttributeError`: the client has no `file` attribute | `client.files.upload("requests.jsonl")` |
| `client.files.batch_upload` (sync and async) | `print(... {result.file_id})` | `AttributeError`: `files_pb2.File` has `id`, not `file_id` | `result.id` |
| same example | module-level `completed = 0` + `nonlocal completed` in the callback | `SyntaxError: no binding for nonlocal 'completed' found` | count with a list (`completed.append(idx)`, `len(completed)`) so the snippet works at module level and inside a function |
| `client.files.upload` (sync and async) | `on_progress=pbar.update` with a tqdm bar | runs, but pyright/mypy reject it: tqdm's `update(n: float \| None = 1) -> bool \| None` matches none of the callable forms in `ProgressCallback` (`Callable[[int], None]`, `Callable[[int, int], None]`) | `on_progress=pbar`, the `ProgressBarLike` form `ProgressCallback` already accepts; `upload` calls `pbar.update(chunk_size)` either way |
| `xai_sdk.search`: `SearchParameters`, `web_source`, `news_source`, `x_source` | `from xai_sdk.chat import SearchParameters, web_source, ...` | `ImportError`: `xai_sdk.chat` imports `SearchParameters` but not the source helpers | `from xai_sdk.search import ...`, which is what `README.md` and the tests already use |

Docstrings only; no code changes.

## Related Issue
N/A

## Type of Change
- [ ] Bug fix
- [ ] New feature
- [x] Documentation update
- [ ] Other (please specify)

## Additional Notes

How I found and checked these: I extracted every `>>>` and fenced example from the docstrings under `src/xai_sdk`
and type-checked them with the repo's pyright against the installed SDK. On `main` that flags each of the examples in
the table (alongside errors that come only from running a snippet out of context, such as names defined elsewhere);
with this change none of those remain. Running each statement confirms the failures at runtime: `AttributeError` for
`client.file` and `File.file_id`, `SyntaxError` for the module-level `nonlocal`, `ImportError` for the `xai_sdk.chat`
import.

`ruff format --check`, `ruff check`, `pyright` (0 errors) and `pytest -n auto` pass locally (Python 3.12).
No changelog entry, following earlier docstring-only fixes such as #101.
