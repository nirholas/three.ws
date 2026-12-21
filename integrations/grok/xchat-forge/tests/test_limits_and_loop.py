"""Found by the live chat test of 2026-12-21: the daily limit came after the style question, and `animate` jumped."""

import subprocess

import numpy as np
import pytest

from forge_bot import copy, media
from sim.xai_sim import scenario_photo
from tests.conftest import ALICE
from tests.test_e2e import make_model

CHAT = "/v1/chat/completions"


@pytest.mark.render
@pytest.mark.parametrize("ask", ["a cat with a hat", "another style", "make it clay", "animate", "photo"])
def test_out_of_models_is_said_before_any_question_or_paid_check(make_world, ask):
    world = make_world(DAILY_USER_QUOTA="1")
    alice = world.user()
    make_model(world, alice)
    checks = world.xai_sim.count(CHAT)
    if ask == "photo":
        alice.send_photo(scenario_photo("animal"))
    else:
        alice.send_text(ask)
    world.step()
    got = alice.wait_for(lambda g: bool(g)) + alice.inbox()
    assert [r.text for r in got] == [copy.QUOTA.format(n=1)]
    assert world.xai_sim.count(CHAT) == checks
    alice.send_text("print")  # what the message promises
    world.step()
    assert alice.wait_for(lambda g: any(r.media and r.media[0]["kind"] == "file" for r in g))
    assert world.store.usage(ALICE) == 1


def _clip(path, sound: bool) -> bytes:
    """A light square moving right for 3 seconds: the end is far from the start."""
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=160x160:r=24:d=3"]
    cmd += ["-f", "lavfi", "-i", "color=c=white:s=40x40:r=24:d=3"]
    if sound:
        cmd += ["-f", "lavfi", "-i", "sine=frequency=300:duration=3"]
    cmd += ["-filter_complex", "[0][1]overlay=x=t*35:y=60[v]", "-map", "[v]", *(["-map", "2:a"] if sound else []),
            "-pix_fmt", "yuv420p", str(path)]
    subprocess.run(cmd, check=True)
    return path.read_bytes()


def _wrap(data: bytes, path) -> tuple[float, float]:
    path.write_bytes(data)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                         check=True, capture_output=True).stdout
    frames = np.frombuffer(raw, np.uint8).reshape(-1, 160, 160).astype(float)
    steps = np.abs(np.diff(frames, axis=0)).mean(axis=(1, 2))
    return float(np.abs(frames[-1] - frames[0]).mean()), float(steps.max())


@pytest.mark.render
@pytest.mark.parametrize("sound", [True, False])
def test_an_animation_repeats_without_a_jump(tmp_path, sound):
    clip = _clip(tmp_path / "in.mp4", sound)
    jump, step = _wrap(clip, tmp_path / "a.mp4")
    assert jump > 3 * step
    looped = media.loop_clip(clip, tmp_path)
    jump, step = _wrap(looped, tmp_path / "b.mp4")
    assert jump <= 1.5 * step
    assert media.video_info(str(tmp_path / "b.mp4"))[2] == pytest.approx(2500, abs=90)
    streams = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0",
                              str(tmp_path / "b.mp4")], check=True, capture_output=True, text=True).stdout.split()
    assert ("audio" in streams) is sound


def test_a_clip_that_cannot_be_read_is_sent_as_it_was(tmp_path):
    assert media.loop_clip(b"not a video", tmp_path) == b"not a video"
