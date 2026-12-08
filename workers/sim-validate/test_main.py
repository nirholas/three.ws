"""The HTTP contract of main.py: request validation, auth, the cache key, health,
and the status record's compact copy of a real section.

The section comes from simulate.simulate on the synthetic box with no engine
selected, so it is the real shape the service stores, without needing a GPU.
GCS is not touched: these routes refuse the request before any storage call.
"""

from __future__ import annotations

import os

os.environ.setdefault("API_KEY", "build-gate")
os.environ.setdefault("GCS_BUCKET", "build-gate")

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
import simulate  # noqa: E402
from fixtures import make_box_asset  # noqa: E402

AUTH = {"authorization": "Bearer build-gate"}
USD = "https://storage.googleapis.com/three-ws-avatar-reconstructions/usd/abc/asset.usd"
client = TestClient(main.app)


def test_health_reports_the_checker_and_engine_versions():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["checker"] == main.checks.CHECKER_VERSION
    assert set(body["engines"]) == {"ovphysx", "ovrtx", "newton", "warp", "openusd"}
    assert isinstance(body["gpu"], bool)


def test_check_needs_the_bearer_key():
    assert client.post("/check", json={"usd_url": USD}).status_code == 401
    assert client.post("/check", json={"usd_url": USD}, headers={"authorization": "Bearer nope"}).status_code == 401
    assert client.get("/checks/" + "a" * 40).status_code == 401


def test_check_refuses_anything_but_an_https_usd_file():
    for url in ("http://example.com/asset.usd", "https://example.com/model.glb", "file:///etc/passwd"):
        assert client.post("/check", json={"usd_url": url}, headers=AUTH).status_code == 422, url
    assert client.post("/check", json={"usd_url": USD, "export_task_id": "../x"}, headers=AUTH).status_code == 422
    assert client.post("/check", json={"usd_url": USD, "seed": -1}, headers=AUTH).status_code == 422


def test_check_refuses_a_private_address_before_any_download():
    r = client.post("/check", json={"usd_url": "https://127.0.0.1/asset.usd"}, headers=AUTH)
    assert r.status_code == 400


def test_check_ids_are_content_addressed():
    a = main.check_key(main.CheckRequest(usd_url=USD))
    assert a == main.check_key(main.CheckRequest(usd_url=USD, export_task_id="abc"))
    assert a != main.check_key(main.CheckRequest(usd_url=USD, seed=1))
    assert len(a) == 40 and a.isalnum()
    assert client.get("/checks/not-an-id!", headers=AUTH).status_code in (400, 404)


def test_the_status_record_keeps_verdicts_and_drops_traces(tmp_path):
    asset = make_box_asset(str(tmp_path / "box.usda"))
    section, frames = simulate.simulate(asset, str(tmp_path / "run"), engines=(), sensors=False)
    compact = main._compact(main.public_section(section))
    assert compact["status"] == "unavailable" and compact["label"] == "box"
    assert compact["physics"]["status"] == "unavailable"
    assert "thresholds" not in compact["physics"] and "orientations" not in compact["physics"]
    assert "seconds" not in compact
    assert frames == []


def test_published_files_carry_no_nvidia_timing():
    section = {
        "seconds": 41.2,
        "physics": {"engines": {
            "ovphysx": {"name": "ovphysx", "wall_s_internal": 3.5, "simulated_s": 6.0},
            "newton": {"name": "newton", "wall_s": 19.0},
        }},
        "sensors": {"views": [{"name": "cam0", "seconds": 1.0}]},
    }
    out = main.public_section(section)
    assert "seconds" not in out and "seconds" not in out["sensors"]["views"][0]
    assert "wall_s_internal" not in out["physics"]["engines"]["ovphysx"]
    assert out["physics"]["engines"]["ovphysx"]["simulated_s"] == 6.0
    assert out["physics"]["engines"]["newton"]["wall_s"] == 19.0


def test_an_errored_check_is_not_rerun_on_every_poll(monkeypatch):
    """The API asks on every export poll; a check that just errored must not restart the GPU run each time."""
    errored = {"check_id": "c" * 40, "status": "error", "stage": "physics", "error": "not a USD layer",
               "updated_at": int(main.time.time())}
    writes = []
    monkeypatch.setattr(main, "_read_status", lambda key: dict(errored))
    monkeypatch.setattr(main, "_write_status", lambda key, record: writes.append(record))
    runs = []

    async def fake_guarded(key, req, record):
        runs.append(key)

    monkeypatch.setattr(main, "_guarded", fake_guarded)
    r = client.post("/check", json={"usd_url": USD}, headers=AUTH)
    assert r.status_code == 200 and r.json()["status"] == "error"
    assert writes == [] and runs == []

    errored["updated_at"] -= main.ERROR_RETRY_SECONDS + 1
    r = client.post("/check", json={"usd_url": USD}, headers=AUTH)
    assert r.status_code == 202 and r.json()["status"] == "queued"
    assert writes and writes[0]["status"] == "queued" and len(runs) == 1
