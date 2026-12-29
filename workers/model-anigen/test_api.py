"""The HTTP service, with AniGen replaced by a stand-in. No GPU, no torch."""

import base64
import io
import logging
import os
import struct
import threading
import time
import uuid

os.environ["API_KEY"] = "test-key"
os.environ.pop("GCS_BUCKET", None)
os.environ.setdefault("FILES_DIR", "/tmp/model-anigen-unused")

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
import pipeline

KEY = {"Authorization": "Bearer test-key"}
GLB = b"glTF" + struct.pack("<II", 2, 12)


def data_uri(size=(24, 24), colour=(200, 40, 40)) -> str:
    buf = io.BytesIO()
    Image.new("RGB", size, colour).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def fake_run(image, output_glb, *, seed):
    output_glb.write_bytes(GLB)
    return 17


@pytest.fixture
def service(monkeypatch, tmp_path):
    """Start the service with the given stand-ins, on an empty folder."""
    clients = []

    def start(load=lambda: None, run=fake_run, **settings):
        monkeypatch.setattr(main, "FILES_DIR", str(tmp_path))
        for name, value in {"MODEL_LOAD_ATTEMPTS": 1, "MODEL_LOAD_RETRY_BASE_S": 0.0, **settings}.items():
            monkeypatch.setattr(main, name, value)
        monkeypatch.setattr(pipeline, "load_pipeline", load)
        monkeypatch.setattr(pipeline, "run_anigen", run)
        main._active.clear()
        client = TestClient(main.app)
        client.__enter__()
        clients.append(client)
        return client

    yield start
    for client in clients:
        client.__exit__(None, None, None)


def wait_for(check, timeout=10.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("timed out")


def finish(client, **body):
    """Send a job and return its final task record."""
    res = client.post("/infer", headers=KEY, json=body)
    assert res.status_code == 202, res.text
    task_id = res.json()["task_id"]

    def done():
        task = client.get(f"/tasks/{task_id}", headers=KEY).json()
        return task if task["status"] in ("done", "failed") else None

    return wait_for(done)


def test_a_job_gives_a_glb_and_its_joint_count(service):
    client = service()
    task = finish(client, images=[data_uri()])
    assert task["status"] == "done" and task["rigged"] is True
    assert task["joint_count"] == 17
    assert task["result_url"] == f"/results/{task['task_id']}.glb"
    res = client.get(task["result_url"], headers=KEY)
    assert res.content == GLB and res.headers["content-type"] == "model/gltf-binary"
    assert client.get(task["result_url"]).status_code == 401


def test_the_seed_reaches_anigen(service):
    seeds = []

    def run(image, output_glb, *, seed):
        seeds.append(seed)
        return fake_run(image, output_glb, seed=seed)

    client = service(run=run)
    for seed in (0, 2**32 - 1, None):
        assert finish(client, images=[data_uri()], seed=seed)["status"] == "done"
    assert seeds == [0, 2**32 - 1, 42]


def test_the_task_record_names_no_server_path(service, tmp_path):
    task = finish(service(), images=[data_uri()])
    assert str(tmp_path) not in str(task)


def test_a_finished_task_survives_a_restart(service):
    first = service()
    task = finish(first, images=[data_uri()])
    wait_for(lambda: not main._active)
    second = service()
    assert second.get(f"/tasks/{task['task_id']}", headers=KEY).json() == task


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer "}])
def test_the_key_is_required(service, headers):
    client = service()
    assert client.post("/infer", headers=headers, json={"images": [data_uri()]}).status_code == 401
    assert client.get(f"/tasks/{uuid.uuid4()}", headers=headers).status_code == 401
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path, headers=headers).status_code == 404


def test_unknown_and_malformed_ids_are_not_found(service):
    client = service()
    for task_id in (str(uuid.uuid4()), "nope", "..%2f..%2fetc%2fpasswd"):
        assert client.get(f"/tasks/{task_id}", headers=KEY).status_code == 404
        assert client.get(f"/results/{task_id}.glb", headers=KEY).status_code == 404


@pytest.mark.parametrize("body", [
    {"images": []},
    {"images": [data_uri()] * 7},
    {"images": [data_uri()], "seed": -1},
    {"images": [data_uri()], "seed": 2**32},
    {},
])
def test_bad_requests_are_refused(service, body):
    assert service().post("/infer", headers=KEY, json=body).status_code == 422


def test_a_422_does_not_repeat_the_picture(service):
    picture = data_uri()
    res = service().post("/infer", headers=KEY, json={"images": [picture], "seed": -1})
    assert picture not in res.text


def test_an_oversized_request_is_refused(service):
    client = service(MAX_BODY_BYTES=1000)
    assert client.post("/infer", headers=KEY, content=b"x" * 1001).status_code == 413


@pytest.mark.parametrize("source, message", [
    ("http://example.com/a.png", "must be an https"),
    ("/etc/passwd", "must be an https"),
    ("https://127.0.0.1/a.png", "disallowed address"),
    ("https://169.254.169.254/latest/meta-data/", "disallowed address"),
    ("https://[broken/a.png", "Invalid IPv6 URL"),
    ("https://1.1.1.1:99999/a.png", "invalid port"),
    ("data:image/png;base64,not-base64!!", "not valid base64"),
    ("data:image/png;base64,!!!!iVBORw0KGgo=", "not valid base64"),
    ("data:image/png", "not a decodable"),
    ("data:image/png;base64,AAAA", "not a decodable"),
])
def test_a_bad_picture_fails_the_task_with_a_reason(service, source, message):
    task = finish(service(), images=[source])
    assert task["status"] == "failed" and message in task["error"]


def test_a_slow_download_is_cut_off(service, monkeypatch):
    async def drip(client, url, *, max_bytes):
        await main.asyncio.sleep(30)

    monkeypatch.setattr(main, "fetch_remote_bytes_async", drip)
    task = finish(service(IMAGE_FETCH_TIMEOUT_S=0.1), images=["https://example.com/a.png"])
    assert task["status"] == "failed" and "did not download within" in task["error"]


def test_the_size_limit_holds_for_data_uris(service):
    task = finish(service(MAX_IMAGE_BYTES=50), images=[data_uri()])
    assert task["status"] == "failed" and "larger than 50 bytes" in task["error"]


def test_the_size_limit_holds_for_downloads(service, monkeypatch):
    limits = []

    async def fetch(client, url, *, max_bytes):
        limits.append(max_bytes)
        raise ValueError("response too large")

    monkeypatch.setattr(main, "fetch_remote_bytes_async", fetch)
    assert "too large" in finish(service(), images=["https://example.com/a.png"])["error"]
    assert limits == [16 * 1024 * 1024]


def test_slow_links_do_not_hold_up_other_pictures(service, monkeypatch):
    started, release = [], threading.Event()

    async def drip(client, url, *, max_bytes):
        started.append(url)
        while not release.is_set():
            await main.asyncio.sleep(0.02)
        raise ValueError("too slow")

    monkeypatch.setattr(main, "fetch_remote_bytes_async", drip)
    client = service()
    for _ in range(3):
        client.post("/infer", headers=KEY, json={"images": ["https://example.com/a.png"]})
    wait_for(lambda: len(started) == 2)
    try:
        assert finish(client, images=[data_uri()])["status"] == "done"
        assert len(started) == 2
    finally:
        release.set()


def test_two_pictures_are_decoded_at_once(service, monkeypatch):
    lock, release, running, most = threading.Lock(), threading.Event(), [], []

    def prepare(data):
        with lock:
            running.append(1)
            most.append(len(running))
        release.wait(10)
        with lock:
            running.pop()

    monkeypatch.setattr(pipeline, "prepare_image", prepare)
    client = service()
    for _ in range(4):
        assert client.post("/infer", headers=KEY, json={"images": [data_uri()]}).status_code == 202
    wait_for(lambda: len(most) >= 2)
    time.sleep(0.2)  # time for a third to start, if one could
    assert len(most) == 2
    release.set()
    wait_for(lambda: not main._active)
    assert len(most) == 4 and max(most) == 2


def test_the_first_picture_is_used(service):
    seen = []

    def run(image, output_glb, *, seed):
        seen.append(image.getpixel((0, 0)))
        return fake_run(image, output_glb, seed=seed)

    finish(service(run=run), images=[data_uri(colour=(1, 2, 3)), data_uri(colour=(4, 5, 6))])
    assert seen == [(1, 2, 3)]


def test_results_are_kept_for_hours(service):
    service(FILES_TTL_HOURS=72.0)
    assert main._storage.ttl_s == 72 * 3600


def test_callers_urls_are_not_logged():
    # Its own level, because pytest changes the root logger's.
    assert logging.getLogger("httpx").level == logging.WARNING


def test_a_fetch_error_does_not_repeat_the_url(service, monkeypatch):
    async def fail(client, url, *, max_bytes):
        raise main.httpx.ConnectError(f"cannot reach {url}")

    monkeypatch.setattr(main, "fetch_remote_bytes_async", fail)
    task = finish(service(), images=["https://example.com/a.png?signature=secret"])
    assert task["error"] == "could not fetch the image URL: ConnectError"


def test_an_unexpected_error_is_not_shown(service, monkeypatch):
    released = []
    monkeypatch.setattr(pipeline, "release_gpu_memory", lambda: released.append(1))

    def crash(image, output_glb, *, seed):
        raise RuntimeError("/secret/path")

    task = finish(service(run=crash), images=[data_uri()])
    assert task["status"] == "failed" and task["error"].startswith("internal error (ref ")
    assert released == [1]


def test_a_missing_skeleton_is_reported(service):
    def no_rig(image, output_glb, *, seed):
        raise pipeline.GenerationError("AniGen predicted no skeleton for this picture")

    assert "no skeleton" in finish(service(run=no_rig), images=[data_uri()])["error"]


def test_a_job_waiting_for_the_model_ends_when_loading_fails(service):
    release = threading.Event()

    def load():
        release.wait(10)
        raise RuntimeError("/secret/path")

    client = service(load=load)
    task_id = client.post("/infer", headers=KEY, json={"images": [data_uri()]}).json()["task_id"]
    assert client.get(f"/tasks/{task_id}", headers=KEY).json()["status"] == "queued"
    release.set()
    task = wait_for(lambda: (t := client.get(f"/tasks/{task_id}", headers=KEY).json())["status"] == "failed" and t)
    assert "the model did not load" in task["error"] and "/secret/path" not in task["error"]

    health = client.get("/health")
    assert health.status_code == 503 and health.json()["ok"] is False and health.json()["ready"] is False
    assert client.post("/infer", headers=KEY, json={"images": [data_uri()]}).status_code == 503


def test_a_job_does_not_wait_for_the_model_for_ever(service):
    release = threading.Event()
    client = service(load=lambda: release.wait(10), MODEL_WAIT_S=0.1)
    try:
        assert "still loading" in finish(client, images=[data_uri()])["error"]
    finally:
        release.set()


def test_loading_is_retried(service):
    calls = []

    def load():
        calls.append(1)
        if len(calls) < 3:
            raise RuntimeError("not yet")

    client = service(load=load, MODEL_LOAD_ATTEMPTS=4)
    wait_for(lambda: client.get("/health").json()["ready"])
    assert client.get("/health").json()["load_attempts"] == 3


def test_jobs_run_one_at_a_time_and_the_queue_is_limited(service):
    running, most, release = [], [], threading.Event()

    def run(image, output_glb, *, seed):
        running.append(1)
        most.append(len(running))
        release.wait(10)
        running.pop()
        return fake_run(image, output_glb, seed=seed)

    client = service(run=run, MAX_QUEUED=2)
    ids = []
    for _ in range(2):
        res = client.post("/infer", headers=KEY, json={"images": [data_uri()]})
        assert res.status_code == 202
        ids.append(res.json()["task_id"])
    assert client.post("/infer", headers=KEY, json={"images": [data_uri()]}).status_code == 429
    # Refused before the body is read: this one would be a 422.
    assert client.post("/infer", headers=KEY, content=b"{}").status_code == 429
    release.set()
    wait_for(lambda: all(client.get(f"/tasks/{i}", headers=KEY).json()["status"] == "done" for i in ids))
    assert max(most) == 1
    assert client.post("/infer", headers=KEY, json={"images": [data_uri()]}).status_code == 202


def test_health_and_root_need_no_key(service, tmp_path):
    client = service()
    wait_for(lambda: client.get("/health").json()["ready"])
    body = client.get("/health").json()
    assert body["ok"] is True and body["storage"] == "local" and str(tmp_path) not in str(body)
    assert client.get("/").json()["service"] == "model-anigen"
