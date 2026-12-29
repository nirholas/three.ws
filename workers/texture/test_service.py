"""The HTTP service, with stand-ins for the image models."""

import base64
import io
import threading
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import inpaint_space
import main
from fixtures import textured_quad
from glb_region import read_glb
from test_glb_region import base_image
from test_region_edit import left_half_mask
from test_tileable import _periodic_image

AUTH = {"Authorization": "Bearer test-key"}
MASK = base64.b64encode(left_half_mask()).decode()
MODEL = "https://models.example/quad.glb"
REGION = {"mesh": MODEL, "prompt": "red paint", "mask_b64": MASK, "texture_size": 512, "feather": 4}


class FakeEngine:
    def __init__(self):
        self.gate = threading.Event()
        self.gate.set()
        self.running = self.most_running = 0
        self.seeds = []
        self.inpaints = []
        self.error = None

    def _paint(self, size):
        self.running += 1
        self.most_running = max(self.most_running, self.running)
        try:
            self.gate.wait(20)
            if self.error:
                raise self.error
            return Image.new("RGB", (size, size), (255, 0, 0))
        finally:
            self.running -= 1

    def paint_view(self, depth, prompt, negative_prompt, size, seed):
        return self._paint(size)

    def inpaint(self, image, mask, prompt, negative_prompt, strength, seed):
        self.seeds.append(seed)
        self.inpaints.append((image, prompt, negative_prompt, strength))
        return self._paint(image.width)

    def paint_tile(self, prompt, negative_prompt, axes, seed, steps, guidance):
        self.seeds.append(seed)
        return _periodic_image(256)


@pytest.fixture
def engine(monkeypatch, tmp_path):
    engine = FakeEngine()
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    monkeypatch.setattr(main, "_load_engine", lambda: engine)
    monkeypatch.setattr(main, "_tasks", {})
    monkeypatch.setattr(main, "fetch", lambda url, what, max_bytes: textured_quad())
    yield engine
    engine.gate.set()


@pytest.fixture
def client(engine):
    with TestClient(main.app) as client:
        yield client


@pytest.fixture
def space(engine, monkeypatch):
    """BACKEND=space. The fixture's value collects the calls."""
    calls = []

    def inpaint(image, mask, *args, **kwargs):
        calls.append(kwargs)
        return Image.new("RGB", image.size, (0, 255, 0))

    monkeypatch.setattr(main, "BACKEND", "space")
    monkeypatch.setattr(main, "_load_engine", lambda: None)
    monkeypatch.setattr(inpaint_space, "inpaint", inpaint)
    return calls


def submit(client, route="/retexture_region", body=REGION, **extra):
    res = client.post(route, headers=AUTH, json={**body, **extra})
    assert res.status_code == 202, res.text
    return res.json()["task_id"]


def poll(client, task_id):
    res = client.get(f"/tasks/{task_id}", headers=AUTH)
    assert res.status_code == 200, res.text
    return res.json()


def wait_for(condition, timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if value := condition():
            return value
        time.sleep(0.01)
    raise AssertionError("timed out")


def finish(client, task_id):
    return wait_for(lambda: (t := poll(client, task_id))["status"] in ("done", "failed") and t)


def download(client, url):
    assert url.startswith("http://localhost:8080/files/")
    res = client.get(url.removeprefix("http://localhost:8080"))
    assert res.status_code == 200
    return res


# ── jobs from start to end ───────────────────────────────────────────────────


def test_region(client, engine):
    task = finish(client, submit(client, seed=5))
    assert task["status"] == "done", task
    assert (task["material"], task["texture_size"], engine.seeds) == (0, 512, [5])
    res = download(client, task["result_url"])
    assert res.headers["content-type"] == "model/gltf-binary" and len(res.content) == task["bytes"]
    atlas = base_image(*read_glb(res.content), 0)
    assert atlas.getpixel((10, 10)) == (255, 0, 0) and atlas.getpixel((500, 10)) == (0, 0, 255)


def test_the_callers_choices_reach_the_image_model(client, engine):
    finish(client, submit(client, strength=0.4, color="#00ff00", negative_prompt="rust"))
    (image, prompt, negative_prompt, strength), = engine.inpaints
    assert (prompt, negative_prompt, strength) == ("red paint, predominantly #00ff00 colour", "rust", 0.4)
    assert image.getpixel((100, 500)) == (0, 255, 0)  # the colour primes the masked half


def test_whole_model(client):
    pytest.importorskip("pyrender")
    task = finish(client, submit(client, "/texture", {"mesh": MODEL, "prompt": "red", "num_views": 4,
                                                      "texture_size": 512, "material_class": "Wood"}))
    assert task["status"] == "done", task
    gltf, _ = read_glb(download(client, task["result_url"]).content)
    assert gltf["materials"][0]["pbrMetallicRoughness"]["roughnessFactor"] == 0.72


def test_tile(client, engine):
    task = finish(client, submit(client, "/tile", {"prompt": "mossy stone", "size": 512, "seed": 9}))
    assert task["status"] == "done", task
    assert (task["seed"], task["size"], task["axes"], task["seam"]["seamless"]) == (9, 512, "both", True)
    for key in ("result_url", "normal_url", "preview_url"):
        res = download(client, task[key])
        assert res.headers["content-type"] == "image/png"
        assert Image.open(io.BytesIO(res.content)).size == (512, 512)


def test_a_result_can_be_edited_again(client, monkeypatch):
    first = finish(client, submit(client))["result_url"]
    monkeypatch.setattr(main, "fetch", lambda *a: pytest.fail("fetched its own file over the network"))
    assert finish(client, submit(client, mesh=first))["status"] == "done"
    for name in ("textures/none.glb", "../../etc/passwd", f"textures/tasks/{uuid.uuid4()}.json"):
        task = finish(client, submit(client, mesh=f"http://localhost:8080/files/{name}"))
        assert "no such file" in task["error"]


def test_a_finished_task_survives_a_restart(client):
    done = finish(client, submit(client))
    main._tasks.clear()
    assert wait_for(lambda: (t := poll(client, done["task_id"])) == done and t)
    assert client.get(f"/files/textures/tasks/{done['task_id']}.json").status_code == 404


# ── the Space ────────────────────────────────────────────────────────────────


def test_space_backend(space, client, monkeypatch):
    monkeypatch.setenv("HF_TOKEN", "hf_x")
    assert finish(client, submit(client))["status"] == "done"
    assert space == [{"space": inpaint_space.DEFAULT_SPACE, "token": "hf_x", "steps": 30}]
    for route in ("/texture", "/tile"):
        assert client.post(route, headers=AUTH, json={}).status_code == 501
    res = client.post("/retexture_region", headers=AUTH, json={**REGION, "seed": 1})
    assert res.status_code == 400 and "seed" in res.json()["detail"]


def test_a_used_up_quota_is_told(space, client, monkeypatch):
    def spent(*args, **kwargs):
        raise inpaint_space.SpaceError("secret detail", quota=True, reset_seconds=720)

    monkeypatch.setattr(inpaint_space, "inpaint", spent)
    task = finish(client, submit(client))
    assert task["error_kind"] == "quota" and "12 minutes" in task["error"] and "secret" not in task["error"]


# ── limits ───────────────────────────────────────────────────────────────────


def test_a_job_over_its_time_fails_but_keeps_its_place(client, engine, monkeypatch):
    monkeypatch.setattr(main, "JOB_TIMEOUT_S", 0.3)
    engine.gate.clear()
    first = submit(client)
    task = finish(client, first)
    assert task["status"] == "failed" and "longer than" in task["error"]
    second = submit(client)
    time.sleep(0.2)
    assert poll(client, second)["status"] == "queued" and engine.most_running == 1
    monkeypatch.setattr(main, "JOB_TIMEOUT_S", 60)
    engine.gate.set()
    assert finish(client, second)["status"] == "done"
    assert poll(client, first) == task and engine.most_running == 1


def test_a_full_queue_is_a_429(client, engine, monkeypatch):
    monkeypatch.setattr(main, "MAX_WAITING", 2)
    engine.gate.clear()
    submit(client), submit(client)
    assert client.post("/retexture_region", headers=AUTH, json=REGION).status_code == 429


def test_old_finished_tasks_leave_memory(client):
    task_id = submit(client)
    finish(client, task_id)
    main._tasks[task_id]["finished_at"] -= 100_000
    submit(client)
    assert task_id not in main._tasks
    assert poll(client, task_id)["status"] == "done"  # from storage


def test_jobs_waiting_at_shutdown_are_reported(engine, tmp_path):
    engine.gate.clear()
    with TestClient(main.app) as client:
        running, waiting = submit(client), submit(client)
        wait_for(lambda: engine.running)
        threading.Timer(0.3, engine.gate.set).start()
    assert main._tasks[running]["status"] == "done"
    assert "send it again" in main._tasks[waiting]["error"]
    assert "send it again" in (tmp_path / "textures" / "tasks" / f"{waiting}.json").read_text()


def test_an_oversized_request_is_cut_off(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BYTES", 1000)
    res = client.post("/retexture_region", headers=AUTH, content=iter([b"x" * 600, b"x" * 600]))
    assert res.status_code == 413


# ── refusals ─────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer "}])
def test_a_missing_or_wrong_key_is_a_401(client, headers):
    for route in ("/texture", "/retexture_region", "/tile"):
        assert client.post(route, headers=headers, json={}).status_code == 401
    assert client.get(f"/tasks/{uuid.uuid4()}", headers=headers).status_code == 401


@pytest.mark.parametrize("route,body", [
    ("/texture", {"mesh": MODEL, "prompt": "red", "num_views": 6}),
    ("/texture", {"mesh": MODEL, "prompt": "red", "texture_size": 4096}),
    ("/texture", {"mesh": MODEL, "prompt": "red", "material_class": "cheese"}),
    ("/texture", {"mesh": MODEL, "prompt": "red", "views": 4}),
    ("/retexture_region", {**REGION, "strength": 2}),
    ("/retexture_region", {**REGION, "negative_prompt": "x" * 501}),
    ("/tile", {"prompt": "stone", "axes": "z"}),
    ("/tile", {"prompt": "stone", "steps": 500}),
])
def test_invalid_values_are_a_422(client, route, body):
    assert client.post(route, headers=AUTH, json=body).status_code == 422


@pytest.mark.parametrize("change", [{"mask_b64": None}, {"prompt": ""}, {"color": "#12"}])
def test_incomplete_region_requests_are_a_400(client, change):
    assert client.post("/retexture_region", headers=AUTH, json={**REGION, **change}).status_code == 400


def test_validation_errors_do_not_repeat_the_mask(client):
    res = client.post("/retexture_region", headers=AUTH, json={**REGION, "mask_b64": ["A" * 5000]})
    assert res.status_code == 422 and len(res.content) < 1000


def test_the_callers_mistakes_are_explained_and_others_are_not(client, engine):
    task = finish(client, submit(client, mask_b64="AAAA"))
    assert task["error_kind"] == "input" and "not a readable" in task["error"]
    engine.error = RuntimeError("secret detail")
    task = finish(client, submit(client))
    assert task["error_kind"] == "internal" and "secret" not in task["error"]


def test_unknown_tasks(client, monkeypatch):
    for task_id in (uuid.uuid4(), "not-a-uuid"):
        assert client.get(f"/tasks/{task_id}", headers=AUTH).status_code == 404

    class Broken:
        def blob(self, name):
            raise ConnectionError("storage is down")

    monkeypatch.setattr(main, "_bucket", Broken())
    assert client.get(f"/tasks/{uuid.uuid4()}", headers=AUTH).status_code == 503


def test_health_needs_no_key(client):
    body = client.get("/health").json()
    assert body == {"ok": True, "backend": "gpu", "features": ["texture", "retexture_region", "tile"], "waiting": 0}
