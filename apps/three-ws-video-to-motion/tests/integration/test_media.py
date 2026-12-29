"""Hostile and edge-case media against the real ffprobe/ffmpeg path."""

import os
import shutil
import subprocess

import numpy as np
import pytest

from v2m import media

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")


def make(tmp_path, name, *args):
    out = str(tmp_path / name)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args, out], check=True, timeout=120)
    return out


def test_valid_mp4_probes_and_decodes(tmp_path):
    p = make(tmp_path, "ok.mp4", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-pix_fmt", "yuv420p", "-c:v", "libx264")
    info = media.probe(p)
    assert (info.width, info.height, info.codec) == (640, 360, "h264")
    frames = list(media.decode(p, info, fps=10, size=(320, 180)))
    assert len(frames) == 20 and frames[0].shape == (180, 320, 3) and frames[0].dtype == np.uint8


def test_vp9_webm(tmp_path):
    p = make(tmp_path, "ok.webm", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=1", "-c:v", "libvpx-vp9", "-deadline", "realtime")
    assert media.probe(p).codec == "vp9"


def test_rotation_metadata_swaps_display_size(tmp_path):
    src = make(tmp_path, "src.mp4", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    p = str(tmp_path / "rot.mp4")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-display_rotation", "90", "-i", src, "-c", "copy", p], check=True)
    info = media.probe(p)
    assert (info.width, info.height) == (360, 640)


def test_garbage_with_mp4_magic_rejected(tmp_path):
    p = tmp_path / "evil.mp4"
    p.write_bytes(b"\x00\x00\x00\x18ftypmp42" + os.urandom(50_000))
    with pytest.raises(media.MediaError) as e:
        media.probe(str(p))
    assert e.value.code in ("unreadable", "no_video_stream")


def test_truncated_file_rejected_or_decodes_partially(tmp_path):
    p = make(tmp_path, "full.mp4", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p",
             "-movflags", "+faststart")
    data = open(p, "rb").read()
    t = tmp_path / "trunc.mp4"
    t.write_bytes(data[: len(data) // 3])
    try:
        info = media.probe(str(t))
    except media.MediaError:
        return  # refused cleanly
    frames = list(media.decode(str(t), info, fps=10, size=(160, 120)))  # never hangs, never crashes
    assert len(frames) <= 30


def test_not_a_video_rejected(tmp_path):
    g = make(tmp_path, "x.gif", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=5:duration=1")
    with pytest.raises(media.MediaError) as e:
        media.probe(g)
    assert e.value.code == "unsupported_format"


def test_audio_only_rejected(tmp_path):
    p = make(tmp_path, "a.mp4", "-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac")
    with pytest.raises(media.MediaError) as e:
        media.probe(p)
    assert e.value.code == "no_video_stream"


def test_huge_dimensions_rejected(tmp_path):
    p = make(tmp_path, "wide.mp4", "-f", "lavfi", "-i", "color=size=4224x64:rate=1:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    with pytest.raises(media.MediaError) as e:
        media.probe(p)
    assert e.value.code == "too_large"


def test_long_video_is_capped_not_rejected(tmp_path):
    # 40 s: probe accepts it; the pipeline captures only 30 s (tested in test_pipeline)
    p = make(tmp_path, "long.mp4", "-f", "lavfi", "-i", "color=size=64x64:rate=1:duration=40", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    assert media.probe(p).duration >= 39


def test_decode_respects_duration_and_fps(tmp_path):
    p = make(tmp_path, "d.mp4", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=60:duration=5", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    info = media.probe(p)
    frames = list(media.decode(p, info, fps=15, size=(80, 60), start=1.0, duration=2.0))
    assert len(frames) == 30


def test_oversized_file_rejected(tmp_path, monkeypatch):
    p = make(tmp_path, "s.mp4", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    monkeypatch.setattr(media, "MAX_INPUT_BYTES", 100)
    with pytest.raises(media.MediaError) as e:
        media.probe(p)
    assert e.value.code == "too_large"


def test_ffmpeg_runs_under_resource_limits(tmp_path):
    # The decoder child gets an address-space limit; an absurd limit makes it fail cleanly instead of hurting us.
    p = make(tmp_path, "m.mp4", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p")
    info = media.probe(p)
    with pytest.raises(media.MediaError) as e:
        list(media.decode(p, info, fps=10, size=(320, 240), mem_bytes=16 << 20))
    assert e.value.code == "decode_failed"
