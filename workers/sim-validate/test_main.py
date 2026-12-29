"""The HTTP service: auth, uploads, URL rules, stored records and re-runs.

The physics run is replaced by a stub here; test_simulate.py runs the real one.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import pytest

FILES = tempfile.mkdtemp(prefix="sim-files-")
os.environ.pop("GCS_BUCKET", None)
os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = FILES

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
from fixtures import make_box_asset  # noqa: E402

AUTH = {"authorization": "Bearer test-key"}


@pytest.fixture()
def client():
    with TestClient(main.app) as c:
        yield c


@pytest.fixture()
def box(tmp_path):
    return Path(make_box_asset(str(tmp_path / "box.usda"))).read_bytes()


@pytest.fixture()
def runs(monkeypatch):
    """Replaces the physics run and records its calls. runs.status sets the outcome."""
    class Runs(list):
        status = "passed"

    calls = Runs()

    def fake(path, seed=0):
        assert Path(path).is_file()
        calls.append((path, seed))
        return {"status": calls.status, "seconds": 0.1}

    monkeypatch.setattr(main.simulate, "simulate_isolated", fake)
    return calls


def test_health_needs_no_key(client):
    body = client.get("/health").json()
    assert body["ok"] and body["storage"] == "local"
    assert set(body["engines"]) == {"newton", "warp", "openusd"}


def test_everything_else_needs_the_key(client, box):
    assert client.post("/check/file", content=box).status_code == 401
    assert client.post("/check", json={"usd_url": "https://example.com/a.usd"}).status_code == 401
    assert client.get("/checks/" + "a" * 40, headers={"authorization": "Bearer nope"}).status_code == 401


def test_an_upload_is_checked_once_and_its_record_is_kept(client, box, runs):
    r = client.post("/check/file?seed=1", content=box, headers=AUTH)
    assert r.status_code == 202 and r.json()["status"] == "queued"
    key = r.json()["check_id"]
    record = client.get(f"/checks/{key}", headers=AUTH).json()
    assert record["status"] == "done" and record["simulation"]["status"] == "passed" and record["seed"] == 1
    assert client.post("/check/file?seed=1", content=box, headers=AUTH).status_code == 200
    assert len(runs) == 1 and runs[0][1] == 1
    assert not Path(runs[0][0]).exists(), "the uploaded file must be deleted after the check"
    assert [p.name for p in (Path(FILES) / "sim").iterdir() if key in p.name] == [f"{key}.json"]
    assert main.check_key(box, 1) != main.check_key(box, 2) != main.check_key(box + b" ", 2)


def test_a_check_that_could_not_run_is_run_again(client, box, runs):
    runs.status = "unavailable"
    for _ in range(2):
        assert client.post("/check/file?seed=2", content=box, headers=AUTH).status_code == 202
    assert len(runs) == 2


def test_a_running_check_is_not_started_twice_unless_it_is_stale(client, box, runs):
    key = main.check_key(box, 3)
    main._write_record(key, {"check_id": key, "status": "running"})
    assert client.post("/check/file?seed=3", content=box, headers=AUTH).status_code == 202
    assert runs == []
    path = Path(FILES) / "sim" / f"{key}.json"
    path.write_text(json.dumps({"check_id": key, "status": "running", "updated_at": 0}))
    client.post("/check/file?seed=3", content=box, headers=AUTH)
    assert len(runs) == 1


def test_a_file_that_cannot_be_judged_says_why(client, box):
    centimeters = box.replace(b"metersPerUnit = 1", b"metersPerUnit = 0.01")
    key = client.post("/check/file", content=centimeters, headers=AUTH).json()["check_id"]
    record = client.get(f"/checks/{key}", headers=AUTH).json()
    assert record["status"] == "error" and "export it in meters" in record["error"]


def _error_of(client, data):
    key = client.post("/check/file", content=data, headers=AUTH).json()["check_id"]
    record = client.get(f"/checks/{key}", headers=AUTH).json()
    assert record["status"] == "error", record
    return record["error"]


def test_a_file_that_uses_another_file_is_refused(client, tmp_path):
    other = make_box_asset(str(tmp_path / "other.usda"))
    error = _error_of(client, b'#usda 1.0\n(\n    subLayers = [@%s@]\n)\n' % other.encode())
    assert "another file" in error and str(tmp_path) not in error


def test_a_file_that_crashes_the_parser_does_not_stop_the_service(client):
    assert "nested too deeply" in _error_of(client, b"#usda 1.0\n" + b'def "a"\n{\n' * 100_000 + b"}\n" * 100_000)
    assert client.get("/health").status_code == 200


def test_a_check_that_takes_too_long_is_stopped(client, box, monkeypatch):
    monkeypatch.setattr(main.simulate, "TIMEOUT_SECONDS", 0.05)
    assert "took longer" in _error_of(client, box + b"\n")


def test_bad_uploads_are_refused(client, monkeypatch):
    assert client.post("/check/file", content=b"solid cube", headers=AUTH).status_code == 400
    assert client.post("/check/file", content=b"", headers=AUTH).status_code == 400
    assert client.post("/check/file?seed=-1", content=b"#usda 1.0", headers=AUTH).status_code == 422
    monkeypatch.setattr(main, "MAX_USD_BYTES", 10)
    assert client.post("/check/file", content=b"#usda 1.0 too long", headers=AUTH).status_code == 413


def test_urls_must_be_https_and_public(client):
    for url in ("http://example.com/a.usd", "file:///etc/passwd", "https://127.0.0.1/a.usd", "https://["):
        assert client.post("/check", json={"usd_url": url}, headers=AUTH).status_code == 400, url


def test_a_url_and_an_upload_of_the_same_file_share_a_record(client, box, runs, monkeypatch):
    monkeypatch.setattr(main, "fetch_remote_bytes", lambda url, **kw: box)
    r = client.post("/check", json={"usd_url": "https://example.com/a.usda", "seed": 4}, headers=AUTH)
    assert r.json()["check_id"] == main.check_key(box, 4)
    assert client.post("/check/file?seed=4", content=box, headers=AUTH).status_code == 200


def test_unknown_checks_are_404(client):
    for check_id in ("a" * 40, "A" * 40, "..", "x"):
        assert client.get(f"/checks/{check_id}", headers=AUTH).status_code == 404


def test_records_go_to_the_bucket_when_one_is_set(client, monkeypatch):
    class Blob:
        store = {}

        def __init__(self, name):
            self.name = name

        def upload_from_string(self, text, content_type):
            self.store[self.name] = text

        def download_as_bytes(self):
            return self.store[self.name].encode()

    class Bucket:
        blob = staticmethod(Blob)

    monkeypatch.setattr(main, "_bucket", Bucket())
    key = "b" * 40
    main._write_record(key, {"check_id": key, "status": "queued"})
    assert list(Blob.store) == [f"sim/{key}.json"]
    assert client.get(f"/checks/{key}", headers=AUTH).json()["status"] == "queued"
    assert main._read_record("c" * 40) is None
