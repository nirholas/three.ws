"""The HTTP contract and the spend limits, with Modal replaced by a fake."""

import asyncio
import uuid
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient

import settings
from front import claim_daily_slot, create_front, sign_result

KEY = "k" * 40
AUTH = {"authorization": f"Bearer {KEY}"}
JOB = {"images": ["https://example.com/a.png"], "quality": {"ss_steps": 25}, "seed": 7}
NOON = 1_798_459_200.0  # 2026-12-28 12:00 UTC


class FakeBackend:
    def __init__(self):
        self.data, self.spawned, self.files = {}, [], {}
        self.state, self.waiting, self.containers = "running", 0, 0
        self.broken = set()

    def _check(self, name):
        if name in self.broken:
            raise RuntimeError(f"{name} is down")

    async def get(self, key):
        self._check("get")
        value = self.data.get(key)
        return dict(value) if value else None

    async def put(self, key, value):
        self._check("put")
        self.data[key] = dict(value)

    async def put_new(self, key, value):
        self._check("put_new")
        await asyncio.sleep(0)
        if key in self.data:
            return False
        self.data[key] = dict(value)
        return True

    async def spawn(self, task_id, job):
        self._check("spawn")
        self.spawned.append((task_id, job))
        return f"fc-{task_id}"

    async def call_state(self, call_id):
        return self.state

    async def load(self):
        self._check("load")
        return self.waiting, self.containers

    async def open_result(self, task_id):
        if task_id not in self.files:
            return None

        async def stream():
            yield self.files[task_id]

        return stream()


@pytest.fixture
def backend():
    return FakeBackend()


@pytest.fixture
def now():
    return {"t": NOON}


@pytest.fixture
def client(backend, now):
    app = create_front(backend, KEY, clock=lambda: now["t"], max_jobs_per_day=3)
    return TestClient(app, base_url="https://lane.modal.run")


def submit(client, **extra):
    return client.post("/infer", json={**JOB, **extra}, headers=AUTH)


def test_submit_hands_the_job_over_unchanged(client, backend):
    res = submit(client, job_id="abc")
    assert res.status_code == 202 and res.json()["status"] == "queued"
    task_id, job = backend.spawned[0]
    assert task_id == res.json()["task_id"]
    assert job["images"] == JOB["images"] and job["quality"] == JOB["quality"] and job["seed"] == 7


@pytest.mark.parametrize("header", [{}, {"authorization": "Bearer wrong"}, {"authorization": KEY}])
def test_wrong_key_is_refused_everywhere(client, backend, header):
    assert client.post("/infer", json=JOB, headers=header).status_code == 401
    assert client.get(f"/tasks/{uuid.uuid4()}", headers=header).status_code == 401
    assert backend.spawned == [] and backend.data == {}


def test_short_key_cannot_start_the_service(backend):
    with pytest.raises(RuntimeError):
        create_front(backend, "short")


@pytest.mark.parametrize("images", [[], ["https://e.com/a.png"] * 7])
def test_image_count_matches_the_worker(client, backend, images):
    assert submit(client, images=images).status_code == 422
    assert backend.spawned == []


def test_oversized_and_unsized_bodies_are_refused(client, backend, monkeypatch):
    monkeypatch.setattr(settings, "MAX_REQUEST_BYTES", 20)
    assert submit(client).status_code == 413
    assert client.post("/infer", content=iter([b"{}"]), headers=AUTH).status_code == 411
    assert backend.spawned == []


def test_daily_limit_stops_jobs_and_reports_down_until_midnight_utc(client, backend, now):
    assert [submit(client).status_code for _ in range(4)] == [202, 202, 202, 503]
    assert len(backend.spawned) == 3
    assert client.get("/health").status_code == 503
    now["t"] += 12 * 3600
    assert client.get("/health").status_code == 200
    assert submit(client).status_code == 202


def test_parallel_requests_cannot_pass_the_daily_limit(backend):
    async def race():
        return await asyncio.gather(*(claim_daily_slot(backend, NOON, 5) for _ in range(40)))

    slots = [s for s in asyncio.run(race()) if s]
    assert len(slots) == 5 and len(set(slots)) == 5


@pytest.mark.parametrize("part", ["get", "put_new", "put", "spawn"])
def test_no_job_runs_when_the_limit_cannot_be_checked(client, backend, part):
    backend.broken.add(part)
    assert submit(client).status_code == 503
    assert backend.spawned == []


def test_unknown_queue_depth_does_not_stop_jobs(client, backend):
    backend.broken.add("load")
    assert submit(client).status_code == 202
    assert client.get("/health").status_code == 200


def test_long_line_sends_people_to_another_engine_without_using_a_slot(client, backend):
    backend.waiting = settings.MAX_WAITING_JOBS
    assert submit(client).status_code == 503
    assert not any(k.startswith("slot:") for k in backend.data)


def test_recent_load_failure_pauses_the_lane_then_clears(client, backend, now):
    backend.data["load_failure"] = {"at": NOON, "error": "OSError during model load"}
    assert submit(client).status_code == 503
    health = client.get("/health")
    assert health.status_code == 503 and health.json()["load_error"]
    now["t"] += settings.LOAD_FAILURE_PAUSE_S
    assert submit(client).status_code == 202


def test_poll_reports_progress_then_a_working_link(client, backend, now):
    task_id = submit(client).json()["task_id"]
    url = f"/tasks/{task_id}"
    assert client.get(url, headers=AUTH).json()["status"] == "queued"
    backend.data[f"task:{task_id}"] = {"task_id": task_id, "status": "running"}
    assert client.get(url, headers=AUTH).json()["status"] == "running"
    backend.data[f"task:{task_id}"] = {"task_id": task_id, "status": "done", "elapsed_ms": 9}
    backend.files[task_id] = b"glTF-bytes"
    done = client.get(url, headers=AUTH).json()
    # gcp.js reads result_gcs_url, then result_url; it must be absolute https.
    assert done["status"] == "done" and done["result_url"].startswith("https://lane.modal.run/")
    link = urlsplit(done["result_url"])
    got = client.get(f"{link.path}?{link.query}")
    assert got.content == b"glTF-bytes" and got.headers["content-type"] == "model/gltf-binary"
    now["t"] += settings.RESULT_LINK_TTL_S + 1
    assert client.get(f"{link.path}?{link.query}").status_code == 403


def test_result_links_cannot_be_forged_or_moved_to_another_model(client, backend):
    mine, other = str(uuid.uuid4()), str(uuid.uuid4())
    backend.files.update({mine: b"a", other: b"b"})
    expires = int(NOON) + 60
    good = sign_result(KEY, mine, expires)
    assert client.get(f"/results/{mine}.glb?expires={expires}&sig={good}").status_code == 200
    assert client.get(f"/results/{other}.glb?expires={expires}&sig={good}").status_code == 403
    assert client.get(f"/results/{mine}.glb?expires={expires + 1}&sig={good}").status_code == 403
    assert client.get(f"/results/{mine}.glb").status_code == 403


def test_dead_container_fails_the_job_instead_of_polling_forever(client, backend):
    task_id = submit(client).json()["task_id"]
    backend.state = "lost"
    first = client.get(f"/tasks/{task_id}", headers=AUTH).json()
    assert first["status"] == "failed" and "stopped" in first["error"]
    assert backend.data[f"task:{task_id}"]["status"] == "failed"


def test_connection_trouble_never_fails_a_running_job(client, backend):
    task_id = submit(client).json()["task_id"]
    backend.state = "unknown"
    assert client.get(f"/tasks/{task_id}", headers=AUTH).json()["status"] == "queued"
    backend.broken.add("get")
    assert client.get(f"/tasks/{task_id}", headers=AUTH).status_code == 502


@pytest.mark.parametrize("bad", ["nope", "..%2f..%2fetc", str(uuid.uuid4()).upper(), str(uuid.uuid4())])
def test_unknown_ids_are_404(client, bad):
    assert client.get(f"/tasks/{bad}", headers=AUTH).status_code == 404


def test_idle_lane_is_healthy_and_does_not_claim_to_be_loading(client, backend):
    body = client.get("/health").json()
    assert body["ok"] is True and body["idle"] is True and "ready" not in body
    backend.containers = 1
    assert client.get("/health").json()["idle"] is False
