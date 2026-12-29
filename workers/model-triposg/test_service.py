"""The HTTP service with local storage. Only the model is a stand-in."""

import asyncio
import base64
import io
import json
import os
import sys
import threading
import time
import uuid

import pytest
import trimesh
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

import main
import result_store
import source_image
import task_store
from conftest import cutout

AUTH = {"Authorization": "Bearer test-key"}


def data_uri(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


CUTOUT = data_uri(cutout())
OPAQUE = data_uri(Image.new("RGB", (64, 64), (90, 90, 90)))
OPTIONS = {"prompt": "", "scribble_confidence": 0.4, "seed": 0, "target_faces": None}


@pytest.fixture
def service(upstream, tmp_path, monkeypatch):
    for name in ("photo", "scribble"):
        (tmp_path / name).mkdir()
        (tmp_path / name / "model_index.json").write_text("{}")
    monkeypatch.setattr(main, "_model", main.TripoSG(str(tmp_path / "photo"), str(tmp_path / "scribble")))
    monkeypatch.setattr(main, "_load_error", None)
    monkeypatch.setattr(main, "_live", {})
    return tmp_path


def submit(client, **body):
    return client.post("/infer", json={"images": [CUTOUT], **body}, headers=AUTH)


def result(client, response) -> dict:
    assert response.status_code == 202, response.text
    return client.get(f"/tasks/{response.json()['task_id']}", headers=AUTH).json()


def test_a_photo_becomes_a_glb(service, upstream):
    with TestClient(main.app) as client:
        response = submit(client, seed=5, target_polycount=800)
        assert response.json()["status"] == "queued"
        task = result(client, response)
        assert main._live == {}  # read back from storage
        assert (task["status"], task["mode"]) == ("done", "image")
        name = f"triposg/{task['task_id']}.glb"
        assert task["result_url"] == f"https://mesh.example/files/{name}"
        glb = client.get(f"/files/{name}")
        assert glb.headers["content-type"] == "model/gltf-binary"
        assert len(trimesh.load(io.BytesIO(glb.content), file_type="glb", force="mesh").faces) <= 800
        assert upstream.calls[0]["seed"] == 5
        assert client.get(f"/files/triposg/tasks/{task['task_id']}.json").status_code == 404
        health = client.get("/health").json()
        assert health["ok"] and health["ready"] and health["jobs_waiting"] == 0


def test_a_sketch_becomes_a_glb(service, upstream):
    with TestClient(main.app) as client:
        task = result(client, submit(client, mode="scribble", prompt=" an owl ", scribble_confidence=0.9))
    assert (task["status"], task["mode"]) == ("done", "scribble")
    assert upstream.calls[0]["prompt"] == "an owl"
    assert upstream.calls[0]["attention_kwargs"]["cross_attention_2_scale"] == 0.9
    assert upstream.calls[0]["image"].getpixel((0, 0)) == (255, 255, 255)


def test_the_key_is_checked(service):
    with TestClient(main.app) as client:
        for headers in ({}, {"Authorization": "Bearer wrong"}):
            assert client.post("/infer", json={"images": [CUTOUT]}, headers=headers).status_code == 401
            assert client.get(f"/tasks/{uuid.uuid4()}", headers=headers).status_code == 401
        # Refused before the body is read, so before it is parsed.
        assert client.post("/infer", content=b"{broken").status_code == 401


@pytest.mark.parametrize(
    "body",
    [
        {"images": []},
        {"images": [CUTOUT] * 7},
        {"mode": "scribble"},
        {"mode": "scribble", "prompt": "x" * 1001},
        {"seed": -1},
        {"seed": 4_294_967_296},
        {"target_polycount": 12},
        {"scribble_confidence": 1.5},
    ],
)
def test_bad_requests_are_422(service, body):
    with TestClient(main.app) as client:
        assert submit(client, **body).status_code == 422


@pytest.mark.parametrize("field", ['"scribble_confidence": NaN', '"seed": 1e999', '"prompt": "\\ud800"'])
def test_values_json_cannot_repeat_are_422(service, field):
    with TestClient(main.app, raise_server_exceptions=False) as client:
        body = '{"images": ["x"], ' + field + "}"
        response = client.post("/infer", content=body, headers={**AUTH, "Content-Type": "application/json"})
        assert response.status_code == 422
        assert response.json()["detail"][0]["loc"] == ["body", field.split('"')[1]]


def test_a_bad_value_is_not_sent_back(service):
    with TestClient(main.app) as client:
        response = submit(client, images="x" * 100_000)
        assert response.status_code == 422
        assert len(response.content) < 1000


def test_large_bodies_are_refused_with_and_without_a_declared_length(service, monkeypatch):
    monkeypatch.setattr(main, "MAX_BODY_BYTES", 100)
    with TestClient(main.app) as client:
        assert client.post("/infer", content=b"x" * 101, headers=AUTH).status_code == 413
        chunks = (b"x" * 60 for _ in range(2))
        assert client.post("/infer", content=chunks, headers=AUTH).status_code == 413


def test_the_queue_is_limited(service, monkeypatch):
    with TestClient(main.app) as client:
        monkeypatch.setattr(main, "MAX_QUEUED", 1)
        main._live["busy"] = {"task_id": "busy", "status": "running"}
        assert submit(client).status_code == 429
        main._live["busy"]["status"] = "done"
        assert submit(client).status_code == 202


def test_bad_pictures_are_reported_as_such(service):
    with TestClient(main.app) as client:
        for src in ("data:image/png;base64", "ftp://x/a.png"):
            task = result(client, submit(client, images=[src]))
            assert task["status"] == "failed"
            assert task["error"].startswith("input image unusable: ")


def test_background_removal_failures(service, monkeypatch):
    with TestClient(main.app) as client:
        task = result(client, submit(client, images=[OPAQUE]))
        assert "background removal is not available" in task["error"]

        def no_subject(*_args, **_kwargs):
            raise main.NoSubjectFound("empty")

        monkeypatch.setattr(main, "matte_photo", no_subject)
        task = result(client, submit(client, images=[OPAQUE]))
        assert task["error"].startswith("input image unusable: no subject")


def test_internal_errors_keep_their_detail_in_the_log(service, monkeypatch):
    def crash(*_args, **_kwargs):
        raise RuntimeError("/weights/secret-path")

    with TestClient(main.app) as client:
        monkeypatch.setattr(main._model, "generate", crash)
        task = result(client, submit(client))
    assert task["status"] == "failed"
    assert task["error"].startswith("internal error (ref ")


def test_a_failed_load_fails_the_jobs_that_were_already_waiting(service, monkeypatch):
    release = threading.Event()

    def load():
        release.wait(10)
        raise RuntimeError("CUDA is missing")

    monkeypatch.setattr(main._model, "load", load)
    with TestClient(main.app) as client:
        threading.Timer(0.5, release.set).start()
        started = time.monotonic()
        task = result(client, submit(client))
        assert time.monotonic() - started < 5
        assert task["error"].startswith("the model is not available: internal error")
        health = client.get("/health").json()
        assert (health["ok"], health["ready"]) == (False, False)
        assert "CUDA" not in health["load_error"]


def test_missing_weights_are_explained(service):
    (service / "photo" / "model_index.json").unlink()
    with TestClient(main.app) as client:
        task = result(client, submit(client))
        assert "weights for image mode are not installed" in task["error"]


def test_jobs_run_one_at_a_time(service, monkeypatch):
    running, most = 0, 0

    def generate(*_args, **_kwargs):
        nonlocal running, most
        running += 1
        most = max(most, running)
        time.sleep(0.05)
        running -= 1
        return b"glb"

    async def run():
        async with main.lifespan(main.app):
            tasks = [{"task_id": str(uuid.uuid4()), "status": "queued", "mode": "image"} for _ in range(4)]
            await asyncio.gather(*(main._process(t, CUTOUT, {}) for t in tasks))
            return tasks

    monkeypatch.setattr(main._model, "generate", generate)
    assert [t["status"] for t in asyncio.run(run())] == ["done"] * 4
    assert most == 1


def test_a_slow_link_does_not_hold_up_other_pictures(service, monkeypatch):
    release = threading.Event()
    downloading = []

    def read_source(src):
        if src.startswith("https://"):
            downloading.append(src)
            release.wait(10)
        return source_image.read_source(CUTOUT)

    def new_task():
        return {"task_id": str(uuid.uuid4()), "status": "queued", "mode": "image"}

    async def run():
        async with main.lifespan(main.app):
            links = [new_task() for _ in range(8)]
            slow = [asyncio.create_task(main._process(t, "https://a.example/a.png", OPTIONS)) for t in links]
            await asyncio.sleep(0.1)
            other = new_task()
            try:
                await asyncio.wait_for(main._process(other, CUTOUT, OPTIONS), 5)
                before = [t["status"] for t in links]
                assert len(downloading) == main.MAX_DOWNLOADS
            finally:
                release.set()
            await asyncio.gather(*slow)
            return other["status"], before, [t["status"] for t in links]

    monkeypatch.setattr(main, "read_source", read_source)
    assert asyncio.run(run()) == ("done", ["queued"] * 8, ["done"] * 8)


def test_the_rembg_settings_are_used(service, monkeypatch):
    seen = {}

    def matte(img, **options):
        seen.update(options)
        return cutout()

    monkeypatch.setattr(main, "matte_photo", matte)
    monkeypatch.setattr(main, "REMBG_SERVICE_URL", "http://rembg:8080")
    monkeypatch.setattr(main, "REMBG_MODEL", "u2net")
    monkeypatch.setattr(main, "REMBG_TIMEOUT_S", 7.0)
    with TestClient(main.app) as client:
        assert result(client, submit(client, images=[OPAQUE]))["status"] == "done"
    assert seen == {"service_url": "http://rembg:8080", "api_key": "test-key", "model": "u2net", "timeout_s": 7.0}


def test_no_shape_is_reported_as_such(service, monkeypatch):
    def empty(*_args, **_kwargs):
        raise main.NoShapeFound("the model found no shape")

    with TestClient(main.app) as client:
        monkeypatch.setattr(main._model, "generate", empty)
        assert result(client, submit(client))["error"] == "the model found no shape"


def test_old_results_are_deleted_when_a_file_is_requested(service, tmp_path):
    app = FastAPI()
    bucket = result_store.LocalBucket(tmp_path / "files", "http://x/files")
    result_store.mount_files_route(app, lambda: bucket)
    name = f"triposg/{uuid.uuid4()}.glb"
    bucket.blob(name).upload_from_string(b"x")
    os.utime(bucket.root / name, (time.time() - 73 * 3600,) * 2)
    assert TestClient(app).get("/files/anything").status_code == 404
    assert not (bucket.root / name).exists()


def test_health_answers_when_torch_cannot_be_imported(service, monkeypatch):
    monkeypatch.setitem(sys.modules, "torch", None)
    with TestClient(main.app) as client:
        result(client, submit(client))  # waits for the load to fail
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["load_error"] and health.json()["gpu_name"] is None


def test_task_ids_cannot_name_other_objects(service):
    for bad in ("../secret", "not-a-uuid", ""):
        with pytest.raises(task_store.TaskNotFound):
            task_store.task_blob_name(bad)
    with TestClient(main.app) as client:
        for bad in ("not-a-uuid", "..%2F..%2Fsecret", str(uuid.uuid4())):
            assert client.get(f"/tasks/{bad}", headers=AUTH).status_code == 404


def test_abandoned_jobs_fail_but_the_record_is_left_alone(service):
    with TestClient(main.app) as client:
        for age, status in ((60, "running"), (task_store.PENDING_TTL_S + 60, "failed")):
            task = {"task_id": str(uuid.uuid4()), "status": "running", "updated_at": time.time() - age}
            task_store.persist_task(main._bucket, task)
            seen = client.get(f"/tasks/{task['task_id']}", headers=AUTH).json()
            assert seen["status"] == status
            stored = main._bucket.blob(task_store.task_blob_name(task["task_id"])).download_as_bytes()
            assert json.loads(stored) == task


def test_a_job_waiting_here_is_never_called_abandoned(service):
    with TestClient(main.app) as client:
        task = {"task_id": str(uuid.uuid4()), "status": "queued", "updated_at": 0}
        task_store.persist_task(main._bucket, task)
        main._live[task["task_id"]] = task
        assert client.get(f"/tasks/{task['task_id']}", headers=AUTH).json()["status"] == "queued"


def test_a_storage_outage(service, monkeypatch):
    class Broken:
        def blob(self, name):
            raise ConnectionError("down")

    with TestClient(main.app) as client:
        monkeypatch.setattr(main, "_bucket", Broken())
        assert client.get(f"/tasks/{uuid.uuid4()}", headers=AUTH).status_code == 503
        response = submit(client)
        assert result(client, response)["status"] == "failed"  # answered from memory
        monkeypatch.setattr(main, "MAX_UNSAVED", 2)
        for _ in range(4):
            submit(client)
        assert len(main._live) == 2
