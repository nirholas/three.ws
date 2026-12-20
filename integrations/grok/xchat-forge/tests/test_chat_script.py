"""scripts/chat.py: chat with the bot in the terminal over the simulator."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from forge_bot import copy

# -- 7. the interactive chat script ------------------------------------------------------------

@pytest.mark.render
def test_chat_script_round_trip(tmp_path):
    root = Path(__file__).resolve().parent.parent
    out = tmp_path / "out"
    run = subprocess.run(
        [sys.executable, str(root / "scripts" / "chat.py"), "--out", str(out)],
        input="a mug\n:tap clay\nprint\n:spend\n:quit\n", capture_output=True, text=True, timeout=600, cwd=root,
        env={**os.environ, "PYOPENGL_PLATFORM": "osmesa"},
    )
    assert run.returncode == 0, run.stderr[-2000:]
    assert "you> a mug" in run.stdout and f"bot> {copy.ASK_STYLE_TEXT}" in run.stdout
    assert "Printable STL" in run.stdout and "simulated: nothing was charged" in run.stdout
    saved = {p.suffix for p in out.iterdir()}
    assert {".glb", ".stl", ".mp4", ".jpg"} <= saved
