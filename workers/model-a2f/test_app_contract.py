"""The HTTP contract api/_lib/a2f-selfhost.js relies on, end to end through the app.

The GPU process is the protocol-identical test double; the engine cache,
request validation, emotion mapping, restart-on-crash and the response shape
are the real code.
"""

import base64
import importlib
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

import engine_cache
from test_engine_cache import make_weights

FAKE = Path(__file__).parent / "testdata" / "fake_a2f_serve.py"
KEY = "nvidia-l4-trt10.13.3-james-v2.3.1"
EMOTIONS = ["amazement", "anger", "cheekiness", "disgust", "fear", "grief", "joy", "outofbreath", "pain", "sadness"]


def pcm_b64(seconds: float, amp: float = 0.4) -> str:
    t = np.arange(int(seconds * 16000)) / 16000
    s16 = (amp * np.sin(2 * np.pi * 220 * t) * 32767).astype("<i2")
    return base64.b64encode(s16.tobytes()).decode()


@pytest.fixture
def worker(tmp_path, monkeypatch):
    def start(cache_hit=True, **fake_env):
        w = make_weights(tmp_path)
        (w / "network_info.json").write_text(
            json.dumps({"params": {"explicit_emotions": EMOTIONS, "default_emotion": [0.0] * 10}})
        )
        cache = tmp_path / "cache"
        if cache_hit:
            (cache / KEY).mkdir(parents=True)
            (cache / KEY / "network.trt").write_bytes(b"ENGINE")
        wrapper = tmp_path / "a2f-serve"
        wrapper.write_text(f"#!/bin/sh\nexec {sys.executable} {FAKE} \"$@\"\n")
        wrapper.chmod(0o755)
        for k, v in {
            "API_KEY": "worker-shared-key",
            "A2F_WEIGHTS_DIR": str(w),
            "A2F_ENGINE_CACHE_DIR": str(cache),
            "A2F_RUN_DIR": str(tmp_path / "run"),
            "A2F_SERVE_BIN": str(wrapper),
            "A2F_MAX_SECONDS": "30",
            "A2F_ENGINE_WAIT_S": "60",
            **fake_env,
        }.items():
            monkeypatch.setenv(k, str(v))
        monkeypatch.setattr(engine_cache, "detect_gpu_name", lambda run=None: "NVIDIA L4")
        monkeypatch.setattr(engine_cache, "detect_trt_version", lambda run=None: "10.13.3")
        import main

        main = importlib.reload(main)
        client = TestClient(main.app)
        client.__enter__()
        assert main.rt.ready.wait(30)
        clients.append(client)
        return client, main

    clients = []
    yield start
    for c in clients:
        c.__exit__(None, None, None)


AUTH = {"authorization": "Bearer worker-shared-key"}


def test_animate_returns_the_track_the_api_aligns(worker):
    client, _ = worker()
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(2.0), "sampleRateHz": 16000, "emotion": None})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True
    assert body["fps"] == 30
    assert body["blendShapeNames"] == ["jawOpen", "mouthClose", "browInnerUp"]
    assert len(body["frames"]) == 60
    assert body["frames"][1]["t"] == pytest.approx(533 / 16000, abs=1e-4)
    assert all(len(f["w"]) == 3 and all(0 <= v <= 1 for v in f["w"]) for f in body["frames"])
    assert body["durationSec"] == 2.0
    assert body["model"] == "audio2face-3d-v2.3.1-james"
    assert body["gpu"] == "NVIDIA L4" and body["tensorrt"] == "10.13.3"
    assert body["engine"] == {"key": KEY, "source": "bucket", "buildMs": None, "cacheWrite": None}
    assert body["timings"]["inferenceMs"] == 12.5
    assert body["instance"]["requests"] == 1
    assert client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}).json()["instance"]["requests"] == 2


def test_emotion_names_land_in_the_networks_order(worker):
    client, _ = worker()
    r = client.post(
        "/animate",
        headers=AUTH,
        json={"audio": pcm_b64(1.0), "emotion": {"amazement": 0.3, "joy": 0.8, "unknown": 1, "anger": "x"}},
    )
    f = r.json()["frames"][5]["w"]
    # The double echoes emotion slot 0 (amazement) and slot 6 (joy).
    assert f[1] == pytest.approx(0.3) and f[2] == pytest.approx(0.8)


def test_auth_is_required(worker):
    client, _ = worker()
    assert client.post("/animate", json={"audio": pcm_b64(1.0)}).status_code == 401
    assert client.post("/animate", headers={"authorization": "Bearer nope"}, json={"audio": pcm_b64(1.0)}).status_code == 401


@pytest.mark.parametrize(
    "payload,status,code",
    [
        ({"audio": pcm_b64(1.0), "sampleRateHz": 22050}, 400, "bad_sample_rate"),
        ({"audio": "%%%not-base64"}, 400, "bad_audio"),
        ({"audio": base64.b64encode(b"\x00\x01\x02").decode()}, 400, "bad_audio"),
        ({"audio": pcm_b64(0.05)}, 400, "audio_too_short"),
        ({"audio": pcm_b64(31.0)}, 413, "audio_too_long"),
    ],
)
def test_bad_input_is_refused_before_the_gpu(worker, payload, status, code):
    client, main = worker()
    r = client.post("/animate", headers=AUTH, json=payload)
    assert r.status_code == status
    assert r.json()["error"] == code
    assert main.rt.requests == 0


def test_health_reports_the_engine(worker):
    client, _ = worker()
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["phase"] == "ready"
    assert r.json()["engine"]["key"] == KEY


def test_a_cache_miss_builds_and_still_serves(worker, monkeypatch):
    built = []

    def fake_build(weights_dir, engine_path, run=None):
        built.append(engine_path)
        Path(engine_path).write_bytes(b"ENGINE")
        return 1234

    monkeypatch.setattr(engine_cache, "build_engine", fake_build)
    client, _ = worker(cache_hit=False)
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.status_code == 200
    assert r.json()["engine"] == {"key": KEY, "source": "built", "buildMs": 1234, "cacheWrite": "ok"}
    assert len(built) == 1


def test_a_cached_engine_that_will_not_load_is_rebuilt(worker, monkeypatch):
    # The double refuses to start unless network.trt is present and model.json
    # names it; a bucket engine it rejects must trigger exactly one rebuild.
    calls = {"start": 0}
    import native_proc

    orig_start = native_proc.NativeServer.start

    def start_rejecting_first(self):
        calls["start"] += 1
        if calls["start"] == 1:
            raise native_proc.NativeError("engine deserialisation failed")
        return orig_start(self)

    monkeypatch.setattr(native_proc.NativeServer, "start", start_rejecting_first)
    monkeypatch.setattr(
        engine_cache,
        "build_engine",
        lambda w, p, run=None: (Path(p).write_bytes(b"REBUILT"), 99)[1],
    )
    client, main = worker(FAKE_A2F_MODEL_JSON_MUST_HAVE="network.trt")
    body = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}).json()
    assert body["ok"] is True
    assert body["engine"]["source"] == "built"
    assert calls["start"] == 2
    assert (Path(main.CACHE_DIR) / KEY / "network.trt").read_bytes() == b"REBUILT"


def test_a_failed_boot_answers_503_with_the_reason(worker, monkeypatch):
    # The cached engine is rejected, the rebuild is tried, and the process
    # still cannot start: both reasons reach the caller.
    monkeypatch.setattr(
        engine_cache, "build_engine", lambda w, p, run=None: (Path(p).write_bytes(b"REBUILT"), 99)[1]
    )
    client, _ = worker(FAKE_A2F_FAIL="no CUDA-capable device")
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.status_code == 503
    assert r.json()["error"] == "engine_unavailable"
    assert "no CUDA-capable device" in r.json()["message"]
    assert "rebuild failed too" in r.json()["message"]
    assert client.get("/health").status_code == 503


def test_a_crashed_process_is_restarted_and_the_request_served(worker, tmp_path):
    client, main = worker(FAKE_A2F_CRASH_ONCE=tmp_path / "crashed")
    first = main.rt.native.proc
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.status_code == 200, r.text
    assert len(r.json()["frames"]) == 30
    assert main.rt.native.alive() and main.rt.native.proc is not first


def test_an_inference_error_is_a_502_and_the_next_request_works(worker):
    client, _ = worker(FAKE_A2F_ERROR_ON=1)
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.status_code == 502
    assert r.json()["error"] == "inference_failed"
    assert client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}).status_code == 200
