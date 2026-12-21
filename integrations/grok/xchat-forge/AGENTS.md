# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository.

## What this is

Forge 3D is an X Chat bot in Python (software only: the maintainers run no public instance, and the owner keeps
it build-only, so don't deploy it, provision an X account or call the X API). People DM it a photo, a description
or a public post link, and it replies
over end-to-end encrypted X Chat with a GLB, a turntable video and still rendered from the mesh, and on request a
printable STL. The package is `forge_bot` (distribution name `xchat-forge`); `sim/` is a local X Chat simulator
used by the tests.

## Setup and commands

Run from the repo root. Python 3.10 or later; CI uses 3.12 on Ubuntu.

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg        # needed by tests marked `render`
PYOPENGL_PLATFORM=osmesa .venv/bin/pytest -q     # full suite against the simulator; no keys, no cost
.venv/bin/ruff check .
.venv/bin/mypy forge_bot sim scripts eval
.venv/bin/pip-audit --skip-editable
.venv/bin/python -m forge_bot.intent.evaluate    # request-parser accuracy on tests/intent/*.jsonl
.venv/bin/python -m forge_bot.main --check-config # validate an env file, secrets hidden
```

CI (`.github/workflows/ci.yml`) runs ruff, mypy, pytest and pip-audit, in that order. Keep all four passing.

- PyOpenGL 3.1.9 is installed with `--no-deps` on purpose: `pyrender==0.1.45` pins 3.1.0, whose OSMesa binding
  doesn't work. Don't add PyOpenGL to `pyproject.toml`; pip then refuses the install.
- `numpy` is capped below 2.6 so pip doesn't pick a release candidate. Keep the cap unless you check that.
- No test calls a live service. `eval/run_eval.py --mode live` and `scripts/record_demo.py --live` spend real xAI
  money; don't run them unless the user asks, and then follow `docs/LIVE-TESTING.md` (key loaded from a file
  outside the repo, small `--budget`, everything on 127.0.0.1).
- `PRICE_IMAGE_USD` / `PRICE_VIDEO_SECOND_USD` are reservation estimates for the daily cap; keep them at or above
  what xAI reports (`usage.cost_in_usd_ticks`), and keep `sim/xai_sim.py`'s prices in step.
- Docker images: `docker/Dockerfile` (bot) and `docker/Dockerfile.triposr` (worker), wired in
  `docker/compose.yaml`. The bot image checks the SHA-256 of `forge_bot/web/model-viewer.min.js`; if you
  update that file, update the hash in the Dockerfile and in `docs/LICENSES.md`.

## Code map

- `forge_bot/main.py`, `app.py`, `config.py`: entry point, wiring, settings from the environment (`.env.example`)
- `forge_bot/xchat/`: X Chat transport on chatxdk 0.8.4 (`api.py` HTTP client, `crypto.py` keys and
  encryption, `transport.py` activity stream, message requests, media, send recovery)
- `forge_bot/conversation.py`: the state machine (welcome, commands, consent, styles, follow-ups, opt-out, admin)
- `forge_bot/intent/`: rule-based plain-language parser (`rules.py`), schema and evaluator
- `forge_bot/pipeline.py`: durable jobs with checkpoints, retries and partial-failure delivery
- `forge_bot/safety.py`, `textfilter.py`: safety triage (fails closed); `assets/blocklist.json` holds SHA-256
  digests, built by `scripts/build_blocklist.py`
- `forge_bot/budget.py`: per-user quota, global spend cap with reservations, alerts
- `forge_bot/store.py`: SQLite state; `media.py`: photo cleanup; `http.py`: HTTP helper (redirect control)
- `forge_bot/three_d/`: `ImageTo3D` interface (`base.py`) and backends `local_http`, `fal`, `meshy`, `threews`
- `forge_bot/render/`: `turntable.py` (pyrender on OSMesa + FFmpeg), `printable.py` (STL), `quality.py`
- `forge_bot/web.py`: `/healthz`, `/readyz`, expiring viewer links; `copy.py`: everything the bot says
- `workers/triposr/`: self-hosted CPU TripoSR worker; `orient.py` (glTF frame), `project.py` (the reference image
  painted onto the side it shows, unseen sides kept to its colors), `shim/torchmcubes.py` replaces torchmcubes. A new
  module must be added to the `COPY` line in `docker/Dockerfile.triposr`
- `sim/`: X Chat simulator (`server.py`), xAI stand-in (`xai_sim.py`; its safety check is fake and permissive,
  refusals come from solid-color `scenario_photo()` fixtures and keywords), three.ws stand-in (`threews_sim.py`)
- `scripts/chat.py`: chat with the bot in the terminal over the simulator (stdin in, replies and files out)
- `tests/`: `conftest.py` builds the whole world (simulator, stand-ins, bot); `tests/intent/` holds labelled sets
- `eval/`: style eval harness and licensed subjects; `docs/`: deploy, build notes, licenses, simulator, research,
  local and live-xAI testing (`LIVE-TESTING.md`)

## Conventions

- Ruff with line length 120 and the rule sets in `pyproject.toml` (including `S` security and `BLE`); mypy with
  `check_untyped_defs`. Use `from __future__ import annotations`.
- Never log message text, photos, captions, keys or tokens. Logs are structured JSON with ids, counts and timings.
- Safety checks fail closed: an error or unclear answer means refuse.
- Calls that carry a credential, or whose host was checked, use `follow_redirects=False` (`forge_bot/http.py`).
- Paid steps must be resumable from checkpoints so a restart never pays twice, and must go through the budget.
- `PRIVACY.md` and `copy.privacy()` describe exactly what the code keeps. If you change retention, update both.
- Everything user-facing lives in `forge_bot/copy.py`.
- Add or update tests with any behavior change; new X Chat behavior goes into the simulator too.
- Never commit an env file or key blob. Secrets live in a mode-600 env file outside the repo.
