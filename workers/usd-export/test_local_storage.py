"""FILES_DIR storage: status records, package files and the public /files route,
and one export through the API from a server on this machine.

    python test_local_storage.py
"""

import functools
import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

FILES = tempfile.mkdtemp(prefix="usd-files-")
os.environ.pop("GCS_BUCKET", None)
os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = FILES
os.environ["PUBLIC_FILES_BASE"] = "https://usd.example.test/files"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from test_export import box_glb  # noqa: E402

KEY = "0123456789abcdef0123456789abcdef01234567"
AUTH = {"authorization": "Bearer test-key"}
unittest.addModuleCleanup(shutil.rmtree, FILES, True)


class LocalStorage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(main.app).__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)

    def test_status_round_trip(self):
        self.assertIsNone(main._read_status("f" * 40))
        main._write_status(KEY, {"task_id": KEY, "status": "queued"})
        record = main._read_status(KEY)
        self.assertEqual(record["status"], "queued")
        self.assertIn("updated_at", record)
        self.assertEqual([p.name for p in (Path(FILES) / "usd" / KEY).iterdir()], ["status.json"])

    def test_upload_and_serve(self):
        out = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, out, True)
        (out / "textures").mkdir()
        (out / "asset.usda").write_text("#usda 1.0\n")
        (out / "report.json").write_text(json.dumps({"ok": True}))
        (out / "textures" / "base.png").write_bytes(b"\x89PNG")
        files = main._upload_dir(KEY, out)
        self.assertEqual(files["usda"], f"https://usd.example.test/files/{KEY}/asset.usda")
        self.assertEqual(files["report"], f"https://usd.example.test/files/{KEY}/report.json")

        r = self.client.get(f"/files/{KEY}/asset.usda")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.text, "#usda 1.0\n")
        self.assertEqual(r.headers["content-type"], "model/vnd.usda")
        self.assertIn("immutable", r.headers["cache-control"])
        self.assertEqual(self.client.get(f"/files/{KEY}/textures/base.png").status_code, 200)

    def test_refusals(self):
        main._write_status(KEY, {"task_id": KEY, "status": "done"})
        for path in (
            f"/files/{KEY}/status.json",          # the record holds the request
            f"/files/{KEY}/missing.usd",
            f"/files/{KEY}/../{KEY}/status.json",
            f"/files/{KEY}/%2e%2e/%2e%2e/etc/passwd",
            f"/files/{KEY[:-1]}/asset.usda",       # not a task id
            f"/files/{KEY.upper()}/asset.usda",
        ):
            self.assertEqual(self.client.get(path).status_code, 404, path)

    def test_tasks_route_reads_local_record(self):
        main._write_status(KEY, {"task_id": KEY, "status": "done"})
        self.assertEqual(self.client.get(f"/tasks/{KEY}").status_code, 401)
        r = self.client.get(f"/tasks/{KEY}", headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "done")

    def test_google_cloud_is_not_imported(self):
        self.assertNotIn("google.cloud.storage", sys.modules)

    def serve(self, files: dict) -> str:
        folder = tempfile.mkdtemp(prefix="usd-serve-")
        self.addCleanup(shutil.rmtree, folder, True)
        for name, data in files.items():
            Path(folder, name).write_bytes(data)
        handler = type("Quiet", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None})
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(handler, directory=folder))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}"

    def test_local_urls_are_refused_by_default(self):
        self.assertFalse(main.ALLOW_LOCAL_URLS)
        r = self.client.post("/export", headers=AUTH, json={"glb_url": "http://127.0.0.1/a.glb"})
        self.assertEqual(r.status_code, 422)
        r = self.client.post("/export", headers=AUTH, json={"glb_url": "https://127.0.0.1/a.glb"})
        self.assertEqual(r.status_code, 400)

    def test_export_from_a_local_url_when_allowed(self):
        base = self.serve({"crate.glb": box_glb(size=0.6)})
        with mock.patch.object(main, "ALLOW_LOCAL_URLS", True):
            # The test client returns once the background export has finished.
            with self.assertLogs(level="INFO") as logs:
                r = self.client.post("/export", headers=AUTH, json={"glb_url": f"{base}/crate.glb?token=secret",
                                                                    "prompt": "a wooden crate"})
            self.assertNotIn("secret", "".join(logs.output))
            self.assertEqual(r.status_code, 202)
            task = r.json()["task_id"]
        record = self.client.get(f"/tasks/{task}", headers=AUTH).json()
        self.assertEqual(record["status"], "done", record)
        self.assertEqual(record["request"]["glb_url"], f"{base}/crate.glb")
        self.assertEqual(record["summary"]["label"], "box")
        for url in record["files"].values():
            r = self.client.get(url.removeprefix("https://usd.example.test"))
            self.assertEqual(r.status_code, 200, url)
            self.assertNotIn(b"secret", r.content)

    def test_a_dead_link_is_reported_without_its_query(self):
        base = self.serve({})
        with mock.patch.object(main, "ALLOW_LOCAL_URLS", True), self.assertNoLogs(level="WARNING"):
            r = self.client.post("/export", headers=AUTH, json={"glb_url": f"{base}/gone.glb?token=secret"})
        record = self.client.get(f"/tasks/{r.json()['task_id']}", headers=AUTH).json()
        self.assertEqual((record["status"], record["error"]), ("error", "could not fetch glb_url: HTTP 404"))

    def test_a_local_download_is_still_size_limited(self):
        base = self.serve({"big.glb": b"0" * 2000})
        with mock.patch.object(main, "MAX_GLB_BYTES", 1000), mock.patch.object(main, "ALLOW_LOCAL_URLS", True):
            with self.assertRaisesRegex(ValueError, "exceeded 1000 bytes"):
                main._fetch_glb(f"{base}/big.glb")


if __name__ == "__main__":
    unittest.main(verbosity=2)
