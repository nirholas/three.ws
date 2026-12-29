"""The HTTP service with a stand-in for the GPU code: no torch, no weights."""

import asyncio
import base64
import gzip
import io
import json
import logging
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import uuid

os.environ["API_KEY"] = "test-key"
os.environ.pop("GCS_BUCKET", None)

import numpy as np
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

import engine
import main
import worker_security
from instance_health import ORPHAN_AFTER_SECS, MemorySample

GIB = 1024 ** 3
AUTH = {"Authorization": "Bearer test-key"}
GLB = b"glTF" + bytes(64)


def data_uri(img=None, fmt="PNG", **save):
    buf = io.BytesIO()
    (img or Image.new("RGBA", (24, 16), (200, 30, 30, 255))).save(buf, format=fmt, **save)
    return f"data:image/{fmt.lower()};base64," + base64.b64encode(buf.getvalue()).decode()


def host(limit_gib, used_gib=17):
    if limit_gib is None:
        return lambda: None
    return lambda: MemorySample(int(used_gib * GIB), int(limit_gib * GIB), "cgroup2")


class FakeEngine:
    """Records calls. `oom_above` makes larger sizes run out of GPU memory."""

    def __init__(self):
        self.calls = []
        self.released = 0
        self.oom_above = 10_000
        self.gate = threading.Event()
        self.gate.set()
        self.load_gate = threading.Event()
        self.load_gate.set()
        self.load_error = None
        self.alpha_mode, self.packed = "OPAQUE", True
        self.fail_with = None
        self.gpu_ok = True

    def load(self, weights_dir):
        self.load_gate.wait(10)
        if self.load_error:
            raise self.load_error

    def generate(self, image, resolution, seed, texture_size, decimation_target, sampler):
        self.calls.append({"image": image, "resolution": resolution, "seed": seed, "sampler": sampler,
                           "texture_size": texture_size, "decimation_target": decimation_target})
        self.gate.wait(10)
        if self.fail_with:
            raise self.fail_with
        if resolution > self.oom_above:
            raise engine.OutOfGpuMemory(f"not enough GPU memory at resolution {resolution}")
        return engine.Result(GLB, self.alpha_mode, self.packed, 1280 if resolution == 1536 else resolution)

    def release_memory(self):
        self.released += 1

    def gpu_works(self):
        return self.gpu_ok


@pytest.fixture
def fake(monkeypatch, tmp_path):
    fake = FakeEngine()
    for name in ("load", "generate", "release_memory", "gpu_works"):
        monkeypatch.setattr(engine, name, getattr(fake, name))
    monkeypatch.setattr(main, "OUTPUT_DIR", str(tmp_path))
    monkeypatch.setattr(main, "read_memory", host(64))
    for name, value in {"_ready": False, "_load_error": None, "_draining": False,
                        "_restart_signalled": False, "_memory_baseline": None,
                        "_tasks": {}, "_live_tasks": set(), "_task_locks": {}}.items():
        monkeypatch.setattr(main, name, value)
    yield fake
    fake.gate.set()
    fake.load_gate.set()


@pytest.fixture
def client(fake):
    with TestClient(main.app) as client:
        yield client


def submit(client, **body):
    res = client.post("/infer", headers=AUTH, json={"images": [data_uri()], **body})
    assert res.status_code == 202, res.text
    return res.json()["task_id"]


def poll(client, task_id):
    res = client.get(f"/tasks/{task_id}", headers=AUTH)
    assert res.status_code == 200, res.text
    return res.json()


def wait_for(condition, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(0.01)
    raise AssertionError("timed out")


def finish(client, task_id):
    return wait_for(lambda: (t := poll(client, task_id))["status"] in main.TERMINAL and t)


# ── a job from start to end ──────────────────────────────────────────────────


def test_a_job_runs_and_its_model_can_be_downloaded(client, fake):
    task = finish(client, submit(client, resolution=1024, sampler={"tex_slat": {"steps": 8}}))
    assert task["status"] == "done", task
    assert task["resolution"] == task["resolution_served"] == 1024
    assert task["bytes"] == len(GLB)
    assert task["params"] == {
        "seed": 42, "texture_size": 4096, "decimation_target": 1_000_000,
        "sampler": {"sparse_structure": {"steps": 12, "guidance_strength": 7.5},
                    "shape_slat": {"steps": 12, "guidance_strength": 7.5},
                    "tex_slat": {"steps": 8, "guidance_strength": 1.0}},
    }
    assert task["result_url"] == f"/results/{task['task_id']}.glb"
    assert client.get(task["result_url"]).status_code == 401
    res = client.get(task["result_url"], headers=AUTH)
    assert res.content == GLB and res.headers["content-type"] == "model/gltf-binary"
    assert fake.released == 1


def test_the_callers_settings_reach_the_model_and_the_task(client, fake):
    fake.alpha_mode, fake.packed = "BLEND", False
    task = finish(client, submit(client, resolution=512, seed=7, texture_size=1024, decimation_target=60_000))
    call = fake.calls[0]
    assert (call["seed"], call["texture_size"], call["decimation_target"]) == (7, 1024, 60_000)
    assert {k: task["params"][k] for k in ("seed", "texture_size", "decimation_target")} == {
        "seed": 7, "texture_size": 1024, "decimation_target": 60_000}
    assert (task["alpha_mode"], task["packed"]) == ("BLEND", False)


def test_a_finished_job_survives_a_restart(client):
    task_id = submit(client)
    done = finish(client, task_id)
    wait_for(lambda: not main._live_tasks)
    main._tasks.clear()
    assert poll(client, task_id) == done


def test_only_one_job_uses_the_gpu_at_a_time(client, fake):
    fake.gate.clear()
    first, second = submit(client), submit(client)
    wait_for(lambda: fake.calls)
    time.sleep(0.2)
    assert len(fake.calls) == 1
    assert {poll(client, first)["status"], poll(client, second)["status"]} == {"running", "queued"}
    fake.gate.set()
    assert finish(client, first)["status"] == finish(client, second)["status"] == "done"
    assert max(poll(client, t)["queue_ms"] for t in (first, second)) >= 200


# ── resolution ───────────────────────────────────────────────────────────────


def test_running_out_of_gpu_memory_steps_down_and_says_so(client, fake):
    fake.oom_above = 512
    task = finish(client, submit(client, tier="max"))
    assert [c["resolution"] for c in fake.calls] == [1536, 1024, 512]
    assert (task["resolution"], task["resolution_served"]) == (1536, 512)
    assert task["params"]["texture_size"] == 2048


def test_the_smallest_size_that_does_not_fit_fails_with_the_reason(client, fake):
    fake.oom_above = 0
    task = finish(client, submit(client))
    assert task["status"] == "failed" and "not enough GPU memory" in task["error"]


def test_the_grid_trellis_really_used_is_reported(client):
    # TRELLIS.2 lowers 1536 by itself for dense objects.
    assert finish(client, submit(client, resolution=1536))["resolution_served"] == 1280


@pytest.mark.parametrize("limit,cap,tier,expected", [
    (32, 1536, "draft", 512), (32, 1536, "max", 512), (32, 1536, None, 512),
    (64, 1536, "standard", 1024), (64, 1536, "max", 1536),
    (None, 1536, "standard", 1024),
    (128, 1024, "max", 1024),
])
def test_host_memory_and_max_resolution_cap_the_size(client, fake, monkeypatch, limit, cap, tier, expected):
    monkeypatch.setattr(main, "read_memory", host(limit))
    monkeypatch.setattr(main, "MAX_RESOLUTION", cap)
    finish(client, submit(client, tier=tier))
    assert fake.calls[0]["resolution"] == expected


def test_health_lists_only_sizes_the_host_can_finish(client, monkeypatch):
    assert client.get("/health").json()["resolutions"] == [512, 1024, 1536]
    monkeypatch.setattr(main, "read_memory", host(32))
    body = client.get("/health").json()
    assert body["resolutions"] == [512] and body["default_resolution"] == 512


# ── the caller's request ─────────────────────────────────────────────────────


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer "}])
def test_a_missing_or_wrong_key_is_a_401(client, headers):
    assert client.post("/infer", headers=headers, json={"images": [data_uri()]}).status_code == 401
    assert client.get(f"/tasks/{uuid.uuid4()}", headers=headers).status_code == 401
    assert client.get(f"/results/{uuid.uuid4()}.glb", headers=headers).status_code == 401


@pytest.mark.parametrize("body", [
    {}, {"images": []}, {"images": [data_uri()] * 7}, {"images": ["x"], "sampler": "fast"},
    {"images": ["x"], "seed": -1}, {"images": ["x"], "seed": 2**63},
])
def test_an_invalid_request_is_a_422(client, body):
    assert client.post("/infer", headers=AUTH, json=body).status_code == 422


def test_validation_errors_do_not_repeat_the_image(client):
    res = client.post("/infer", headers=AUTH, json={"images": ["A" * 5000] * 7})
    assert res.status_code == 422 and len(res.content) < 1000


def test_an_oversized_request_is_cut_off(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BYTES", 1000)
    res = client.post("/infer", headers=AUTH, content=iter([b"x" * 600, b"x" * 600]))
    assert res.status_code == 413


def test_an_oversized_request_is_not_read_to_the_end(monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BYTES", 1000)
    read = []

    class Endless:
        async def stream(self):
            for n in range(100):
                read.append(n)
                yield b"x" * 600

    with pytest.raises(HTTPException) as error:
        asyncio.run(main._read_request(Endless()))
    assert error.value.status_code == 413 and len(read) == 2


def test_the_service_does_not_start_without_a_key():
    run = subprocess.run([sys.executable, "-c", "import main"], env={**os.environ, "API_KEY": ""},
                         cwd=os.path.dirname(main.__file__), capture_output=True, text=True)
    assert run.returncode != 0 and "set API_KEY" in run.stderr


def test_a_full_queue_is_a_429(client, fake, monkeypatch):
    monkeypatch.setattr(main, "MAX_QUEUED", 2)
    fake.gate.clear()
    tasks = [submit(client), submit(client)]
    assert client.post("/infer", headers=AUTH, json={"images": [data_uri()]}).status_code == 429
    fake.gate.set()
    for task_id in tasks:
        finish(client, task_id)
    wait_for(lambda: not main._live_tasks)
    submit(client)


def test_an_infinite_sampler_value_does_not_strand_the_job(client, fake):
    res = client.post("/infer", headers={**AUTH, "content-type": "application/json"},
                      content=json.dumps({"images": [data_uri()]})[:-1]
                      + ', "sampler": {"tex_slat": {"steps": 1e999}}}')
    assert finish(client, res.json()["task_id"])["status"] == "done"
    assert fake.calls[0]["sampler"] == {}


@pytest.mark.parametrize("task_id", ["nope", "..%2f..%2fetc%2fpasswd", str(uuid.uuid4())])
def test_unknown_and_malformed_ids_are_a_404(client, task_id):
    assert client.get(f"/tasks/{task_id}", headers=AUTH).status_code == 404
    assert client.get(f"/results/{task_id}.glb", headers=AUTH).status_code == 404


# ── the caller's image ───────────────────────────────────────────────────────


@pytest.mark.parametrize("src,reason", [
    ("data:image/png;base64", "decodable"),
    ("data:image/png;base64,!!aGVsbG8=", "not valid base64"),
    ("data:image/png;base64,aGVsbG8=", "decodable"),
    (data_uri(Image.new("RGB", (4, 4)), "GIF"), "decodable"),
    ("http://example.com/a.png", "must be an https://"),
    ("/etc/passwd", "must be an https://"),
    ("https://127.0.0.1/a.png", "refused"),
    ("https://169.254.169.254/latest/meta-data/", "refused"),
    ("https://[/a.png", "refused to fetch"),
    ("https://1.1.1.1/\x00.png", "could not fetch the image URL: InvalidURL"),
])
def test_a_bad_image_fails_with_a_reason_the_caller_can_use(client, fake, src, reason):
    task = finish(client, submit(client, images=[src]))
    assert task["status"] == "failed" and reason in task["error"], task
    assert not fake.calls


def test_a_decompression_bomb_is_refused(client, fake):
    bomb = data_uri(Image.new("1", (9000, 9000)))
    assert len(bomb) < 100_000
    task = finish(client, submit(client, images=[bomb]))
    assert task["status"] == "failed" and "at most 64 megapixels" in task["error"]
    assert not fake.calls


def test_an_inline_image_has_a_size_limit(client, fake, monkeypatch):
    monkeypatch.setattr(main, "MAX_IMAGE_BYTES", 50)
    task = finish(client, submit(client))
    assert task["error"] == "the image is larger than 50 bytes" and not fake.calls


def test_a_16_bit_grey_png_is_scaled_not_clipped(client, fake):
    ramp = Image.fromarray((np.arange(256, dtype=np.uint16) * 257).reshape(16, 16))
    # 0x0202 is one step of the ramp; 0x0203 shares its high byte and must stay visible.
    ramp.putpixel((3, 0), 0x0203)
    finish(client, submit(client, images=[data_uri(ramp, transparency=0x0202)]))
    pixels = np.asarray(fake.calls[0]["image"]).reshape(-1, 4)
    expected = np.arange(256)
    expected[3] = 2
    assert all((pixels[:, channel] == expected).all() for channel in range(3))
    assert np.flatnonzero(pixels[:, 3] != 255).tolist() == [2] and pixels[2, 3] == 0


def test_transparency_is_kept(client, fake):
    finish(client, submit(client, images=[data_uri(Image.new("RGBA", (8, 8), (1, 2, 3, 40)))]))
    image = fake.calls[0]["image"]
    assert image.mode == "RGBA" and image.getpixel((0, 0)) == (1, 2, 3, 40)


def test_a_sideways_phone_photo_is_turned_upright(client, fake):
    exif = Image.Exif()
    exif[0x0112] = 6
    finish(client, submit(client, images=[data_uri(Image.new("RGB", (40, 20)), "JPEG", exif=exif)]))
    assert fake.calls[0]["image"].size == (20, 40)


@pytest.fixture
def picture_host(monkeypatch):
    """Answers https://host.test/ with whatever the test puts in `reply`."""
    listener = socket.create_server(("127.0.0.1", 0))
    state = {"status": "200 OK", "headers": "", "body": b"", "request": b""}

    def serve():
        try:
            while True:
                conn, _ = listener.accept()
                with conn:
                    state["request"] = conn.recv(65536)
                    conn.sendall(f"HTTP/1.1 {state['status']}\r\n{state['headers']}Connection: close\r\n\r\n".encode()
                                 + state["body"])
        except OSError:
            pass

    threading.Thread(target=serve, daemon=True).start()
    port = listener.getsockname()[1]
    monkeypatch.setattr(worker_security, "assert_safe_url",
                        lambda url, allow_http=False: url.replace("https://host.test", f"http://127.0.0.1:{port}"))
    yield state
    listener.close()


def png_bytes():
    return base64.b64decode(data_uri().partition(",")[2])


def test_an_image_url_is_downloaded(client, fake, picture_host):
    picture_host["body"] = png_bytes()
    assert finish(client, submit(client, images=["https://host.test/a.png"]))["status"] == "done"
    assert fake.calls[0]["image"].size == (24, 16)
    assert b"accept-encoding: identity\r\n" in picture_host["request"].lower()


@pytest.mark.parametrize("encoding", ["gzip, gzip", "gzip", "zstd"])
def test_a_compressed_reply_is_refused_before_it_is_unpacked(client, fake, picture_host, encoding):
    body = gzip.compress(gzip.compress(bytes(32 << 20)))
    assert len(body) < 1000
    picture_host.update(headers=f"Content-Encoding: {encoding}\r\n", body=body)
    task = finish(client, submit(client, images=["https://host.test/a.png"]))
    assert "the reply is compressed" in task["error"] and not fake.calls


def test_a_compressed_error_page_still_reports_its_status(client, picture_host):
    picture_host.update(status="404 Not Found", headers="Content-Encoding: gzip\r\n", body=gzip.compress(b"no"))
    task = finish(client, submit(client, images=["https://host.test/a.png"]))
    assert task["error"] == "the image URL returned HTTP 404"


def test_a_download_has_a_size_limit(client, fake, picture_host, monkeypatch):
    monkeypatch.setattr(main, "MAX_IMAGE_BYTES", 50)
    picture_host["body"] = png_bytes()
    task = finish(client, submit(client, images=["https://host.test/a.png"]))
    assert "exceeded 50 bytes" in task["error"] and not fake.calls


def test_a_long_host_name_is_not_repeated_in_full(client, monkeypatch):
    def unknown(*args, **kwargs):
        raise socket.gaierror("unknown")

    monkeypatch.setattr(worker_security.socket, "getaddrinfo", unknown)
    for url in ("https://" + "a" * 5000 + ".test/a.png", "https://[" + "a" * 5000 + "]/a.png"):
        assert len(finish(client, submit(client, images=[url]))["error"]) < 300


def test_slow_host_names_hold_up_no_other_job(client, monkeypatch):
    release, held_up = threading.Event(), []

    def slow_lookup(url, allow_http=False):
        if not release.wait(10):
            held_up.append(url)  # the pool was full, so nothing went on until now
        raise worker_security.UnsafeUrlError("could not resolve host")

    monkeypatch.setattr(worker_security, "assert_safe_url", slow_lookup)
    monkeypatch.setattr(main, "MAX_QUEUED", 100)
    # More than the threads of asyncio's shared pool, which has at most 32.
    slow = [submit(client, images=["https://slow.test/a.png"]) for _ in range(33)]
    try:
        assert finish(client, submit(client))["status"] == "done" and not held_up
    finally:
        release.set()
    assert all(finish(client, task_id)["status"] == "failed" for task_id in slow)


@pytest.fixture
def slow_server(monkeypatch):
    """Sends one byte at a time, so no single read ever times out."""
    listener = socket.create_server(("127.0.0.1", 0))
    stop = threading.Event()

    def serve():
        try:
            conn, _ = listener.accept()
            conn.recv(4096)
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n")
            while not stop.wait(0.05):
                conn.sendall(b"x")
        except OSError:
            pass

    threading.Thread(target=serve, daemon=True).start()
    port = listener.getsockname()[1]
    # The real check refuses both http and 127.0.0.1.
    monkeypatch.setattr(worker_security, "assert_safe_url",
                        lambda url, allow_http=False: url.replace("https://slow.test", f"http://127.0.0.1:{port}"))
    yield
    stop.set()
    listener.close()


def test_a_slow_image_host_is_cut_off_and_holds_up_no_other_job(client, slow_server, monkeypatch):
    monkeypatch.setattr(main, "IMAGE_FETCH_TIMEOUT_S", 2.0)
    slow = submit(client, images=["https://slow.test/a.png"])
    assert finish(client, submit(client))["status"] == "done"
    assert poll(client, slow)["status"] == "queued"
    task = finish(client, slow)
    assert task["status"] == "failed" and "took longer than 2 s" in task["error"]


def test_signed_image_urls_stay_out_of_the_log():
    assert not logging.getLogger("httpx").isEnabledFor(logging.INFO)


# ── loading ──────────────────────────────────────────────────────────────────


def test_a_failed_load_fails_waiting_jobs_at_once_and_refuses_new_ones(fake):
    fake.load_gate.clear()
    with TestClient(main.app) as client:
        assert client.get("/health").json()["ready"] is False
        waiting = submit(client)
        fake.load_error = engine.LoadError("model weights are missing: pipeline.json")
        fake.load_gate.set()
        task = finish(client, waiting)
        assert task["error"] == "model unavailable: model weights are missing: pipeline.json"
        health = client.get("/health")
        assert health.status_code == 503 and health.json()["ok"] is False
        assert "pipeline.json" in health.json()["load_error"]
        assert client.post("/infer", headers=AUTH, json={"images": [data_uri()]}).status_code == 503


def test_an_unexpected_load_error_is_not_exposed(fake):
    fake.load_error = OSError("/secret/path")
    with TestClient(main.app) as client:
        body = wait_for(lambda: (h := client.get("/health").json())["load_error"] and h)
        assert "secret" not in body["load_error"] and "internal error (ref" in body["load_error"]


# ── a GPU that stops working ─────────────────────────────────────────────────


def test_a_broken_gpu_is_unhealthy_and_takes_no_more_jobs(client, fake):
    fake.fail_with, fake.gpu_ok = RuntimeError("CUDA error: /secret"), False
    task = finish(client, submit(client))
    assert "internal error (ref" in task["error"] and "secret" not in task["error"]
    health = wait_for(lambda: (h := client.get("/health")).status_code == 503 and h.json())
    assert (health["ok"], health["ready"]) == (False, False) and "GPU stopped working" in health["load_error"]
    assert client.post("/infer", headers=AUTH, json={"images": [data_uri()]}).status_code == 503


def test_a_failed_job_on_a_working_gpu_does_not_stop_the_service(client, fake):
    fake.fail_with = RuntimeError("shape mismatch")
    assert finish(client, submit(client))["status"] == "failed"
    wait_for(lambda: not main._live_tasks)
    assert client.get("/health").status_code == 200
    fake.fail_with = None
    assert finish(client, submit(client))["status"] == "done"


# ── records ──────────────────────────────────────────────────────────────────


def test_a_task_whose_instance_died_is_reported_as_failed(client):
    task_id = str(uuid.uuid4())
    record = {"task_id": task_id, "status": "running", "updated_at": time.time()}
    main._storage.write_task(record)
    assert poll(client, task_id)["status"] == "running"
    main._storage.write_task({**record, "updated_at": time.time() - ORPHAN_AFTER_SECS - 1})
    task = poll(client, task_id)
    assert task["status"] == "failed" and "send it again" in task["error"]
    assert main._storage.read_task(task_id) == task


def test_a_job_that_is_running_here_is_never_reported_as_dead(client, fake):
    # Its record can go stale when heartbeats cannot be stored.
    fake.gate.clear()
    task_id = submit(client)
    wait_for(lambda: fake.calls)
    main._storage.write_task({"task_id": task_id, "status": "running", "updated_at": 0})
    assert poll(client, task_id)["status"] == "running"
    fake.gate.set()
    assert finish(client, task_id)["status"] == "done"


def test_a_storage_error_during_a_job_does_not_end_it(client, fake, monkeypatch):
    fake.gate.clear()
    task_id = submit(client)
    wait_for(lambda: fake.calls)

    def broken(task):
        raise OSError("disk full")

    monkeypatch.setattr(main._storage, "write_task", broken)
    fake.gate.set()
    assert finish(client, task_id)["status"] == "done"
    res = client.post("/infer", headers=AUTH, json={"images": [data_uri()]})
    assert res.status_code == 503 and "disk full" not in res.text
    wait_for(lambda: not main._live_tasks)


def test_the_final_status_is_stored_after_a_storage_error(client, monkeypatch):
    monkeypatch.setattr(main, "FINAL_WRITE_RETRY_S", (0.01, 0.01))
    write_task, failures = main._storage.write_task, []

    def flaky(task):
        if task["status"] == "done" and len(failures) < 2:
            failures.append(task)
            raise OSError("storage is down")
        write_task(task)

    monkeypatch.setattr(main._storage, "write_task", flaky)
    task_id = submit(client)
    wait_for(lambda: task_id not in main._live_tasks)
    assert len(failures) == 2 and main._storage.read_task(task_id)["status"] == "done"


def test_a_running_job_keeps_its_record_fresh(client, fake, monkeypatch):
    monkeypatch.setattr(main, "HEARTBEAT_SECS", 0.02)
    fake.gate.clear()
    task_id = submit(client)
    wait_for(lambda: fake.calls)
    before = main._storage.read_task(task_id)["updated_at"]
    wait_for(lambda: main._storage.read_task(task_id)["updated_at"] > before)
    fake.gate.set()


def test_finished_tasks_do_not_pile_up_in_memory(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_CACHED_TASKS", 2)
    tasks = [submit(client) for _ in range(4)]
    for task_id in tasks:
        finish(client, task_id)
    wait_for(lambda: not main._live_tasks)
    assert len(main._tasks) == 2 and not main._task_locks
    assert all(poll(client, t)["status"] == "done" for t in tasks)


# ── restart between jobs ─────────────────────────────────────────────────────


@pytest.fixture
def signals(monkeypatch):
    sent = []
    monkeypatch.setattr(signal, "raise_signal", sent.append)
    return sent


def test_a_full_host_does_not_stop_the_service_by_default(client, monkeypatch, signals):
    monkeypatch.setattr(main, "_memory_baseline", host(64, 20)())
    monkeypatch.setattr(main, "read_memory", host(64, 63))
    finish(client, submit(client))
    wait_for(lambda: not main._live_tasks)
    assert not signals and not main._draining


def test_memory_is_compared_with_the_amount_after_loading(fake, monkeypatch):
    seen = []
    monkeypatch.setattr(main, "read_memory", host(64, 21))
    monkeypatch.setattr(main, "should_recycle", lambda sample, baseline: seen.append(baseline))
    with TestClient(main.app) as client:
        finish(client, submit(client))
        wait_for(lambda: seen)
    assert seen == [host(64, 21)()]


def test_a_restart_waits_for_a_job_that_is_still_being_accepted(client, fake, monkeypatch, signals):
    monkeypatch.setattr(main, "should_recycle", lambda *a: True)
    fake.gate.clear()
    first = submit(client)
    wait_for(lambda: fake.calls)
    write_task, entered, release = main._storage.write_task, threading.Event(), threading.Event()

    def slow_first_write(task):
        if task["status"] == "queued" and task["task_id"] != first:
            entered.set()
            release.wait(10)
        write_task(task)

    monkeypatch.setattr(main._storage, "write_task", slow_first_write)
    second = {}
    poster = threading.Thread(target=lambda: second.update(id=submit(client)))
    poster.start()
    entered.wait(10)
    fake.gate.set()
    finish(client, first)
    wait_for(lambda: main._draining)
    assert not signals
    assert client.post("/infer", headers=AUTH, json={"images": [data_uri()]}).status_code == 503
    release.set()
    poster.join()
    assert finish(client, second["id"])["status"] == "done"
    wait_for(lambda: signals == [signal.SIGTERM])
