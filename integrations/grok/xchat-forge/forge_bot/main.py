"""Entry point: `python -m forge_bot.main` (or the `xchat-forge` script).

    --check-config   validate the environment and print the redacted settings, then exit
"""

from __future__ import annotations

import argparse
import json

from forge_bot import log
from forge_bot.config import Settings


def main() -> None:
    parser = argparse.ArgumentParser(prog="xchat-forge")
    parser.add_argument("--check-config", action="store_true")
    args = parser.parse_args()
    settings = Settings.from_env()
    log.setup(settings.log_level)
    if args.check_config:
        print(json.dumps(settings.redacted(), indent=2, default=str))
        return
    from forge_bot.app import App

    App(settings).run()


if __name__ == "__main__":
    main()
