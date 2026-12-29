## What and why

<!-- What this changes and the problem it solves. -->

## Checks

- [ ] `ruff check . && ruff format --check .`
- [ ] `mypy`
- [ ] `python -m pytest -q`
- [ ] `python eval/run.py`
- [ ] Ran `./scripts/sync-copyable-skill.sh` if `src/`, `skill/`, `scripts/run.sh` or `pyproject.toml` changed
- [ ] Sandbox changes come with an escape test (AST check on and off)
