# AGENTS.md

Guidance for AI coding agents (Cursor, Claude Code, Codex, Copilot and others)
working in this repository. Humans: see [CONTRIBUTING.md](CONTRIBUTING.md).

## What this is

`photo-to-part` turns photos of a part plus one known measurement into
parametric build123d CAD, STEP, STL and 3MF files and a printability report,
using Grok through the xAI Python SDK. See [README.md](README.md) for the full
pipeline.

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -e ".[dev]"   # Python 3.12+, pulls in OpenCascade (~900 MB)
```

## Checks (run all before finishing a change; CI runs the same)

```bash
ruff check . && ruff format --check .
mypy                                     # strict
python -m pytest -q                      # never calls the API
python eval/run.py                       # offline eval on recorded answers
./scripts/sync-copyable-skill.sh && git diff --exit-code -- .cursor
```

## Rules

- **Never edit `.cursor/skills/`.** It is generated from `skill/`, `src/`,
  `scripts/run.sh`, `pyproject.toml` and `LICENSE`. Edit those, then run
  `./scripts/sync-copyable-skill.sh` and commit the result.
- **Tests must not call the xAI API.** Use recorded fixtures (`--record` /
  `--replay`). Live tests are marked `live` and skipped by default.
- **Don't weaken the sandbox** (`sandbox.py`, `sandbox_child.py`) without
  adding a test in `tests/test_sandbox.py` that tries the escape with the AST
  check on and off.
- All prompts live in `prompts.py`. Conventions shared by prompts, renderer
  and printability checks: millimetres, Z up, part resting on Z = 0, front
  facing -Y.
- Line length 100; Python 3.12 syntax; full type hints (`mypy --strict`).
- Live runs spend money: `--max-usd` caps a run (default $1.00). The live-test
  path (one call, one part, the whole test set) is under "Testing live" in the
  README; use `eval/run.py --spend-file` and `--recordings` so a test run
  doesn't touch `eval/spend.json` or `eval/recordings/`.

## Layout

```
src/photo_to_part/   the package (cli, pipeline, prompts, spec, grok, sandbox,
                     render, printability, printers, materials, photos, params, report)
skill/SKILL.md       source of the Cursor skill
eval/                test set, scorer, runner
tests/               pytest suite and fixtures
scripts/             demo, license audit, skill sync
docs/                build notes, demo video, screenshots
```
