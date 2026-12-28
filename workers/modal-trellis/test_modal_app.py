"""The Modal wiring, checked against the real client without an account."""

import asyncio
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

modal = pytest.importorskip("modal")

import settings
from modal_app import call_state

HERE = Path(__file__).resolve().parent


class Call:
    def __init__(self, error=None):
        async def aio(timeout):
            assert timeout == 0
            if error:
                raise error

        self.get = type("Get", (), {"aio": staticmethod(aio)})


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (None, "finished"),
        (TimeoutError(), "running"),
        (modal.exception.TimeoutError(), "running"),
        (modal.exception.FunctionTimeoutError(), "lost"),
        (modal.exception.OutputExpiredError(), "lost"),
        (modal.exception.ConnectionError(), "unknown"),
        (modal.exception.RemoteError(), "lost"),
        (ValueError("job raised"), "lost"),
    ],
)
def test_call_state(error, expected):
    assert asyncio.run(call_state(Call(error))) == expected


def test_app_loads_inside_a_container_layout(tmp_path):
    """Modal copies only these files, so the import must not need the repo."""
    for name in ("modal_app.py", "settings.py", "front.py", "runner.py"):
        shutil.copy(HERE / name, tmp_path / name)
    done = subprocess.run(
        [sys.executable, "-c", "import modal_app"],
        cwd=tmp_path, capture_output=True, text=True, timeout=60,
    )
    assert done.returncode == 0, done.stderr


def test_dockerfile_copies_are_all_in_the_build_context():
    from modal._utils.docker_utils import extract_copy_command_patterns

    worker = HERE.parent / "model-trellis"
    sources = extract_copy_command_patterns((worker / "Dockerfile").read_text().splitlines())
    assert "main.py" in sources
    assert [s for s in sources if not (worker / s).is_file()] == []


def test_running_cost_matches_the_documented_figure():
    assert settings.price_per_second() == pytest.approx(0.00033, abs=0.000005)
