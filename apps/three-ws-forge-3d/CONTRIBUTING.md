# Contributing

Thanks for helping improve Forge 3D.

## Getting set up

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
sudo apt-get install -y libosmesa6 ffmpeg
PYOPENGL_PLATFORM=osmesa .venv/bin/pytest -q
.venv/bin/ruff check .
.venv/bin/mypy forge_bot sim scripts eval
```

The tests run the real bot against the X Chat simulator in `sim/`, an xAI stand-in and a test 3D worker, so they
need no API keys and cost nothing. Tests marked `live`, `eval/run_eval.py --mode live` and
`scripts/record_demo.py --live` call real APIs and spend money; run them only if you mean to.

PyOpenGL 3.1.9 is installed separately with `--no-deps` because `pyrender==0.1.45` pins an older version whose
OSMesa binding doesn't work.

## Pull requests

- Add or update tests for any behavior change. New X Chat behavior needs matching support in the simulator.
- Make sure `ruff check .`, `mypy forge_bot sim scripts eval` and `pytest -q` pass, as CI runs all three
  plus `pip-audit`.
- Keep the privacy text in `forge_bot/copy.py` in step with what the code keeps and for how long.
- Never log message text, photos, keys or tokens, and keep safety checks failing closed.
- For changes to the request parser, run `python -m forge_bot.intent.evaluate` and include the result.
- For changes to rendering or 3D backends, describe what you tested on and, if you can, attach a still.

## Reporting problems

Open an issue with what you sent the bot (describe the photo instead of attaching one of a person), what you got
back, the backend (`FORGE_3D_BACKEND`) and any relevant log lines. Remove tokens, key blobs and user ids first.
For security problems, follow [SECURITY.md](SECURITY.md) instead.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
