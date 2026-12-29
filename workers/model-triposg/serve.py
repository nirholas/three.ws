"""Run the service: python serve.py"""

import logging
import os

import uvicorn


class Server(uvicorn.Server):
    async def shutdown(self, sockets=None) -> None:
        """Skip interpreter teardown: native libraries can crash in their
        destructors, which makes a normal stop look like a failure. uvicorn does
        not call this when the start fails, so that keeps its own exit code."""
        await super().shutdown(sockets)
        logging.shutdown()
        os._exit(0)


if __name__ == "__main__":
    Server(uvicorn.Config("main:app", host="0.0.0.0", port=8080, server_header=False)).run()
