"""The HTTP service from request to answer.

The GPU process is the test double in testdata; the engine cache, request
checks, emotion mapping, restarts and the response are the real code.
"""

import asyncio
import base64
import importlib
import inspect
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

import engine_cache
import native_proc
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

    def stop(client):
        clients.remove(client)
        client.__exit__(None, None, None)

    clients = []
    start.stop = stop
    yield start
    for c in list(clients):
        stop(c)


AUTH = {"authorization": "Bearer worker-shared-key"}


def test_animate_returns_a_track(worker):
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
    assert body["engine"] == {"key": KEY, "source": "cache", "buildMs": None, "cacheWrite": None}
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
    # names it; a cached engine it rejects must trigger exactly one rebuild.
    calls = {"start": 0}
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


def test_a_failed_boot_answers_503_and_keeps_details_in_the_log(worker, monkeypatch, caplog):
    # The cached engine is rejected, the rebuild is tried, and the process
    # still cannot start.
    monkeypatch.setattr(
        engine_cache, "build_engine", lambda w, p, run=None: (Path(p).write_bytes(b"REBUILT"), 99)[1]
    )
    client, _ = worker(FAKE_A2F_FAIL="could not load /secret/path/model.json")
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.status_code == 503
    assert r.json()["error"] == "engine_unavailable"
    health = client.get("/health")
    assert health.status_code == 503
    assert health.json()["phase"] == "failed"
    for text in (r.text, health.text):
        assert "the model could not be loaded" in text
        assert "secret" not in text
    assert "/secret/path" in caplog.text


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
    assert "exploded" not in r.text  # the SDK's own words stay in the log
    assert client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}).status_code == 200


def test_a_broken_reply_does_not_reach_the_next_answer(worker, tmp_path):
    client, _ = worker(FAKE_A2F_GARBLE_ONCE=tmp_path / "garbled")
    for _ in range(2):
        r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
        assert r.status_code == 200, r.text
        assert len(r.json()["frames"]) == 30


def test_a_hung_clip_is_a_502_and_the_next_request_works(worker):
    client, main = worker(FAKE_A2F_HANG_ON=2, A2F_INFERENCE_TIMEOUT_S=1)
    post = lambda: client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})  # noqa: E731
    assert [post().status_code for _ in range(3)] == [200, 502, 200]


def test_requests_queued_behind_a_crash_are_all_served(worker, tmp_path):
    client, _ = worker(FAKE_A2F_CRASH_ONCE=tmp_path / "crashed", FAKE_A2F_DELAY=0.2)
    with ThreadPoolExecutor(4) as pool:
        jobs = [
            pool.submit(client.post, "/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}) for _ in range(4)
        ]
        assert [j.result().status_code for j in jobs] == [200] * 4


def test_requests_that_saw_the_same_crash_restart_it_once(worker):
    _, main = worker()
    died = main.rt.native.proc
    died.kill()
    died.wait(10)
    main.rt.restart_native(died)
    restarted = main.rt.native.proc
    main.rt.restart_native(died)
    assert main.rt.native.alive() and main.rt.native.proc is restarted


def test_weights_that_are_not_numbers_are_a_502(worker):
    client, _ = worker(FAKE_A2F_NAN=1)
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert (r.status_code, r.json()["error"]) == (502, "inference_failed")


def test_a_huge_emotion_number_is_clamped(worker):
    client, _ = worker()
    body = '{"audio": "%s", "emotion": {"amazement": 1%s, "joy": "0.5"}}' % (pcm_b64(1.0), "0" * 400)
    r = client.post("/animate", headers=AUTH, content=body)
    assert r.status_code == 200, r.text
    w = r.json()["frames"][5]["w"]
    assert w[1] == 1.0 and w[2] == 0.0  # a string is not a number


def test_the_key_is_checked_before_the_body_is_read(worker, monkeypatch):
    client, main = worker()

    async def must_not_run(request):
        raise AssertionError("read the body of a request without a key")

    monkeypatch.setattr(main, "_read_body", must_not_run)
    assert client.post("/animate", content=b"x" * 1_000_000).status_code == 401


def test_an_oversized_body_is_refused_while_it_arrives(worker):
    client, main = worker(A2F_MAX_SECONDS=1)
    r = client.post("/animate", headers=AUTH, content=b"x" * (main.MAX_BODY_BYTES + 1))
    assert (r.status_code, r.json()["error"]) == (413, "audio_too_long")


@pytest.mark.parametrize("raw", [b"", b"[]", b"{", b'{"sampleRateHz": 16000}', b"[" * 50_000, b"\xff"])
def test_a_body_that_is_not_the_right_json_is_a_400(worker, raw):
    client, _ = worker()
    r = client.post("/animate", headers=AUTH, content=raw)
    assert (r.status_code, r.json()["error"]) == (400, "bad_request")


def test_more_requests_than_the_queue_holds_are_refused(worker):
    client, main = worker(FAKE_A2F_DELAY=1, A2F_MAX_PENDING=2)
    with ThreadPoolExecutor(6) as pool:
        jobs = [
            pool.submit(client.post, "/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}) for _ in range(6)
        ]
        answers = [j.result() for j in jobs]
    assert sorted(a.status_code for a in answers) == [200, 200, 503, 503, 503, 503]
    assert {a.json()["error"] for a in answers if a.status_code == 503} == {"busy"}
    assert main.rt.pending == 0


def test_the_clip_limit_never_passes_the_native_one(worker):
    _, main = worker(A2F_MAX_SECONDS=600)
    assert main.MAX_SECONDS == 120


@pytest.mark.parametrize("start_line", ["FAIL cuda lost at /secret/path", "READY x 10 30 1 16000"])
def test_a_process_that_cannot_restart_is_unhealthy_until_it_can(worker, start_line):
    client, main = worker()
    program = Path(main.SERVE_BIN)
    good = program.read_text()
    program.write_text(f"#!/bin/sh\necho '{start_line}'\n")
    main.rt.native.proc.kill()
    main.rt.native.proc.wait(10)
    post = lambda: client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})  # noqa: E731
    for _ in range(2):
        r = post()
        assert (r.status_code, r.json()["error"]) == (503, "engine_unavailable")
    health = client.get("/health")
    assert health.status_code == 503
    assert health.json()["ok"] is False and health.json()["phase"] == "failed"
    for text in (r.text, health.text):
        assert "could not be started again" in text and "secret" not in text

    program.write_text(good)
    assert post().status_code == 200
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["phase"] == "ready" and health.json()["error"] is None


def test_a_body_is_read_only_up_to_the_limit(worker):
    _, main = worker(A2F_MAX_SECONDS=1)
    sent = []

    async def stream():
        for _ in range(1000):
            sent.append(1)
            yield b"x" * 65536

    assert asyncio.run(main._read_body(SimpleNamespace(stream=stream))) is None
    assert len(sent) == main.MAX_BODY_BYTES // 65536 + 1


def test_a_slow_upload_is_cut_off(worker, monkeypatch):
    client, main = worker()

    async def slow(request):
        await asyncio.sleep(5)

    monkeypatch.setattr(main, "_read_body", slow)
    monkeypatch.setattr(main, "UPLOAD_TIMEOUT_S", 0.1)
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert (r.status_code, r.json()["error"]) == (408, "upload_timeout")
    assert main.rt.pending == 0


def test_a_request_waits_a_limited_time_for_the_model(worker, monkeypatch):
    client, main = worker(A2F_ENGINE_WAIT_S=7)
    waits = []
    monkeypatch.setattr(main.rt, "ready", SimpleNamespace(wait=lambda timeout=None: waits.append(timeout)))
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert (r.status_code, r.json()["error"]) == (503, "engine_starting")
    assert waits == [7]


def test_weights_are_clipped(worker, monkeypatch):
    client, main = worker()
    result = native_proc.NativeResult(np.array([0]), np.array([[1.5, -0.5, 0.5]], np.float32), 1.0)
    monkeypatch.setattr(main.rt.native, "animate", lambda samples, emotion: result)
    r = client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)})
    assert r.json()["frames"] == [{"t": 0.0, "w": [1.0, 0.0, 0.5]}]


def test_the_process_ends_with_the_service(worker):
    client, main = worker()
    proc = main.rt.native.proc
    worker.stop(client)
    assert proc.wait(10) != 0


def test_health_does_not_use_the_thread_pool(worker):
    _, main = worker()
    assert inspect.iscoroutinefunction(main.health)


def test_escaped_slashes_do_not_make_a_clip_too_long(worker):
    client, main = worker()
    audio = base64.b64encode(b"\xff" * int(main.MAX_SECONDS * 32000)).decode()  # all "/"
    r = client.post("/animate", headers=AUTH, content='{"audio":"%s"}' % audio.replace("/", "\\/"))
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("key", [None, "", " \n"])
def test_the_service_does_not_start_without_a_key(worker, monkeypatch, key):
    _, main = worker()
    if key is None:
        monkeypatch.delenv("API_KEY")
    else:
        monkeypatch.setenv("API_KEY", key)
    with pytest.raises(SystemExit, match="API_KEY is not set"):
        importlib.reload(main)


def test_a_key_that_ends_in_a_newline_works(worker):
    client, _ = worker(API_KEY="worker-shared-key\n")
    assert client.post("/animate", headers=AUTH, json={"audio": pcm_b64(1.0)}).status_code == 200
