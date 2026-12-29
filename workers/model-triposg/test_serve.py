"""The exit code of the real server process. The model fails to load here, which
does not matter."""

import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

START = """
import sys, uvicorn, serve
class Teardown:
    def __del__(self): print("teardown", flush=True)
keep = Teardown()
serve.Server(uvicorn.Config("main:app", host="127.0.0.1", port=int(sys.argv[1]))).run()
"""


@pytest.fixture
def start():
    children = []

    def run(port):
        child = subprocess.Popen(
            [sys.executable, "-c", START, str(port)],
            cwd=Path(__file__).parent, env=dict(os.environ), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )
        children.append(child)
        return child

    yield run
    for child in children:
        child.kill()
        child.communicate()


def test_a_normal_stop_exits_with_0_and_skips_teardown(start):
    with socket.create_server(("127.0.0.1", 0)) as probe:
        port = probe.getsockname()[1]
    child = start(port)
    deadline = time.monotonic() + 30
    while True:
        try:
            socket.create_connection(("127.0.0.1", port), 1).close()
            break
        except OSError:
            assert child.poll() is None and time.monotonic() < deadline
            time.sleep(0.1)
    child.send_signal(signal.SIGTERM)
    out, _ = child.communicate(timeout=20)
    assert (child.returncode, out) == (0, b"")


def test_a_taken_port_is_a_failure(start):
    with socket.create_server(("127.0.0.1", 0)) as taken:
        child = start(taken.getsockname()[1])
        child.communicate(timeout=30)
        assert child.returncode not in (0, None)
