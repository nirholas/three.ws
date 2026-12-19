"""Entry point for the API process: ``python -m v2m.service.server``."""

from __future__ import annotations

import os

import uvicorn
from starlette.middleware.gzip import GZipMiddleware

from .app import create_app


def build():
    app = create_app()
    app.add_middleware(GZipMiddleware, minimum_size=2048)
    return app


def main() -> None:
    uvicorn.run(build(), host=os.environ.get("V2M_HOST", "127.0.0.1"), port=int(os.environ.get("V2M_PORT", "8080")),
                workers=1, proxy_headers=False, server_header=False, log_level="warning", access_log=False,
                timeout_keep_alive=15, limit_concurrency=int(os.environ.get("V2M_MAX_CONNECTIONS", "200")))


if __name__ == "__main__":
    main()
