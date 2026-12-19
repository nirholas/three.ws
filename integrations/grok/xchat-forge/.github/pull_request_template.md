## What this changes

## How I tested it

- [ ] `ruff check .`
- [ ] `mypy forge_bot sim scripts eval`
- [ ] `PYOPENGL_PLATFORM=osmesa pytest -q`
- [ ] `python -m forge_bot.intent.evaluate` (if the request parser changed)
- [ ] `PRIVACY.md` and `forge_bot/copy.py` still match what the code keeps (if retention or data flow changed)
- [ ] No message text, photos, keys or tokens in logs
