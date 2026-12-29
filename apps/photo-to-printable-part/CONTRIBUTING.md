# Contributing

Thanks for helping. Bug reports, new test objects, printability checks and
prompt improvements are all welcome.

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -e ".[dev]"
```

Python 3.12 or newer. You don't need an xAI API key to develop: the tests and
the offline eval run on recorded answers.

## Before you open a pull request

```bash
ruff check . && ruff format --check .
mypy
python -m pytest -q
python eval/run.py
./scripts/sync-copyable-skill.sh   # if you changed src/, skill/, scripts/run.sh or pyproject.toml
```

- Keep tests offline. If a change needs new model answers, record them with
  `--record DIR` and replay them in the test.
- Changes to the sandbox need a test that tries the escape, with the AST check
  on and with it off.
- Don't edit `.cursor/skills/` by hand; it's generated.
- Adding an eval object? Use dimensions that are published or exactly known,
  put `truth.json` next to the photos, and add any third-party photo license
  to `NOTICE`.

## Reporting bugs

Open an issue with the command you ran, what you expected, what happened, and
if you can, the `report.json` from the output folder. Leave out photos you
don't want public. Security problems go through [SECURITY.md](SECURITY.md),
not issues.

By contributing you agree your contributions are licensed under the
[MIT License](LICENSE) and that you follow the
[Code of Conduct](CODE_OF_CONDUCT.md).
