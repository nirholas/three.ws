# One command to rebuild the environment: `make venv` (set VENV to put it elsewhere).
VENV ?= .venv
PY := $(VENV)/bin/python

.PHONY: venv test lint typecheck audit licenses check eval eval-live demo skill

venv:
	python3 -m venv $(VENV) && $(PY) -m pip install -q -U pip && $(PY) -m pip install -q -e ".[dev]"

test:
	$(PY) -m pytest -q

lint:
	$(VENV)/bin/ruff check . && $(VENV)/bin/ruff format --check .

typecheck:
	$(VENV)/bin/mypy

audit:
	$(VENV)/bin/pip-audit --skip-editable

check: lint typecheck test

licenses:
	$(PY) scripts/license_audit.py

# The test set, offline: replays eval/fixtures, no key, no spend.
eval:
	$(PY) eval/run.py

# The test set, live: needs XAI_API_KEY. MAX_USD is split evenly per part; $10 caps the project.
# Live calls take minutes each (reasoning), so JOBS parts run at once.
MAX_USD ?= 10
JOBS ?= 4
eval-live:
	$(PY) eval/run.py --live --max-usd $(MAX_USD) --jobs $(JOBS)

# Demo video and screenshots from the bracket run (replayed answers unless REPLAY is empty).
REPLAY ?= tests/fixtures/bracket
DEMO_OUT ?= output/demo
demo:
	rm -rf $(DEMO_OUT)
	$(VENV)/bin/photo-to-part tests/fixtures/bracket/photo-1.jpg --known "hole diameter = 5 mm" \
	  --purpose "small shelf bracket" --name shelf-bracket --out $(DEMO_OUT) \
	  $(if $(REPLAY),--replay $(REPLAY),)
	$(PY) scripts/make_demo.py $(DEMO_OUT)/shelf-bracket \
	  --label "$(if $(REPLAY),Replay of hand-written answers (not Grok output),Live run with grok-4.7. Part model and code written with Grok)"

skill:
	./scripts/sync-copyable-skill.sh
