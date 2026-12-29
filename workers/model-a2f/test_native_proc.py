"""The line protocol to native/a2f_serve, against a protocol-identical test double.

testdata/fake_a2f_serve.py speaks exactly what a2f_serve.cpp speaks, so these
tests pin the parser, the framing of PCM and emotion, and the failure paths
(start failure, ERROR answers, crashes, hangs and broken replies).
"""

import io
import sys
import threading
import time
from pathlib import Path

import numpy as np
import pytest

import native_proc as npc

FAKE = Path(__file__).parent / "testdata" / "fake_a2f_serve.py"


def fake_server(tmp_path, monkeypatch, timeout_s=60, **env):
    monkeypatch.delenv("API_KEY", raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, str(v))
    wrapper = tmp_path / "a2f-serve"
    wrapper.write_text(f"#!/bin/sh\nexec {sys.executable} {FAKE} \"$@\"\n")
    wrapper.chmod(0o755)
    model = tmp_path / "model.json"
    model.write_text("{}")
    return npc.NativeServer(str(wrapper), str(model), timeout_s)


def lines(*items):
    it = iter(items)
    return lambda: next(it)


def test_parse_ready_reads_counts_rate_and_pose_names():
    info = npc.parse_ready("READY 2 10 30 1 16000", lines("jawOpen", "mouthClose"))
    assert info.pose_names == ["jawOpen", "mouthClose"]
    assert info.emotion_size == 10
    assert info.fps == 30
    assert info.sampling_rate == 16000


def test_parse_ready_surfaces_a_start_failure():
    with pytest.raises(npc.NativeError, match="engine deserialisation failed"):
        npc.parse_ready("FAIL engine deserialisation failed", lines())
    with pytest.raises(npc.NativeError, match="unexpected start line"):
        npc.parse_ready("hello", lines())
    with pytest.raises(npc.NativeError, match="unexpected start line"):
        npc.parse_ready("READY x 10 30 1 16000", lines())


def test_request_header_carries_sample_count_and_emotion():
    assert npc.request_header(32000, [0.0, 0.5]) == b"ANIMATE 32000 2 0.000000 0.500000\n"
    assert npc.request_header(16000, []) == b"ANIMATE 16000 0\n"


def test_parse_frames_reads_timestamps_and_weights():
    r = npc.parse_frames("FRAMES 2 2 7.5", lines("0 0.1 0.2", "533 0.3 0.4"), 2)
    assert r.timestamps.tolist() == [0, 533]
    assert np.allclose(r.weights, [[0.1, 0.2], [0.3, 0.4]])
    assert r.inference_ms == 7.5


def test_parse_frames_rejects_a_width_mismatch_and_errors():
    with pytest.raises(npc.NativeError, match="expected 3"):
        npc.parse_frames("FRAMES 1 2 1.0", lines("0 0.1 0.2"), 3)
    with pytest.raises(npc.NativeError, match="frame 0"):
        npc.parse_frames("FRAMES 1 2 1.0", lines("0 0.1"), 2)
    with pytest.raises(npc.NativeError, match="cuda oom"):
        npc.parse_frames("ERROR cuda oom", lines(), 2)


def test_a_line_that_is_cut_short_is_refused():
    out = io.BytesIO(b"FRAMES 1 2 1.0\n0 0.5 0.9")  # was 0.98
    with pytest.raises(npc.NativeDied, match="middle of a line"):
        npc.parse_frames(npc._readline(out), lambda: npc._readline(out), 2)


def test_a_real_process_round_trip(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch)
    info = srv.start()
    try:
        assert info.pose_names == ["jawOpen", "mouthClose", "browInnerUp"]
        t = np.arange(32000) / 16000
        speech = (0.4 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
        speech[16000:] = 0  # one second of tone, one of silence
        emotion = [0.0] * 10
        emotion[0], emotion[6] = 0.25, 0.75
        r = srv.animate(speech, emotion)
        assert len(r.timestamps) == 60
        assert r.timestamps[1] == 533
        assert r.weights.shape == (60, 3)
        # Loud frames open the jaw, silent ones close it: the PCM arrived intact.
        assert r.weights[:30, 0].mean() > 0.3
        assert r.weights[31:, 0].max() == 0
        # The emotion slots arrived in order.
        assert np.allclose(r.weights[:, 1], 0.25) and np.allclose(r.weights[:, 2], 0.75)
        # The process serves the next request without a restart.
        assert len(srv.animate(speech[:16000], emotion).timestamps) == 30
    finally:
        srv.stop()
    assert not srv.alive()


def test_start_failure_is_raised_and_the_process_reaped(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch, FAKE_A2F_FAIL="could not deserialize engine")
    with pytest.raises(npc.NativeError, match="could not deserialize engine"):
        srv.start()
    assert not srv.alive()


def test_an_error_answer_keeps_the_process(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch, FAKE_A2F_ERROR_ON=1)
    srv.start()
    try:
        with pytest.raises(npc.NativeError, match="inference exploded") as exc:
            srv.animate(np.zeros(16000, np.float32), [0.0] * 10)
        assert not isinstance(exc.value, npc.NativeDied)
        assert srv.alive()
        assert len(srv.animate(np.zeros(16000, np.float32), [0.0] * 10).timestamps) == 30
    finally:
        srv.stop()


def test_a_crash_mid_request_is_native_died(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch, FAKE_A2F_CRASH_ON=1)
    srv.start()
    with pytest.raises(npc.NativeDied):
        srv.animate(np.zeros(16000, np.float32), [0.0] * 10)
    srv.stop()


def test_a_hung_process_is_killed_after_the_timeout(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch, timeout_s=1, FAKE_A2F_HANG_ON=1)
    srv.start()
    started = time.monotonic()
    with pytest.raises(npc.NativeError, match="no answer after 1 s") as exc:
        srv.animate(np.zeros(16000, np.float32), [0.0] * 10)
    assert time.monotonic() - started < 10
    # Not NativeDied, so the clip is not tried again.
    assert not isinstance(exc.value, npc.NativeDied)
    srv.stop()


def test_a_broken_reply_ends_the_process(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch, FAKE_A2F_GARBLE_ONCE=tmp_path / "garbled")
    srv.start()
    # Its unread lines would otherwise answer the next request.
    with pytest.raises(npc.NativeDied, match="broken reply"):
        srv.animate(np.zeros(16000, np.float32), [0.0] * 10)
    srv.start()
    try:
        assert len(srv.animate(np.zeros(16000, np.float32), [0.0] * 10).timestamps) == 30
    finally:
        srv.stop()


def test_the_service_key_does_not_reach_the_process(tmp_path, monkeypatch):
    srv = fake_server(tmp_path, monkeypatch)
    monkeypatch.setenv("API_KEY", "secret")
    srv.start()  # the double refuses to start when it can see the key
    srv.stop()


def test_a_request_waits_for_a_restart_in_progress(tmp_path, monkeypatch):
    # Without the wait, the request and the start code read the same pipe.
    srv = fake_server(tmp_path, monkeypatch)
    srv.start()
    loading, loaded = threading.Event(), threading.Event()
    parse_ready, header = npc.parse_ready, npc.request_header

    def slow_ready(*args):
        info = parse_ready(*args)
        loading.set()
        time.sleep(0.5)
        loaded.set()
        return info

    def checked_header(*args):
        assert loaded.is_set(), "a request was sent to a process that was still loading"
        return header(*args)

    monkeypatch.setattr(npc, "parse_ready", slow_ready)
    monkeypatch.setattr(npc, "request_header", checked_header)
    restart = threading.Thread(target=srv.start)
    restart.start()
    try:
        assert loading.wait(30)
        assert len(srv.animate(np.zeros(16000, np.float32), [0.0] * 10).timestamps) == 30
    finally:
        restart.join()
        srv.stop()
