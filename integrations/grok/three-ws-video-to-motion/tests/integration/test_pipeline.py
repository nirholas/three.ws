"""Real clips through the whole capture pipeline: video -> pose -> filters -> stage -> solve -> files.

Uses CC-licensed Wikimedia Commons clips (tests/clips.json; download with scripts/fetch_test_clips.py into
V2M_CLIPS) and the pose models (V2M_MODELS). Each clip is trimmed to a few seconds to keep the run short.
"""

from __future__ import annotations

import json
import os
import shutil

import numpy as np
import pytest

from v2m import outputs
from v2m.io import bvh
from v2m.io.gltf import GLB
from v2m.motion.loop import make_loop
from v2m.motion.skeleton import STANDARD
from v2m.pipeline import CaptureError, CaptureOptions, capture
from v2m.pose.blazepose import BlazePose
from v2m.service.jobs import write_motion_outputs

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLIPS = os.environ.get("V2M_CLIPS", os.path.join(ROOT, ".cache", "clips"))
MODELS = os.environ.get("V2M_MODELS", os.path.join(ROOT, "models"))

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed"),
    pytest.mark.skipif(not os.path.exists(os.path.join(MODELS, "pose_landmarker_full.task")), reason="pose models missing"),
]


def clip(name: str) -> str:
    path = os.path.join(CLIPS, name)
    if not os.path.exists(path):
        pytest.skip(f"{name} not downloaded")
    return path


@pytest.fixture(scope="module")
def bp():
    return BlazePose(os.path.join(MODELS, "pose_landmarker_full.task"))


# (clip, trim start, trim end): a step dance, a ballet exercise filmed from the side, a portrait-format group dance.
CASES = [("demonstration-of-a-2-step.webm", 0.0, 4.0), ("pli-ballet-technique-tutorial.webm", 2.0, 6.0),
         ("beautiful-igbo-cultural-dancers.webm", 0.0, 4.0)]


@pytest.mark.parametrize("name,start,end", CASES)
def test_clip_to_files(name, start, end, bp, tmp_path):
    res = capture(clip(name), CaptureOptions(trim_start=start, trim_end=end), str(tmp_path), bp=bp)
    m, rep = res.motion, res.report
    # The motion covers the trimmed window (minus at most the frames without the person).
    assert 0.5 * (end - start) <= m.duration <= end - start + 0.1
    assert np.isfinite(m.rot).all() and np.isfinite(m.hips).all()
    assert np.allclose(np.linalg.norm(m.rot, axis=-1), 1.0, atol=1e-4)
    # Hips above the floor and below a standing adult's (the 2-step is floor work, so low hips are right there).
    assert 0.2 < float(np.median(m.hips[:, 1])) < 1.4
    assert float(m.hips[:, 1].min()) > 0.0
    assert rep["tracked_share"] > 0.8
    for k in ("frames", "tracked_share", "low_confidence_share", "low_confidence_frames", "jitter_mm",
              "foot_contact_share", "warnings"):
        assert k in rep, k
    assert res.preview_path and os.path.getsize(res.preview_path) > 1000

    out = str(tmp_path / "out")
    files = write_motion_outputs(m, "mannequin", out, rep, preview_video=res.preview_path)
    assert {"character.glb", "animation.glb", "motion.bvh", "report.json", "thumbnail.png", "preview.webm"} <= set(files["files"])
    g = GLB.parse(open(os.path.join(out, "character.glb"), "rb").read())
    anim = g.json["animations"][0]
    assert len(anim["channels"]) >= 20
    skel, local, hips_t, fps = bvh.read(open(os.path.join(out, "motion.bvh")).read())
    assert len(skel.names) == len(STANDARD.names) - 1 and local.shape[0] == m.frames
    report = json.load(open(os.path.join(out, "report.json")))
    assert report["foot_slip_mm_s"] is not None


def test_loop_and_retarget_on_real_capture(bp, tmp_path):
    res = capture(clip("demonstration-of-a-2-step.webm"), CaptureOptions(trim_start=0.0, trim_end=5.0), str(tmp_path), bp=bp)
    looped, info = make_loop(res.motion, in_place=True)
    assert info["duration_s"] >= 0.8
    assert info["seam_jump_deg"] < 3 * info["typical_frame_step_deg"] + 1
    g, rig = outputs.bundled_rig("blocky")
    data, posed = outputs.animated_glb(looped, g, rig)
    assert GLB.parse(data).json["animations"]
    assert posed.report["foot_slip_mm_s"] is not None


def test_no_person_is_a_clean_failure(bp, tmp_path):
    import subprocess

    p = str(tmp_path / "empty.mp4")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2",
                    "-pix_fmt", "yuv420p", "-c:v", "libx264", p], check=True)
    with pytest.raises(CaptureError) as e:
        capture(p, CaptureOptions(), str(tmp_path), bp=bp)
    assert e.value.code in ("no_person", "not_tracked")


def test_cli_loop_adds_loop_files_and_keeps_the_capture(tmp_path):
    """`python -m v2m.cli --loop` writes the loop as extra files; the main outputs keep the whole trimmed clip."""
    import subprocess
    import sys

    env = {**os.environ, "V2M_MODELS": MODELS, "PYTHONPATH": os.path.join(ROOT, "src")}
    out = tmp_path / "out"
    subprocess.run([sys.executable, "-m", "v2m.cli", clip("demonstration-of-a-2-step.webm"), str(out), "--trim", "0", "4",
                    "--loop", "--no-preview"], env=env, check=True, capture_output=True, timeout=600)

    def seconds(name: str) -> float:
        g = GLB.parse((out / name).read_bytes())
        return max(g.json["accessors"][s["input"]]["max"][0] for s in g.json["animations"][0]["samplers"])

    report = json.loads((out / "report.json").read_text())
    full, looped = seconds("mannequin.glb"), seconds("loop.glb")
    assert full > 3.5  # the whole 4 s trim, not the loop window
    assert abs(looped - report["loop"]["duration_s"]) < 0.1 and looped < full - 0.5
    assert seconds("loop_animation.glb") == pytest.approx(looped, abs=0.05)
    _, rot, _, _ = bvh.read((out / "loop.bvh").read_text())
    # n distinct frames plus a closing key equal to the first, so engines interpolate across the seam
    assert rot.shape[0] == report["loop"]["frames"] + 1
    assert np.allclose(np.abs(np.sum(rot[0] * rot[-1], axis=-1)), 1.0, atol=1e-3)
