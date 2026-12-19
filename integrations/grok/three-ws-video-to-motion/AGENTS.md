# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot, Grok Build and others) working in this
repository.

## What this is

three.ws Video to Motion turns a video of a person into 3D animation (animated GLB, animation-only GLB, BVH,
seamless loops, retargeting onto a user's humanoid GLB or VRM). It is one Python package, `v2m` in `src/v2m/`,
used three ways:

- a command line, `python -m v2m.cli VIDEO OUT_DIR`, with no server;
- an API process, `python -m v2m.service.server`: the remote MCP server (Streamable HTTP), downloads, uploads,
  signed file links and the preview page;
- a worker process, `python -m v2m.service.worker`: claims jobs from the SQLite queue and does all media and pose
  work in a child process per job. In production it has **no network at all**.

The repository is also a Grok Build / Cursor plugin (`.grok-plugin/`, `.cursor-plugin/`, `mcp.json`, `.mcp.json`,
`skills/game-animation/`).

## Setup and commands

Python 3.11 or later (CI and the images use 3.12) and ffmpeg on `PATH`. The requirements files are exact pins of
the full dependency closure, so install them with `--no-deps`, the same way CI does:

```bash
python -m venv .venv && . .venv/bin/activate
pip install --no-deps -r requirements/api.txt -r requirements/worker.txt
pip install pytest ruff mypy pip-audit playwright
pip install --no-deps -e .

ruff check src tests scripts          # lint (rules in pyproject.toml, line length 110)
mypy src                              # type check
pytest tests/unit -q                  # fast; needs no models, clips or network
```

The integration and end-to-end tests need the pose models, the test clips and Chromium:

```bash
python scripts/fetch_models.py .cache/models full lite      # SHA-256 checked
python scripts/fetch_test_clips.py .cache/clips              # Wikimedia Commons clips, SHA-256 checked
python -m playwright install chromium
V2M_MODELS=.cache/models V2M_CLIPS=.cache/clips pytest tests/integration tests/e2e -q
```

Dependency audit, as in CI:

```bash
pip-audit -r requirements/api.txt --no-deps --disable-pip
pip-audit -r requirements/worker.txt --no-deps --disable-pip
```

Containers and the full local stack:

```bash
docker build -f deploy/api.Dockerfile -t three-ws-motion-api:ci .
docker build -f deploy/worker.Dockerfile -t three-ws-motion-worker:ci .   # compiles FFmpeg; slow the first time
docker compose -f deploy/compose.yaml up --build -d                       # MCP at http://127.0.0.1:8080/mcp
```

Don't run these unless the user asks:

- `scripts/imagine_clips.py` calls the paid xAI video API (`XAI_API_KEY`).
- `deploy/oracle/motion.sh` and `deploy/oracle/tunnel-route.sh` act on the production server and Cloudflare.
- `scripts/load_test.py`, `scripts/live_flow.py` and `scripts/record_demo.py` need a running stack.

## Code map

- `src/v2m/cli.py`: command line; writes the same kinds of files as the service
- `src/v2m/pipeline.py`: video in, canonical motion and quality report out (the worker's whole job)
- `src/v2m/media.py`: untrusted video handling: sniffing, probing, decoding, preview encoding
- `src/v2m/outputs.py`: motion to downloadable files (GLBs, BVH, thumbnail, loop files)
- `src/v2m/pose/`: `blazepose.py` (BlazePose GHUM 3D on LiteRT, our own glue), `track.py` (find, pick and track one person)
- `src/v2m/motion/`: `clip.py` (canonical motion), `filters.py`, `stage.py` (floor, root path, foot contacts),
  `solve.py` (landmarks to bone rotations), `loop.py`, `skeleton.py` (standard humanoid), `quat.py`, `synthetic.py` (test landmarks)
- `src/v2m/rigs/`: `build.py` (bundled CC0 characters), `humanoid.py` (bone mapping), `retarget.py` (retarget and foot lock)
- `src/v2m/io/`: strict GLB (glTF 2.0) and BVH reading and writing
- `src/v2m/service/`: `app.py` (MCP tools and HTTP routes), `ssrf.py`, `limits.py` (rate limits, identity, signing),
  `store.py` (SQLite queue and retention), `worker.py`, `jobs.py`, `config.py`, `samples.py`, `static/` (preview page)
- `tests/unit`, `tests/integration`, `tests/e2e`: see the README's Tests section
- `docs/BUILD-NOTES.md`: decisions (D1 to D13), measurements, test results and review findings

## Conventions

- **Treat all input as hostile.** Videos, avatar GLBs, URLs and MCP arguments come from strangers. Downloads go
  through `service/ssrf.py`; media goes through `media.py`; GLBs through the strict parser in `io/gltf.py`. Map
  bad input to a clear error code, never to an internal error that gets retried.
- **Keep the worker offline.** The worker imports no HTTP or MCP code (`requirements/worker.txt`). Don't add
  network access, telemetry, or the MediaPipe runtime (it contacts Google; see build notes D2).
- **PRIVACY.md is a contract.** Every statement there names the code that backs it. If you change what is stored,
  logged, or for how long, update PRIVACY.md and the retention tests in `tests/unit/test_service.py` with it.
- **Dependencies are exact pins** of the whole closure, chosen as the newest releases at least two weeks old. Update
  `requirements/*.txt` and `pyproject.toml` together and rerun `pip-audit`.
- **Licenses stay permissive.** No GPL or nonfree code or FFmpeg components (the worker build checks this). Third-party
  work goes in `NOTICE`. `src/v2m/service/static/vendor/three/` is vendored three.js and stays unmodified.
- **Generated assets:** the bundled rigs and icons come from `scripts/build_assets.py`, the sample motions from
  `scripts/build_samples.py`. Regenerate them instead of editing the binaries.
- **Measured numbers only.** Any number in the README, listings or tool text must come from a command recorded in
  `docs/BUILD-NOTES.md`.
- Add or update tests with any behavior change, and keep `ruff check src tests scripts`, `mypy src` and the tests
  passing.
