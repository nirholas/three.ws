"""The "Created with Grok" credit for media made from Grok Imagine footage (scripts/grok_label.py)."""

import importlib.util
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

_PATH = Path(__file__).resolve().parents[2] / "scripts" / "grok_label.py"
_spec = importlib.util.spec_from_file_location("grok_label", _PATH)
assert _spec and _spec.loader
gl = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gl)


def test_text_is_exactly_the_requested_credit():
    assert gl.TEXT == "Created with Grok"


def test_badge_is_legible_at_demo_size():
    b = gl.badge(1280)
    assert b.height >= 30 and b.width > 3 * b.height
    a = np.asarray(b)
    assert (a[..., :3].min(axis=-1) > 240).sum() > 100  # white text pixels
    assert (a[..., 3] > 150).mean() > 0.6  # a solid backing so it reads on any footage


def test_image_gets_the_credit_bottom_right(tmp_path):
    src, dst = tmp_path / "a.png", tmp_path / "b.png"
    Image.new("RGB", (1600, 1000), (230, 230, 230)).save(src)
    gl.label_image(str(src), str(dst))
    out = np.asarray(Image.open(dst)).astype(int)
    assert out.shape == (1000, 1600, 3)
    changed = np.abs(out - 230).sum(axis=-1) > 30
    ys, xs = np.nonzero(changed)
    assert len(xs) > 500 and xs.min() > 1100 and ys.min() > 900


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")
def test_video_gets_the_credit_on_every_frame(tmp_path):
    src, dst = tmp_path / "a.mp4", tmp_path / "b.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=gray:s=640x360:d=1:r=10",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", str(src)], check=True)
    gl.label_video(str(src), str(dst))
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(dst), "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                         capture_output=True, check=True).stdout
    frames = np.frombuffer(raw, np.uint8).reshape(-1, 360, 640)
    assert len(frames) == 10
    corner = frames[:, 300:, 400:].astype(int)
    assert all((f > 230).sum() > 50 and (f < 60).sum() > 200 for f in corner)  # white text on a dark backing
