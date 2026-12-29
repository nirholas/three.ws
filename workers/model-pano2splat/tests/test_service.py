import asyncio
import gzip
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

import health
import main
import source_fetch
import stages
from fake_stages import write_fake_stages
from results import GcsStore, LocalStore
from source_fetch import ByteBudget, SourceError, download_source

MP4 = b"\x00\x00\x00\x18ftypisom" + b"0" * 2000
JPEG = b"\xff\xd8\xff\xe0" + b"1" * 2000
AUTH = {"Authorization": "Bearer test-key"}


class Files(BaseHTTPRequestHandler):
    routes: dict = {}

    def do_GET(self):  # noqa: N802
        path = self.path.split("?")[0]
        if path == "/busy.mp4":
            self.send_response(429, "Too many requests")
            self.end_headers()
            return
        body = self.routes.get(path)
        if body is None:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture()
def http_files(monkeypatch):
    Files.routes = {"/v.mp4": MP4, "/a.jpg": JPEG, "/b.jpg": JPEG, "/raw.insv": MP4, "/page.html": b"<html>" + b"x" * 100}
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Files)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setattr(source_fetch, "assert_safe_url", lambda url, **kw: url)
    monkeypatch.setattr(source_fetch, "_is_blocked_ip", lambda ip: False)
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: url)
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture()
def fake_stages(tmp_path, monkeypatch):
    root = write_fake_stages(tmp_path / "stages")
    monkeypatch.setattr(stages, "STAGES_DIR", root)
    monkeypatch.setenv("FAKE_LOG", str(tmp_path / "calls.jsonl"))
    return root


def calls(tmp_path):
    p = tmp_path / "calls.jsonl"
    return [json.loads(line) for line in p.read_text().splitlines()] if p.exists() else []


def wait_for(mgr, task_id, statuses=("succeeded", "failed", "cancelled"), timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        body = mgr.get(task_id)
        if body and body["status"] in statuses:
            return body
        time.sleep(0.05)
    raise AssertionError(f"task stuck: {mgr.get(task_id)}")


@pytest.fixture()
def mgr(tmp_path):
    m = main.TaskManager(LocalStore(tmp_path / "store"), work_dir=str(tmp_path))
    m.start()
    yield m
    m.stop()


def req(**kw):
    base = dict(task="splat", source_kind="equirect_video", source_url="http://x/v.mp4")
    base.update(kw)
    return main.InferRequest(**base)


# -- auth and request validation ----------------------------------------------


def test_auth_required(monkeypatch, tmp_path):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    with TestClient(main.app) as client:
        body = {"task": "splat", "source_kind": "equirect_video", "source_url": "https://example.com/v.mp4"}
        assert client.post("/infer", json=body).status_code == 401
        assert client.post("/infer", json=body, headers={"Authorization": "Bearer nope"}).status_code == 401
        assert client.get("/tasks/" + "a" * 32).status_code == 401
        assert client.delete("/tasks/" + "a" * 32).status_code == 401
        err = client.post("/infer", json=body).json()
        assert err["error"] == "unauthorized" and err["message"]


@pytest.mark.parametrize(
    "url",
    ["http://example.com/v.mp4", "https://127.0.0.1/v.mp4", "https://169.254.169.254/latest", "https://10.0.0.5/v.mp4", "file:///etc/passwd"],
)
def test_ssrf_rejected_at_request_time(monkeypatch, tmp_path, url):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    with TestClient(main.app) as client:
        r = client.post("/infer", headers=AUTH, json={"task": "splat", "source_kind": "equirect_video", "source_url": url})
        assert r.status_code == 400
        assert r.json()["error"] == "unsafe_source_url"


@pytest.mark.parametrize(
    "body,code",
    [
        ({"task": "splat", "source_kind": "insp", "source_url": "https://e.com/a.insp"}, "unsupported_input"),
        ({"task": "stitch", "source_kind": "equirect_video", "source_url": "https://e.com/a.mp4"}, "unsupported_input"),
        ({"task": "splat", "source_kind": "equirect_video"}, "invalid_request"),
        ({"task": "splat", "source_kind": "bogus", "source_url": "https://e.com/a.mp4"}, "invalid_request"),
        ({"task": "splat", "source_kind": "equirect_video", "source_url": "https://e.com/a.mp4", "trim": {"start_s": 9, "end_s": 3}}, "invalid_request"),
    ],
)
def test_invalid_requests(monkeypatch, tmp_path, body, code):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: url)
    with TestClient(main.app) as client:
        r = client.post("/infer", headers=AUTH, json=body)
        assert r.status_code == 400
        assert r.json()["error"] == code


def test_unknown_task_is_404_and_ids_are_validated(monkeypatch, tmp_path):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    with TestClient(main.app) as client:
        assert client.get("/tasks/" + "a" * 32, headers=AUTH).status_code == 404
        assert client.get("/tasks/..%2F..%2Fetc", headers=AUTH).status_code == 404


# -- download: size cap and sniffing -------------------------------------------


def test_size_cap_enforced_while_streaming(http_files, tmp_path):
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget(500))
    assert exc.value.code == "source_too_large"
    assert not list(tmp_path.glob("f*"))


def test_size_cap_is_shared_across_files(http_files, tmp_path):
    budget = ByteBudget(len(JPEG) + 10)
    download_source(http_files + "/a.jpg", tmp_path / "1", "equirect_images", budget)
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/b.jpg", tmp_path / "2", "equirect_images", budget)
    assert exc.value.code == "source_too_large"


@pytest.mark.parametrize(
    "path,kind,ext",
    [("/v.mp4", "equirect_video", ".mp4"), ("/raw.insv", "insv", ".insv"), ("/a.jpg", "equirect_images", ".jpg"), ("/a.jpg", "insp", ".insp")],
)
def test_sniff_accepts_matching_content(http_files, tmp_path, path, kind, ext):
    out = download_source(http_files + path, tmp_path / "f", kind, ByteBudget())
    assert out.suffix == ext and out.exists()


@pytest.mark.parametrize("path,kind", [("/page.html", "equirect_video"), ("/a.jpg", "insv"), ("/v.mp4", "equirect_images")])
def test_sniff_rejects_wrong_content(http_files, tmp_path, path, kind):
    with pytest.raises(SourceError) as exc:
        download_source(http_files + path, tmp_path / "f", kind, ByteBudget())
    assert exc.value.code == "unsupported_input"
    assert not list(tmp_path.glob("f*"))


def test_missing_source_is_reported(http_files, tmp_path):
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/nope.mp4", tmp_path / "f", "equirect_video", ByteBudget())
    assert exc.value.code == "source_unreachable"


def test_rate_limited_source_names_the_status_and_the_way_out(http_files, tmp_path, monkeypatch):
    # The caller needs the status and a way out, not the name of a Python exception.
    monkeypatch.setattr(source_fetch.time, "sleep", lambda s: None)
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/busy.mp4", tmp_path / "f", "equirect_video", ByteBudget())
    assert exc.value.code == "source_unreachable"
    assert "429" in exc.value.message
    assert "HTTPStatusError" not in exc.value.message
    assert "upload" in exc.value.message.lower()


# -- orchestration --------------------------------------------------------------


def test_splat_from_equirect_video(http_files, fake_stages, mgr, tmp_path):
    tid = mgr.submit(req(source_url=http_files + "/v.mp4", quality="preview", trim=main.Trim(start_s=2, end_s=30)), [http_files + "/v.mp4"])
    body = wait_for(mgr, tid)
    assert body["status"] == "succeeded", body
    assert body["progress"] == 1.0
    result = body["result"]
    for field in ("ply_url", "spz_url", "preview_url", "poster_url"):
        assert result[field].startswith(f"http://localhost:8080/files/{tid}/")
    assert "equirect_url" not in result
    assert result["stats"]["train"]["iterations"] == 7000
    assert result["stats"]["sfm"]["registration_ratio"] == 0.95
    made = calls(tmp_path)
    assert [c["module"] for c in made] == ["pano_sfm", "splat_train"]
    sfm, train = made[0]["argv"], made[1]["argv"]
    assert sfm[sfm.index("--fps") + 1] == "1" and sfm[sfm.index("--max-frames") + 1] == "120"
    assert sfm[sfm.index("--trim-start") + 1] == "2.0" and sfm[sfm.index("--trim-end") + 1] == "30.0"
    assert "--mask-operator" in sfm
    assert train[train.index("--iterations") + 1] == "7000" and "--preview-video" in train
    assert train[train.index("--holdout-every") + 1] == "8"


def test_high_quality_preset(http_files, fake_stages, mgr, tmp_path):
    tid = mgr.submit(req(source_url=http_files + "/v.mp4", quality="high"), [http_files + "/v.mp4"])
    assert wait_for(mgr, tid)["status"] == "succeeded"
    sfm, train = (c["argv"] for c in calls(tmp_path))
    assert sfm[sfm.index("--fps") + 1] == "3" and sfm[sfm.index("--max-frames") + 1] == "600"
    assert train[train.index("--max-gaussians") + 1] == "6000000" and train[train.index("--iterations") + 1] == "30000"


def test_splat_from_insv_pair_stitches_first(http_files, fake_stages, mgr, tmp_path):
    urls = [http_files + "/raw.insv", http_files + "/raw.insv?part=2"]
    tid = mgr.submit(req(source_kind="insv", source_url=None, source_urls=urls, trim=main.Trim(start_s=1, end_s=9)), urls)
    body = wait_for(mgr, tid)
    assert body["status"] == "succeeded", body
    made = calls(tmp_path)
    assert [c["module"] for c in made] == ["pano_stitch", "pano_sfm", "splat_train"]
    stitch = made[0]["argv"]
    inputs = stitch[stitch.index("--input") + 1].split(",")
    assert len(inputs) == 2 and all(i.endswith(".insv") for i in inputs)
    assert "--level-horizon" in stitch and stitch[stitch.index("--trim-start") + 1] == "1.0"
    assert "--trim-start" not in made[1]["argv"]
    assert made[1]["argv"][made[1]["argv"].index("--input") + 1].endswith("equirect.mp4")
    assert body["result"]["stats"]["stitch"]["camera_model"] == "X5"
    # A splat only uses the frames pano_sfm samples, so the stitcher warps just those.
    assert stitch[stitch.index("--fps") + 1] == "2"
    assert made[1]["argv"][made[1]["argv"].index("--fps") + 1] == "2"


def test_splat_from_equirect_images_passes_a_directory(http_files, fake_stages, mgr, tmp_path):
    urls = [http_files + "/a.jpg", http_files + "/b.jpg"]
    tid = mgr.submit(req(source_kind="equirect_images", source_url=None, source_urls=urls), urls)
    assert wait_for(mgr, tid)["status"] == "succeeded"
    sfm = calls(tmp_path)[0]["argv"]
    assert "--fps" not in sfm and "--trim-start" not in sfm


def test_stitch_task_returns_only_equirect(http_files, fake_stages, mgr, tmp_path):
    tid = mgr.submit(req(task="stitch", source_kind="insp", source_url=http_files + "/a.jpg"), [http_files + "/a.jpg"])
    body = wait_for(mgr, tid)
    assert body["status"] == "succeeded", body
    assert body["result"]["equirect_url"].endswith("equirect.jpg")
    assert "ply_url" not in body["result"]
    assert [c["module"] for c in calls(tmp_path)] == ["pano_stitch"]
    assert "--fps" not in calls(tmp_path)[0]["argv"]


def test_stitch_task_on_video_keeps_every_frame(http_files, fake_stages, mgr, tmp_path):
    urls = [http_files + "/raw.insv", http_files + "/raw.insv?part=2"]
    tid = mgr.submit(req(task="stitch", source_kind="insv", source_url=None, source_urls=urls), urls)
    assert wait_for(mgr, tid)["status"] == "succeeded"
    assert "--fps" not in calls(tmp_path)[0]["argv"]


def test_stage_failure_surfaces_code_and_message_unchanged(http_files, fake_stages, mgr, monkeypatch):
    monkeypatch.setenv("FAKE_PANO_SFM", "exit:4:registration_too_low")
    tid = mgr.submit(req(source_url=http_files + "/v.mp4"), [http_files + "/v.mp4"])
    body = wait_for(mgr, tid)
    assert body["status"] == "failed"
    assert body["error"] == {"code": "registration_too_low", "message": "Fake failure registration_too_low."}


def test_failure_without_stderr_json_uses_exit_code_meaning(http_files, fake_stages, mgr, monkeypatch):
    (fake_stages / "pano_sfm" / "__main__.py").write_text("import sys\nsys.exit(3)\n")
    tid = mgr.submit(req(source_url=http_files + "/v.mp4"), [http_files + "/v.mp4"])
    body = wait_for(mgr, tid)
    assert body["status"] == "failed" and body["error"]["code"] == "corrupt_input"


def test_missing_stage_package_fails_with_clear_error(http_files, tmp_path, monkeypatch, mgr):
    monkeypatch.setattr(stages, "STAGES_DIR", write_fake_stages(tmp_path / "partial", only={"pano_sfm"}))
    tid = mgr.submit(req(source_url=http_files + "/v.mp4"), [http_files + "/v.mp4"])
    body = wait_for(mgr, tid)
    assert body["status"] == "failed"
    assert body["error"]["code"] == "stage_missing" and "splat_train" in body["error"]["message"]


def test_stage_timeout_stops_the_stage(http_files, fake_stages, mgr, monkeypatch, tmp_path):
    monkeypatch.setenv("FAKE_PANO_SFM", "hang")
    monkeypatch.setenv("FAKE_PIDFILE", str(tmp_path / "child.pid"))
    monkeypatch.setenv("STAGE_TIMEOUT_PANO_SFM_S", "1")
    monkeypatch.setattr(stages, "TERM_GRACE_S", 2.0)
    tid = mgr.submit(req(source_url=http_files + "/v.mp4"), [http_files + "/v.mp4"])
    body = wait_for(mgr, tid)
    assert body["status"] == "failed" and body["error"]["code"] == "stage_timeout"
    assert not alive(int((tmp_path / "child.pid").read_text()))


def test_unsupported_content_fails_the_task_with_its_code(http_files, fake_stages, mgr):
    tid = mgr.submit(req(source_url=http_files + "/page.html"), [http_files + "/page.html"])
    body = wait_for(mgr, tid)
    assert body["status"] == "failed" and body["error"]["code"] == "unsupported_input"


# -- queueing and cancellation ----------------------------------------------------


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    try:
        return Path(f"/proc/{pid}/stat").read_text().split()[2] != "Z"
    except OSError:
        return False


def test_tasks_queue_one_at_a_time_with_positions(http_files, fake_stages, mgr, monkeypatch):
    monkeypatch.setenv("FAKE_PANO_SFM", "slow")
    monkeypatch.setenv("FAKE_SLOW_S", "1.5")
    url = http_files + "/v.mp4"
    first = mgr.submit(req(source_url=url), [url])
    second = mgr.submit(req(source_url=url), [url])
    third = mgr.submit(req(source_url=url), [url])
    wait_for(mgr, first, statuses=("running",))
    assert mgr.get(second)["status"] == "queued" and mgr.get(second)["queue_position"] == 1
    assert mgr.get(third)["queue_position"] == 2
    assert mgr.get(first)["status"] == "running"
    for tid in (first, second, third):
        assert wait_for(mgr, tid)["status"] == "succeeded"


def test_queue_full_is_a_429(http_files, tmp_path):
    m = main.TaskManager(LocalStore(tmp_path / "s"), max_queue=1)
    url = http_files + "/v.mp4"
    m.submit(req(), [url])
    with pytest.raises(main.ApiError) as exc:
        m.submit(req(), [url])
    assert exc.value.status == 429


def test_cancel_queued_task(http_files, fake_stages, mgr, monkeypatch):
    monkeypatch.setenv("FAKE_PANO_SFM", "slow")
    url = http_files + "/v.mp4"
    first = mgr.submit(req(source_url=url), [url])
    second = mgr.submit(req(source_url=url), [url])
    wait_for(mgr, first, statuses=("running",))
    assert mgr.cancel(second) == {"status": "cancelled"}
    assert mgr.get(second)["status"] == "cancelled"
    assert wait_for(mgr, first)["status"] == "succeeded"


def test_cancel_kills_the_whole_process_group(http_files, fake_stages, mgr, monkeypatch, tmp_path):
    monkeypatch.setenv("FAKE_PANO_SFM", "hang")
    pidfile = tmp_path / "child.pid"
    monkeypatch.setenv("FAKE_PIDFILE", str(pidfile))
    monkeypatch.setattr(stages, "TERM_GRACE_S", 3.0)
    url = http_files + "/v.mp4"
    tid = mgr.submit(req(source_url=url), [url])
    deadline = time.time() + 20
    while not pidfile.exists() and time.time() < deadline:
        time.sleep(0.05)
    child = int(pidfile.read_text())
    assert alive(child)
    assert mgr.cancel(tid) == {"status": "cancelled"}
    assert mgr.get(tid)["status"] == "cancelled"
    deadline = time.time() + 10
    while alive(child) and time.time() < deadline:
        time.sleep(0.05)
    assert not alive(child)


def test_delete_endpoint_cancels(http_files, fake_stages, monkeypatch, tmp_path):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    monkeypatch.setenv("FAKE_PANO_SFM", "slow")
    monkeypatch.setenv("FAKE_SLOW_S", "5")
    with TestClient(main.app) as client:
        r = client.post("/infer", headers=AUTH, json={"task": "splat", "source_kind": "equirect_video", "source_url": http_files + "/v.mp4"})
        assert r.status_code == 202
        tid = r.json()["task_id"]
        d = client.delete(f"/tasks/{tid}", headers=AUTH)
        assert d.status_code == 200 and d.json() == {"status": "cancelled"}
        assert client.get(f"/tasks/{tid}", headers=AUTH).json()["status"] == "cancelled"


# -- stored records ---------------------------------------------------------------


def test_finished_task_survives_a_restart(http_files, fake_stages, tmp_path):
    store = LocalStore(tmp_path / "shared")
    first = main.TaskManager(store, work_dir=str(tmp_path))
    first.start()
    url = http_files + "/v.mp4"
    tid = first.submit(req(source_url=url, job_id="job-7"), [url])
    before = wait_for(first, tid)
    first.stop()

    second = main.TaskManager(store, work_dir=str(tmp_path))
    after = second.get(tid)
    assert after["status"] == "succeeded" and after["job_id"] == "job-7"
    assert after["result"] == before["result"]
    assert second.get("f" * 32) is None


class SlowStore(LocalStore):
    """A store whose manifest writes take as long as a slow upload."""

    def write_json(self, key, obj):
        time.sleep(0.4)
        super().write_json(key, obj)


def test_terminal_state_is_durable_before_it_is_visible(http_files, fake_stages, tmp_path):
    # Another copy of the service answers GET from the stored record. A caller that saw
    # "succeeded" here must never see "running" there afterwards.
    store = SlowStore(tmp_path / "shared")
    m = main.TaskManager(store, work_dir=str(tmp_path))
    m.start()
    try:
        url = http_files + "/v.mp4"
        tid = m.submit(req(source_url=url), [url])
        assert wait_for(m, tid)["status"] == "succeeded"
        assert store.read_json(f"{tid}/task.json")["status"] == "succeeded"
    finally:
        m.stop()


def test_delete_on_another_instance_cancels_the_running_task(http_files, fake_stages, tmp_path, monkeypatch):
    # A copy that does not hold the task must still stop it, or the GPU stays busy
    # for a job the API has already marked cancelled.
    monkeypatch.setenv("FAKE_PANO_SFM", "hang")
    pidfile = tmp_path / "child.pid"
    monkeypatch.setenv("FAKE_PIDFILE", str(pidfile))
    monkeypatch.setattr(stages, "TERM_GRACE_S", 3.0)
    monkeypatch.setattr(main, "CANCEL_POLL_S", 0.2)
    store = LocalStore(tmp_path / "shared")
    owner = main.TaskManager(store, work_dir=str(tmp_path))
    owner.start()
    try:
        url = http_files + "/v.mp4"
        tid = owner.submit(req(source_url=url), [url])
        deadline = time.time() + 20
        while not pidfile.exists() and time.time() < deadline:
            time.sleep(0.05)
        child = int(pidfile.read_text())

        other = main.TaskManager(store, work_dir=str(tmp_path))
        assert other.cancel(tid) == {"status": "cancelled"}
        assert wait_for(owner, tid, timeout=15)["status"] == "cancelled"
        deadline = time.time() + 10
        while alive(child) and time.time() < deadline:
            time.sleep(0.05)
        assert not alive(child)
        assert other.get(tid)["status"] == "cancelled"
        assert other.cancel(tid) == {"status": "cancelled"}
        assert other.cancel("e" * 32) is None
    finally:
        owner.stop()


def test_delete_on_another_instance_reports_a_finished_task_as_it_is(http_files, fake_stages, tmp_path):
    store = LocalStore(tmp_path / "shared")
    owner = main.TaskManager(store, work_dir=str(tmp_path))
    owner.start()
    try:
        url = http_files + "/v.mp4"
        tid = owner.submit(req(source_url=url), [url])
        assert wait_for(owner, tid)["status"] == "succeeded"
    finally:
        owner.stop()
    other = main.TaskManager(store, work_dir=str(tmp_path))
    assert other.cancel(tid) == {"status": "succeeded"}
    assert store.read_json(f"{tid}/cancel.json") is None


def test_orphaned_running_manifest_reports_worker_lost(tmp_path):
    store = LocalStore(tmp_path / "shared")
    tid = "c" * 32
    store.write_json(
        f"{tid}/task.json",
        {"task_id": tid, "task": "splat", "status": "running", "stage": "train", "progress": 0.6, "updated_at": time.time() - 3600},
    )
    body = main.TaskManager(store).get(tid)
    assert body["status"] == "failed" and body["error"]["code"] == "worker_lost"
    store.write_json(
        f"{tid}/task.json",
        {"task_id": tid, "task": "splat", "status": "running", "stage": "train", "progress": 0.6, "updated_at": time.time()},
    )
    assert main.TaskManager(store).get(tid)["status"] == "running"


# -- signed URLs -----------------------------------------------------------------


def test_signed_url_shape():
    pytest.importorskip("google.cloud.storage")
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from google.cloud import storage
    from google.oauth2 import service_account

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    creds = service_account.Credentials.from_service_account_info(
        {
            "type": "service_account",
            "project_id": "p",
            "private_key_id": "k1",
            "private_key": pem,
            "client_email": "signer@example.com",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    )
    store = GcsStore("example-bucket")
    store._creds = creds
    store._client = storage.Client(project="p", credentials=creds)
    url = store.url("abc/scene.spz")
    parts = urlsplit(url)
    q = parse_qs(parts.query)
    assert parts.scheme == "https" and parts.netloc == "storage.googleapis.com"
    assert parts.path == "/example-bucket/abc/scene.spz"
    assert q["X-Goog-Algorithm"] == ["GOOG4-RSA-SHA256"]
    assert q["X-Goog-Expires"] == ["604800"]
    assert q["X-Goog-Credential"][0].startswith("signer@example.com/")
    assert q["X-Goog-Signature"][0]


# -- health ------------------------------------------------------------------------


def test_health_reports_stage_packages(monkeypatch, tmp_path):
    health._cache.clear()
    monkeypatch.setattr(health, "STAGE_IMPORTS", {m: m for m in stages.STAGE_MODULES})
    monkeypatch.setattr(stages, "STAGES_DIR", write_fake_stages(tmp_path / "partial", only={"pano_sfm"}))
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    with TestClient(main.app) as client:
        body = client.get("/health").json()
    assert body["ok"] is True and body["max_source_bytes"] == 8 * 1024**3
    assert isinstance(body["gpu_available"], bool)
    assert body["stages"]["pano_sfm"] == {"present": True, "imports": True}
    assert body["stages"]["splat_train"] == {"present": False, "imports": False}
    health._cache.clear()


def test_stage_crash_names_the_signal_and_keeps_the_output_out_of_the_message(monkeypatch, tmp_path):
    pkg = tmp_path / "pano_sfm"
    pkg.mkdir()
    (pkg / "__init__.py").write_text("")
    (pkg / "__main__.py").write_text(
        "import os, sys\nsys.stderr.write('terminate called after throwing an instance of std::bad_alloc\\n')\n"
        "sys.stderr.flush()\nos.abort()\n"
    )
    monkeypatch.setattr(stages, "STAGES_DIR", tmp_path)
    runner = stages.StageRunner()
    with pytest.raises(stages.StageError) as exc:
        runner.run("pano_sfm", [], lambda *_: None)
    assert "signal 6" in exc.value.message
    assert "bad_alloc" not in exc.value.message
    assert any("bad_alloc" in line for line in exc.value.detail)


def test_stage_error_report_keeps_the_traceback_as_detail(monkeypatch, tmp_path):
    # The caller gets the short report. The traceback stays with the error for the log.
    pkg = tmp_path / "splat_train"
    pkg.mkdir()
    (pkg / "__init__.py").write_text("")
    (pkg / "__main__.py").write_text(
        "import json, sys\n"
        "sys.stderr.write('Traceback (most recent call last):\\n')\n"
        "sys.stderr.write('RuntimeError: CUDA error: an illegal memory access was encountered\\n')\n"
        "sys.stderr.write(json.dumps({'error': 'internal_error', 'message': 'Training failed unexpectedly.'}) + '\\n')\n"
        "sys.exit(1)\n"
    )
    monkeypatch.setattr(stages, "STAGES_DIR", tmp_path)
    with pytest.raises(stages.StageError) as exc:
        stages.StageRunner().run("splat_train", [], lambda *_: None)
    assert exc.value.code == "internal_error"
    assert exc.value.message == "Training failed unexpectedly."
    assert any("illegal memory access" in line for line in exc.value.detail)
    assert not any('"error"' in line for line in exc.value.detail)


# -- limits and failures ------------------------------------------------------------


def test_a_full_disk_fails_the_task_and_the_next_one_still_runs(http_files, fake_stages, mgr, monkeypatch):
    # A failure to make the scratch folder must not end the only worker thread.
    real = main.tempfile.mkdtemp
    broken = [True]

    def mkdtemp(*a, **kw):
        if broken:
            broken.pop()
            raise OSError(28, "No space left on device")
        return real(*a, **kw)

    monkeypatch.setattr(main.tempfile, "mkdtemp", mkdtemp)
    url = http_files + "/v.mp4"
    first = wait_for(mgr, mgr.submit(req(source_url=url), [url]))
    assert first["status"] == "failed" and first["error"]["code"] == "internal_error"
    assert "space" not in first["error"]["message"]
    assert wait_for(mgr, mgr.submit(req(source_url=url), [url]))["status"] == "succeeded"


def test_raw_recordings_get_the_trim_end_as_a_time(http_files, fake_stages, mgr, tmp_path):
    url = http_files + "/raw.insv"
    tid = mgr.submit(req(source_kind="insv", source_url=url, trim=main.Trim(start_s=1, end_s=9)), [url])
    assert wait_for(mgr, tid)["status"] == "succeeded"
    stitch = calls(tmp_path)[0]["argv"]
    assert stitch[stitch.index("--trim-end") + 1] == "9.0"  # test_trim_window_uses_times covers the other side


def test_training_is_told_that_the_scene_is_upright(http_files, fake_stages, mgr, tmp_path):
    url = http_files + "/v.mp4"
    assert wait_for(mgr, mgr.submit(req(source_url=url), [url]))["status"] == "succeeded"
    train = calls(tmp_path)[1]["argv"]
    assert train[train.index("--world-up") + 1] == "+y"


def test_more_than_two_insv_files_are_refused_before_the_download(monkeypatch):
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: url)
    urls = [f"https://e.com/{i}.insv" for i in range(3)]
    with pytest.raises(main.ApiError) as exc:
        main.validate_request(req(source_kind="insv", source_url=None, source_urls=urls))
    assert exc.value.status == 400


@pytest.mark.parametrize("url", ["https://[::1", "https://" + "a" * 70 + ".com/v.mp4"])
def test_a_malformed_address_is_a_400(url):
    with pytest.raises(main.ApiError) as exc:
        main.validate_request(req(source_url=url))
    assert exc.value.status == 400 and exc.value.code == "unsafe_source_url"


def test_the_key_is_checked_before_the_body_and_the_body_has_a_limit(monkeypatch, tmp_path):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    monkeypatch.setattr(main, "MAX_BODY_BYTES", 1000)
    with TestClient(main.app) as client:
        assert client.post("/infer", content=b"not json").status_code == 401
        assert client.post("/infer", content=b"not json", headers=AUTH).json()["error"] == "invalid_request"
        assert client.post("/infer", content=b" " * 1001, headers=AUTH).status_code == 413


def test_a_name_that_changes_its_address_is_refused(http_files, tmp_path, monkeypatch):
    # http_files lets the first check pass, as a name with a public address would. The
    # connection then lands on 127.0.0.1.
    from worker_security import _is_blocked_ip

    monkeypatch.setattr(source_fetch, "_is_blocked_ip", _is_blocked_ip)
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget())
    assert exc.value.code == "unsafe_source_url"
    assert not list(tmp_path.glob("f*"))


def test_a_slow_host_cannot_hold_the_worker(http_files, tmp_path, monkeypatch):
    def drip(self):
        self.send_response(200)
        self.end_headers()
        try:
            for _ in range(200):
                self.wfile.write(MP4[:20])
                self.wfile.flush()
                time.sleep(0.05)
        except OSError:
            pass

    monkeypatch.setattr(Files, "do_GET", drip)
    started = time.monotonic()
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget(10**6, seconds=0.5))
    assert exc.value.code == "source_timeout"
    assert time.monotonic() - started < 5


@pytest.mark.parametrize("start", [b"HTTP/1.1 200 OK\r\nX-A: ", b"HTTP/1.1 200 OK\r\n\r\n" + MP4])
def test_a_host_that_never_finishes_cannot_hold_the_worker(http_files, tmp_path, monkeypatch, start):
    # Endless headers, then a body that stops without saying how long it is.
    def stall(self):
        try:
            self.wfile.write(start)
            for _ in range(60):
                if not start.endswith(MP4):
                    self.wfile.write(b"a")
                time.sleep(0.1)
        except OSError:
            pass

    monkeypatch.setattr(Files, "do_GET", stall)
    started = time.monotonic()
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget(10**6, seconds=0.5))
    assert exc.value.code == "source_timeout"
    assert time.monotonic() - started < 2.3  # a retry would wait 2 s first
    assert not list(tmp_path.glob("f*"))


def test_many_health_calls_do_not_block_the_other_routes(monkeypatch, tmp_path):
    release = threading.Event()
    lock = threading.Lock()

    def slow_report(_limit):
        with lock:
            release.wait(20)
        return {}

    monkeypatch.setattr(health, "report", slow_report)
    monkeypatch.setattr(main, "manager", main.TaskManager(LocalStore(tmp_path)))

    async def crowd():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(main.app), base_url="http://test") as client:
            waiting = [asyncio.create_task(client.get("/health")) for _ in range(60)]  # more than the server has threads
            try:
                await asyncio.sleep(0.3)
                answer = await asyncio.wait_for(client.get("/tasks/" + "a" * 32, headers=AUTH), 5)
            finally:
                release.set()
                await asyncio.gather(*waiting)
            return answer.status_code

    assert asyncio.run(crowd()) == 404


def test_stages_do_not_get_the_secrets(monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/secret.json")
    monkeypatch.setenv("PANO_SFM_CACHE", "/cache")
    env = stages.stage_env()
    assert "API_KEY" not in env and "GOOGLE_APPLICATION_CREDENTIALS" not in env
    assert env["PATH"] and env["PANO_SFM_CACHE"] == "/cache"


def test_source_addresses_are_not_stored(http_files, fake_stages, mgr, tmp_path):
    url = http_files + "/v.mp4?signature=abc"
    tid = mgr.submit(req(source_url=url), [url])
    assert wait_for(mgr, tid)["status"] == "succeeded"
    assert "signature" not in (tmp_path / "store" / tid / "task.json").read_text()


def test_stopping_the_service_ends_the_stage(http_files, fake_stages, mgr, monkeypatch, tmp_path):
    monkeypatch.setenv("FAKE_PANO_SFM", "hang")
    pidfile = tmp_path / "child.pid"
    monkeypatch.setenv("FAKE_PIDFILE", str(pidfile))
    url = http_files + "/v.mp4"
    tid = mgr.submit(req(source_url=url), [url])
    deadline = time.time() + 20
    while not pidfile.exists() and time.time() < deadline:
        time.sleep(0.05)
    time.sleep(0.2)
    mgr.stop()
    assert not alive(int(pidfile.read_text()))
    assert mgr.get(tid)["error"]["code"] == "worker_lost"


def test_children_of_a_crashed_stage_are_ended(monkeypatch, tmp_path):
    pkg = tmp_path / "pano_sfm"
    pkg.mkdir()
    (pkg / "__init__.py").write_text("")
    (pkg / "__main__.py").write_text(
        "import subprocess, sys\n"
        "p = subprocess.Popen(['sleep', '300'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\n"
        "open(sys.argv[1], 'w').write(str(p.pid))\nsys.exit(1)\n"
    )
    monkeypatch.setattr(stages, "STAGES_DIR", tmp_path)
    with pytest.raises(stages.StageError):
        stages.StageRunner().run("pano_sfm", [str(tmp_path / "pid")], lambda *_: None)
    time.sleep(0.2)
    assert not alive(int((tmp_path / "pid").read_text()))


def test_result_files_need_the_key_and_records_stay_private(http_files, fake_stages, monkeypatch, tmp_path):
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "store"))
    with TestClient(main.app) as client:
        body = {"task": "splat", "source_kind": "equirect_video", "source_url": http_files + "/v.mp4"}
        tid = client.post("/infer", headers=AUTH, json=body).json()["task_id"]
        result = wait_for(main.manager, tid)["result"]
        path = urlsplit(result["ply_url"]).path
        assert client.get(path).status_code == 401
        assert client.get(path, headers=AUTH).content.startswith(b"ply")
        assert client.get(path, headers=AUTH | {"Range": "bytes=0-2"}).content == b"ply"
        for name in ("task.json", "../store/task.json", ".hidden"):
            assert client.get(f"/files/{tid}/{name}", headers=AUTH).status_code == 404
        monkeypatch.setattr(main, "PUBLIC_RESULTS", True)
        assert client.get(path).status_code == 200
        assert client.get(f"/files/{tid}/task.json").status_code == 404


def test_health_answers_when_a_stage_import_hangs(monkeypatch, tmp_path):
    root = write_fake_stages(tmp_path / "stages")
    (root / "pano_sfm" / "__init__.py").write_text("import time\ntime.sleep(60)\n")
    monkeypatch.setattr(stages, "STAGES_DIR", root)
    monkeypatch.setattr(health, "STAGE_IMPORTS", {m: m for m in stages.STAGE_MODULES})
    real = health._run
    monkeypatch.setattr(health, "_run", lambda cmd, timeout=30.0, **kw: real(cmd, timeout=3, **kw))
    status = health.stage_status()
    assert status["pano_sfm"] == {"present": True, "imports": False}
    assert status["splat_train"]["imports"] is True


def test_health_says_when_a_dependency_of_a_stage_is_missing(monkeypatch):
    monkeypatch.setitem(health.STAGE_IMPORTS, "pano_stitch", "pano_stitch.video, no_such_module")
    assert health.stage_status()["pano_stitch"] == {"present": True, "imports": False}


def test_a_second_delete_of_a_waiting_task_is_fine(mgr):
    # Between leaving the queue and being recorded as cancelled, the task is in neither place.
    tid = "a" * 32
    mgr.tasks[tid] = {"task_id": tid, "task": "splat", "status": "queued"}
    assert mgr.cancel(tid) == {"status": "cancelled"}


def test_a_compressed_answer_is_refused_before_it_is_unpacked(http_files, tmp_path, monkeypatch):
    # A few kilobytes can unpack to gigabytes in memory, before the byte limit sees them.
    asked = []

    def packed(self):
        asked.append(self.headers["Accept-Encoding"])
        body = gzip.compress(MP4)
        self.send_response(200)
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    monkeypatch.setattr(Files, "do_GET", packed)
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget())
    assert exc.value.code == "unsupported_input" and "compressed" in exc.value.message
    assert asked == ["identity"]
    assert not list(tmp_path.glob("f*"))


@pytest.mark.parametrize("target,reason", [("/private.mp4", "private"), ("/v.mp4", "redirects")])
def test_redirects_are_checked_and_limited(http_files, tmp_path, monkeypatch, target, reason):
    asked = []

    def redirect(self):
        asked.append(self.path)
        self.send_response(302)
        self.send_header("Location", target)
        self.end_headers()

    def check(url, **kw):
        if "private" in url:
            raise source_fetch.UnsafeUrlError("private address")
        return url

    monkeypatch.setattr(Files, "do_GET", redirect)
    monkeypatch.setattr(source_fetch, "assert_safe_url", check)
    with pytest.raises(SourceError) as exc:
        download_source(http_files + "/v.mp4", tmp_path / "f", "equirect_video", ByteBudget(10**6, seconds=5))
    assert exc.value.code == "unsafe_source_url" and reason in exc.value.message
    assert "/private.mp4" not in asked and len(asked) <= source_fetch.MAX_REDIRECTS + 1


def test_a_cancel_during_the_upload_is_kept(http_files, fake_stages, tmp_path):
    uploading, go_on = threading.Event(), threading.Event()

    class SlowUpload(LocalStore):
        def upload_file(self, key, path):
            uploading.set()
            go_on.wait(20)
            super().upload_file(key, path)

    m = main.TaskManager(SlowUpload(tmp_path / "store"), work_dir=str(tmp_path))
    m.start()
    try:
        # One file, so that the check after the last upload counts as well.
        url = http_files + "/a.jpg"
        tid = m.submit(req(task="stitch", source_kind="insp", source_url=url), [url])
        assert uploading.wait(20)
        threading.Timer(0.3, go_on.set).start()
        assert m.cancel(tid) == {"status": "cancelled"}
        assert m.get(tid)["status"] == "cancelled"
    finally:
        m.stop()


def test_a_cancel_stops_before_the_next_upload(http_files, fake_stages, tmp_path):
    names = []

    class CancelledStore(LocalStore):
        def upload_file(self, key, path):
            names.append(key)
            m.runners[key.split("/")[0]].cancel()

    m = main.TaskManager(CancelledStore(tmp_path / "store"), work_dir=str(tmp_path))
    m.start()
    try:
        url = http_files + "/v.mp4"
        assert wait_for(m, m.submit(req(source_url=url), [url]))["status"] == "cancelled"
        assert len(names) == 1
    finally:
        m.stop()


def test_a_mistyped_timeout_does_not_start_the_stage(fake_stages, monkeypatch, tmp_path):
    monkeypatch.setenv("STAGE_TIMEOUT_PANO_SFM_S", "3h")
    started = []
    monkeypatch.setattr(stages.subprocess, "Popen", lambda *a, **kw: started.append(a))
    with pytest.raises(ValueError):
        stages.StageRunner().run("pano_sfm", [], lambda *_: None)
    assert not started


def test_a_long_stage_message_is_cut(monkeypatch, tmp_path):
    pkg = tmp_path / "pano_sfm"
    pkg.mkdir()
    (pkg / "__main__.py").write_text(
        "import json, sys\nsys.stderr.write(json.dumps({'error': 'e', 'message': 'x' * 100000}) + '\\n')\nsys.exit(2)\n"
    )
    monkeypatch.setattr(stages, "STAGES_DIR", tmp_path)
    with pytest.raises(stages.StageError) as exc:
        stages.StageRunner().run("pano_sfm", [], lambda *_: None)
    assert exc.value.code == "e" and len(exc.value.message) == 1000


def test_each_host_is_looked_up_once_and_the_lookups_have_a_time_limit(monkeypatch):
    looked_up = []
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: looked_up.append(url))

    def photos(pattern):
        return req(source_kind="equirect_images", source_url=None, source_urls=[pattern.format(i) for i in range(1000)])

    assert len(main.validate_request(photos("https://e.com/{}.jpg"))) == 1000
    assert looked_up == ["https://e.com/0.jpg"]
    main.validate_request(req(source_kind="equirect_images", source_url=None, source_urls=["https://e.com/a.jpg", "http://e.com/a.jpg"]))
    assert looked_up[-1] == "http://e.com/a.jpg"  # the scheme is part of the check

    monkeypatch.setattr(main, "LOOKUP_BUDGET_S", 0.1)
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: time.sleep(0.03))
    with pytest.raises(main.ApiError) as exc:
        main.validate_request(photos("https://{}.e.com/a.jpg"))
    assert exc.value.status == 400 and exc.value.code == "source_unreachable"


def test_a_video_is_one_file(monkeypatch):
    monkeypatch.setattr(main, "assert_safe_url", lambda url, **kw: url)
    with pytest.raises(main.ApiError) as exc:
        main.validate_request(req(source_url=None, source_urls=["https://e.com/a.mp4", "https://e.com/b.mp4"]))
    assert exc.value.code == "invalid_request"


def test_a_running_task_keeps_its_record_fresh(monkeypatch, tmp_path):
    # Other copies of the service report worker_lost when the record is old.
    monkeypatch.setattr(main, "HEARTBEAT_S", 0.05)
    m = main.TaskManager(LocalStore(tmp_path))
    tid = "a" * 32
    m.tasks[tid] = {"task_id": tid, "task": "splat", "status": "running"}
    m.start()
    try:
        ages = []
        deadline = time.time() + 10
        while len(set(ages)) < 3 and time.time() < deadline:
            ages.append((m.store.read_json(f"{tid}/task.json") or {}).get("updated_at", 0))
            time.sleep(0.02)
        assert len(set(ages)) >= 3
    finally:
        m.stop()


def test_old_tasks_leave_the_memory_but_not_the_store(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "TASK_HISTORY", 2)
    m = main.TaskManager(LocalStore(tmp_path))
    made = []
    for _ in range(5):
        made.append(m.submit(req(), ["https://e.com/v.mp4"]))
        m.cancel(made[-1])
    assert list(m.tasks) == made[-2:]
    assert m.get(made[0])["status"] == "cancelled"


def test_the_scratch_folder_is_removed(http_files, fake_stages, mgr, tmp_path, monkeypatch):
    url = http_files + "/v.mp4"
    assert wait_for(mgr, mgr.submit(req(source_url=url), [url]))["status"] == "succeeded"
    monkeypatch.setenv("FAKE_PANO_SFM", "exit:4:too_few")
    assert wait_for(mgr, mgr.submit(req(source_url=url), [url]))["status"] == "failed"
    mgr.stop()
    assert not list(tmp_path.glob("p2s-*"))
