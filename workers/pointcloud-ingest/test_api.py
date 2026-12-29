"""The HTTP service end to end: upload, ingest, read back, extract, and what it refuses."""

import http.server
import os
import subprocess
import tempfile
import threading
from pathlib import Path

FILES = Path(tempfile.mkdtemp(prefix="scans-"))
os.environ.pop("GCS_BUCKET", None)
os.environ.pop("PUBLIC_RESULTS", None)
os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = str(FILES)
os.environ["PUBLIC_FILES_BASE"] = "http://testserver/files"

from fastapi.testclient import TestClient  # noqa: E402

import fetch  # noqa: E402
import main  # noqa: E402
from fixtures import box_room, write_ply  # noqa: E402

AUTH = {"authorization": "Bearer test-key"}
MISSING = "local:pointclouds/uploads/" + "0" * 32 + "/room.ply"


def _room() -> bytes:
    with tempfile.TemporaryDirectory() as d:
        return Path(write_ply(os.path.join(d, "room.ply"), box_room())).read_bytes()


def _upload(client) -> str:
    r = client.put("/scans/room.ply", content=_room(), headers=AUTH)
    assert r.status_code == 200, r.text
    return r.json()["source"]


def _refused(r, status, code):
    assert (r.status_code, r.json()["error"]) == (status, code), (r.status_code, r.text)


def test_upload_ingest_read_and_extract():
    with TestClient(main.app) as client:
        source = _upload(client)
        info = client.post("/ingest", json={"source": source, "voxel": "0.05"}, headers=AUTH).json()
        assert info["num_points"] > 1000 and info["reader"] == "readers.ply", info

        # Private unless asked otherwise, and readable in ranges.
        path = info["copc_url"].removeprefix("http://testserver")
        _refused(client.get(path), 401, "unauthorized")
        part = client.get(path, headers={**AUTH, "range": "bytes=0-3", "origin": "https://viewer.example"})
        assert part.status_code == 206 and part.content == b"LASF"
        assert part.headers["access-control-allow-origin"] == "*"
        assert len(client.get(path, headers=AUTH).content) == info["bytes"]

        # An upload and an ingest result are both valid sources.
        for src in (source, info["source"]):
            room = client.post("/extract", json={"source": src, "up": "Z"}, headers=AUTH).json()
            assert abs(room["ceiling_height_m"] - 2.5) < 0.05, room.get("message")
            assert room["up_axis"] == "z" and room["raster"]["wall_cells"] > 0


def test_only_results_become_public():
    main.PUBLIC_RESULTS = True
    try:
        with TestClient(main.app) as client:
            upload = _upload(client).removeprefix("local:")
            result = main._store_result(str(FILES / upload))["source"].removeprefix("local:")
            assert client.get(f"/files/{result}").status_code == 200
            _refused(client.get(f"/files/{upload}"), 401, "unauthorized")
    finally:
        main.PUBLIC_RESULTS = False


def test_every_route_but_health_needs_the_key():
    with TestClient(main.app) as client:
        assert client.get("/health").json()["ok"] is True
        _refused(client.put("/scans/a.las", content=b"x"), 401, "unauthorized")
        for path in ("/ingest", "/extract", "/upload-session"):
            _refused(client.post(path, json={}), 401, "unauthorized")


def test_bad_values_are_a_400_not_a_500():
    with TestClient(main.app) as client:
        for path, body in (
            ("/ingest", {"voxel": "fine"}), ("/ingest", {"voxel": -1}), ("/ingest", {"voxel": 0}),
            ("/ingest", {"voxel": "nan"}), ("/ingest", {"denoise": "maybe"}), ("/ingest", {"source": ""}),
            ("/extract", {"pixel_m": "small"}), ("/extract", {"pixel_m": 1}), ("/extract", {"up": "sideways"}),
            ("/upload-session", {"filename": "a.las", "size": "big"}),
        ):
            _refused(client.post(path, json={"source": MISSING, **body}, headers=AUTH), 400, "bad_request")


def test_sources_cannot_reach_other_files():
    with TestClient(main.app) as client:
        for source in ("/etc/passwd", "local:/etc/passwd", "local:pointclouds/uploads/../../etc/passwd",
                       "local:pointclouds/uploads/" + "0" * 32 + "/.partial", "gs://other/a.las",
                       "http://example.com/a.las", "file:///etc/passwd"):
            _refused(client.post("/ingest", json={"source": source}, headers=AUTH), 400, "bad_source")
        _refused(client.post("/ingest", json={"source": MISSING}, headers=AUTH), 404, "source_not_found")
        _refused(client.post("/ingest", json={"source": "https://127.0.0.1/a.las"}, headers=AUTH), 400, "unsafe_url")
        for path in ("/files/../../etc/passwd", "/files/%2e%2e/%2e%2e/etc/passwd", "/files/pointclouds/uploads"):
            assert client.get(path, headers=AUTH).status_code == 404, path


def test_bad_uploads_leave_nothing_behind():
    with TestClient(main.app) as client:
        before = sorted(FILES.rglob("*"))
        _refused(client.put("/scans/model.obj", content=b"x", headers=AUTH), 400, "unsupported_format")
        _refused(client.put("/scans/a.las", content=b"", headers=AUTH), 400, "empty_file")
        limit, main.MAX_SOURCE_BYTES = main.MAX_SOURCE_BYTES, 3
        try:
            _refused(client.put("/scans/a.las", content=b"xxxx", headers=AUTH), 413, "file_too_large")
        finally:
            main.MAX_SOURCE_BYTES = limit
        assert sorted(FILES.rglob("*")) == before


def test_a_damaged_scan_and_a_slow_one_are_named():
    def too_slow(args, timeout):
        raise subprocess.TimeoutExpired(args, timeout)

    with TestClient(main.app) as client:
        source = client.put("/scans/bad.las", content=b"not a scan", headers=AUTH).json()["source"]
        for path in ("/ingest", "/extract"):
            _refused(client.post(path, json={"source": source}, headers=AUTH), 422, "pdal_failed")
        run_pdal, main.ingest_mod.run_pdal = main.ingest_mod.run_pdal, too_slow
        try:
            for path in ("/ingest", "/extract"):
                _refused(client.post(path, json={"source": source}, headers=AUTH), 504, "timeout")
        finally:
            main.ingest_mod.run_pdal = run_pdal


def test_download_checks_the_address_it_connected_to():
    """A name that resolves to a public address for the check and to this machine for the request."""
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            if self.path == "/packed":
                self.send_header("content-encoding", "gzip")
            self.send_header("content-length", "5")
            self.end_headers()
            self.wfile.write(b"12345")

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/a.las"
    checked, fetch.assert_safe_url = fetch.assert_safe_url, lambda u: u
    peer = fetch._assert_public_peer
    try:
        with tempfile.TemporaryDirectory() as d:
            dest = os.path.join(d, "a.las")
            for kwargs, error in (({}, fetch.UnsafeUrlError),
                                  ({"max_bytes": 4}, main.IngestError), ({"max_seconds": -1}, TimeoutError)):
                try:
                    fetch.download(url, dest, **kwargs)
                except error:
                    pass
                else:
                    raise AssertionError(kwargs)
                fetch._assert_public_peer = lambda resp: None  # the limits are tested without the address check
            assert fetch.download(url, dest) == 5
            try:
                fetch.download(url.replace("/a.las", "/packed"), dest)
            except main.IngestError as exc:
                assert "Content-Encoding" in str(exc)
            else:
                raise AssertionError("a compressed reply was unpacked")
    finally:
        fetch.assert_safe_url, fetch._assert_public_peer = checked, peer
        server.shutdown()


def test_a_bucket_is_used_when_one_is_set():
    class Blob:
        store = {}

        def __init__(self, name):
            self.name = name

        def exists(self):
            return self.name in self.store

        def upload_from_filename(self, path, content_type):
            self.store[self.name] = Path(path).read_bytes()

        def download_to_filename(self, path):
            Path(path).write_bytes(self.store[self.name])

        def create_resumable_upload_session(self, content_type, size, origin):
            return f"https://upload.example/{self.name}"

    class Bucket:
        blob = staticmethod(Blob)

    with TestClient(main.app) as client:
        main._bucket, main.GCS_BUCKET = Bucket(), "scans"
        try:
            session = client.post("/upload-session", json={"filename": "my room.ply", "size": 10}, headers=AUTH).json()
            assert session["source"].startswith("gs://scans/pointclouds/uploads/")
            Blob.store[session["source"].removeprefix("gs://scans/")] = _room()
            info = client.post("/ingest", json={"source": session["source"], "denoise": False}, headers=AUTH).json()
            assert info["source"].removeprefix("gs://scans/") in Blob.store, info
            _refused(client.put("/scans/a.las", content=b"x", headers=AUTH), 400, "use_upload_session")
        finally:
            main._bucket, main.GCS_BUCKET = None, ""
        _refused(client.post("/upload-session", json={"filename": "a.las", "size": 1}, headers=AUTH), 400, "no_bucket")


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("api ok")
