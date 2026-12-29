"""The HTTP service with the download and the pipeline replaced: python -m pytest test_api.py"""

import asyncio
import gc
import json
import logging
import os
import subprocess
import sys
import threading
import time

import httpx
import pytest
from fastapi.testclient import TestClient

import main
import pano_depth
import pano_io
from worker_security import UnsupportedImageError

AUTH = {"Authorization": "Bearer test-key"}
URL = "https://example.com/a.jpg"


@pytest.fixture
def client(monkeypatch):
    main._tasks.clear()
    monkeypatch.setattr(main, "assert_safe_url", lambda url: url)
    monkeypatch.setattr(main, "download", lambda url: b"photo")
    monkeypatch.setattr(main, "get_model", lambda: None)
    monkeypatch.setattr(main.pipeline, "run", fake_run)
    with TestClient(main.app) as c:
        yield c


def fake_run(data, out_dir, model, mesh=True, **options):
    for name in ("depth.exr", "scene.ply") + (("scene.glb",) if mesh else ()):
        (out_dir / name).write_bytes(name.encode())
    return {"points": 1}


def submit(client, **body):
    r = client.post("/infer", json={"image_url": URL, **body}, headers=AUTH)
    assert r.status_code == 202, r.text
    return r.json()["task_id"]


def finish(client, task_id):
    for _ in range(500):
        task = client.get(f"/tasks/{task_id}", headers=AUTH).json()
        if task["status"] in ("succeeded", "failed"):
            return task
        time.sleep(0.01)
    raise AssertionError(f"task did not finish: {task}")


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": "Bearer "}])
def test_key_is_required(client, headers):
    assert client.post("/infer", json={"image_url": URL}, headers=headers).status_code == 401
    assert client.get("/tasks/abc", headers=headers).status_code == 401


def test_key_is_checked_before_the_body_is_read():
    """Without a key, not one byte of the body is asked for."""
    sent = []

    async def receive():
        raise AssertionError("the body was read")

    async def send(message):
        sent.append(message)

    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http",
             "path": "/infer", "raw_path": b"/infer", "root_path": "", "query_string": b"",
             "headers": [(b"content-type", b"application/json")], "client": ("127.0.0.1", 1), "server": ("test", 80)}
    asyncio.run(main.app(scope, receive, send))
    assert sent[0]["status"] == 401


def test_body_is_read_only_up_to_the_limit(client):
    exact = json.dumps({"image_url": URL}).encode().ljust(main.MAX_BODY_BYTES)
    assert client.post("/infer", content=exact, headers=AUTH).status_code == 202
    r = client.post("/infer", content=exact + b" ", headers=AUTH)
    assert r.status_code == 413 and r.json()["detail"]["error"] == "body_too_large"


@pytest.mark.parametrize("body", [
    b"", b"{", b"[]", b"\xff\xfe", b'{"image_url": "x"}', b'{"image_url": "\\ud800aaaaaaaaaa"}',
    b'{"image_url": "https://example.com/a.jpg", "max_faces": 1}',
])
def test_a_bad_body_is_422(client, body):
    r = client.post("/infer", content=body, headers=AUTH)
    assert r.status_code == 422 and r.json()["detail"][0]["msg"]


def test_there_are_no_open_pages_besides_health_and_files(client):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_max_concurrent_must_be_positive():
    """With 0, every task would wait for ever."""
    done = subprocess.run([sys.executable, "-c", "import main"], env={**os.environ, "MAX_CONCURRENT": "0"},
                          cwd=os.path.dirname(main.__file__), capture_output=True, text=True)
    assert done.returncode != 0 and "MAX_CONCURRENT must be at least 1" in done.stderr


@pytest.mark.parametrize("url", [
    "http://169.254.169.254/latest/meta-data/",
    "https://127.0.0.1:8080/x.jpg",
    "https://localhost/x.jpg",
    "file:///etc/passwd",
    "https://10.0.0.5/x.jpg",
    "https://[bad/x.jpg",
    "https://" + "a" * 70 + ".com/x.jpg",
])
def test_unsafe_and_malformed_urls_are_refused(url):
    with TestClient(main.app) as client:
        r = client.post("/infer", json={"image_url": url}, headers=AUTH)
    assert r.status_code == 400 and r.json()["detail"]["error"] == "unsafe_url"


def test_a_job_from_start_to_download(client):
    task_id = submit(client, job_id="mine")
    task = finish(client, task_id)
    assert task["status"] == "succeeded" and task["progress"] == 1.0 and task["job_id"] == "mine"
    result = task["result"]
    assert result["stats"] == {"points": 1}
    for kind, name in {"glb": "scene.glb", "ply": "scene.ply", "depth": "depth.exr"}.items():
        assert result[f"{kind}_url"] == f"https://depth.example/files/depth/{task_id}/{name}"
        assert client.get(f"/files/depth/{task_id}/{name}").content == name.encode()
    assert client.get(f"/files/depth/{task_id}/task.json").status_code == 404

    main._tasks.clear()  # a restart, or another instance
    assert client.get(f"/tasks/{task_id}", headers=AUTH).json() == task


def test_without_a_mesh_there_is_no_glb(client):
    assert finish(client, submit(client, mesh=False))["result"]["glb_url"] is None


def test_waiting_tasks_are_on_record_bounded_and_never_forgotten(client, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(main, "download", lambda url: gate.wait(10) and b"photo")
    monkeypatch.setattr(main, "MAX_QUEUE", 3)
    monkeypatch.setattr(main, "TASK_HISTORY", 1)
    try:
        ids = [submit(client) for _ in range(3)]
        assert client.post("/infer", json={"image_url": URL}, headers=AUTH).status_code == 429
        assert set(ids) <= set(main._tasks)
        gc.collect()
        for task_id in ids:
            assert main.store.read_json(f"depth/{task_id}/task.json")["status"] in ("queued", "running")
    finally:
        gate.set()
    assert [finish(client, i)["status"] for i in ids] == ["succeeded"] * 3
    last = submit(client)
    assert finish(client, last)["status"] == "succeeded"
    assert list(main._tasks) == [last]
    assert finish(client, ids[0])["status"] == "succeeded"  # from storage


def test_background_jobs_are_referenced(client, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(main, "download", lambda url: gate.wait(10) and b"photo")
    task_id = submit(client)
    assert len(main._jobs) == 1
    gate.set()
    finish(client, task_id)
    for _ in range(100):
        if not main._jobs:
            break
        time.sleep(0.01)
    assert not main._jobs


@pytest.mark.parametrize("exc,code,says", [
    (pano_io.NotEquirectError("image is 4x3"), "not_equirect", "4x3"),
    (UnsupportedImageError("not an image"), "unsupported_image", "not an image"),
    (pano_depth.NoDepthError(pano_depth.NO_DEPTH), "no_depth", "no usable depth"),
    (RuntimeError("/secret/path"), "internal", "internal error (ref"),
])
def test_failures_have_a_code(client, monkeypatch, exc, code, says):
    def fail(*a, **k):
        raise exc

    monkeypatch.setattr(main.pipeline, "run", fail)
    task = finish(client, submit(client))
    assert task["status"] == "failed" and task["error"]["code"] == code
    assert says in task["error"]["message"] and "/secret" not in json.dumps(task)


def test_full_disk_fails_the_task(client, monkeypatch):
    def full(**k):
        raise OSError("no space left")

    monkeypatch.setattr(main.tempfile, "mkdtemp", full)
    assert finish(client, submit(client))["error"]["code"] == "internal"


def test_storage_outage_is_not_a_404(client, monkeypatch):
    def down(key):
        raise ConnectionError("down")

    monkeypatch.setattr(main.store, "read_json", down)
    assert client.get(f"/tasks/{'0' * 32}", headers=AUTH).status_code == 503


def test_unknown_task_is_404(client):
    assert client.get("/tasks/does-not-exist", headers=AUTH).status_code == 404
    assert client.get(f"/tasks/{'0' * 32}", headers=AUTH).status_code == 404


def test_health_needs_no_key(client):
    body = client.get("/health").json()
    assert body["ok"] is True and body["weights_present"] is False
    assert {"gpu_available", "model", "model_loaded"} <= set(body)


def test_download_has_a_total_time_limit(monkeypatch):
    async def drip(client, url, max_bytes):
        while True:
            await asyncio.sleep(0.01)

    monkeypatch.setattr(main, "fetch_remote_bytes_async", drip)
    monkeypatch.setattr(main, "DOWNLOAD_TIMEOUT_S", 0.1)
    with pytest.raises(main.TaskError) as err:
        main.download(URL)
    assert err.value.code == "fetch_failed"


@pytest.mark.parametrize("exc,code", [
    (ValueError("response exceeded 5 bytes"), "image_too_large"),
    (ValueError("response too large: 5 bytes"), "image_too_large"),
    (ValueError("Invalid IPv6 URL"), "fetch_failed"),
    (httpx.InvalidURL("bad"), "fetch_failed"),
    (httpx.ConnectError("refused"), "fetch_failed"),
    (main.UnsafeUrlError("private"), "unsafe_url"),
])
def test_download_errors(monkeypatch, exc, code):
    async def fail(client, url, max_bytes):
        raise exc

    monkeypatch.setattr(main, "fetch_remote_bytes_async", fail)
    with pytest.raises(main.TaskError) as err:
        main.download(URL)
    assert err.value.code == code


PUBLIC_IP = "https://1.1.1.1/a.jpg"  # an address, so the check needs no DNS


def serve(monkeypatch, handler):
    client = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **k: client(transport=httpx.MockTransport(handler), **k))


def test_a_redirect_to_a_private_address_is_refused(monkeypatch):
    asked = []

    def redirect(request):
        asked.append(request.url.host)
        return httpx.Response(302, headers={"location": "https://169.254.169.254/latest/"})

    serve(monkeypatch, redirect)
    with pytest.raises(main.TaskError) as err:
        main.download(PUBLIC_IP)
    assert err.value.code == "unsafe_url" and asked == ["1.1.1.1"]


def test_a_photo_over_the_limit_is_refused_while_it_arrives(monkeypatch):
    async def body(size):
        for _ in range(size):
            yield b"x"

    size = 1000
    serve(monkeypatch, lambda request: httpx.Response(200, content=body(size)))  # no Content-Length
    monkeypatch.setattr(main, "MAX_IMAGE_BYTES", 1000)
    assert main.download(PUBLIC_IP) == b"x" * 1000
    size = 1001
    with pytest.raises(main.TaskError) as err:
        main.download(PUBLIC_IP)
    assert err.value.code == "image_too_large"


def test_signed_addresses_stay_out_of_the_log():
    assert logging.getLogger("httpx").level == logging.WARNING


def test_missing_weights_are_not_looked_up_online(monkeypatch):
    """MoGe treats a path that does not exist as a repository to download."""
    import sys
    import types

    fake = types.ModuleType("moge.model.v2")
    fake.MoGeModel = None  # touching it would raise AttributeError
    monkeypatch.setitem(sys.modules, "torch", types.ModuleType("torch"))
    monkeypatch.setitem(sys.modules, "moge.model.v2", fake)
    with pytest.raises(FileNotFoundError):
        pano_depth.load_model("/nonexistent/model.pt", "cpu")
