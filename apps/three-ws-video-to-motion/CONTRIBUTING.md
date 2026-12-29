# Contributing

Thanks for helping improve three.ws Video to Motion.

## Getting set up

You need Python 3.12 or later and ffmpeg. The requirements files pin the whole dependency closure, so install
them with `--no-deps`:

```bash
python -m venv .venv && . .venv/bin/activate
pip install --no-deps -r requirements/api.txt -r requirements/worker.txt
pip install pytest ruff mypy pip-audit playwright
pip install --no-deps -e .
ruff check src tests scripts && mypy src
pytest tests/unit -q
```

The unit tests need no models, clips or network. For the integration and end-to-end tests, fetch the pose models
and the Wikimedia Commons test clips first (both are SHA-256 checked) and install Chromium:

```bash
python scripts/fetch_models.py .cache/models full lite
python scripts/fetch_test_clips.py .cache/clips
python -m playwright install chromium
V2M_MODELS=.cache/models V2M_CLIPS=.cache/clips pytest tests/integration tests/e2e -q
```

To try the whole service, run `docker compose -f deploy/compose.yaml up --build -d` and point an MCP client at
`http://127.0.0.1:8080/mcp`.

## Pull requests

- Add or update tests for any behavior change. Make sure `ruff check src tests scripts`, `mypy src` and the tests
  pass.
- Keep the capture worker free of network code, and keep new dependencies permissively licensed. Pin them exactly
  in `requirements/` and list third-party work in `NOTICE`.
- If you change what the service stores, logs or keeps, and for how long, update the README's privacy section in
  the same pull request.
- Numbers in the README or listings must come from a command you ran. Put the command and its result in
  the pull request.
- For changes to pose, solving, loops or retargeting, say which clips you tested on and, if you can, include a
  screenshot of the preview page or the `report.json` before and after.

## Reporting problems

Open an issue with the command or MCP call you used, the clip's length, resolution and format (or a link to a
public clip you have the right to share), and the `report.json` or the job's warnings. Don't attach videos of
people who haven't agreed to it. For security problems, follow [SECURITY.md](SECURITY.md) instead.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
