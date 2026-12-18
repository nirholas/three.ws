"""FILES_DIR storage: status records, package files and the public /files route.

Runs at image build time next to test_export.py:
    API_KEY=build-gate python test_local_storage.py
"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

FILES = tempfile.mkdtemp(prefix="usd-files-")
os.environ.pop("GCS_BUCKET", None)
os.environ.setdefault("API_KEY", "build-gate")
os.environ["FILES_DIR"] = FILES
os.environ["PUBLIC_FILES_BASE"] = "https://usd.example.test/files"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

KEY = "0123456789abcdef0123456789abcdef01234567"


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
        r = self.client.get(f"/tasks/{KEY}", headers={"authorization": "Bearer build-gate"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "done")


if __name__ == "__main__":
    unittest.main(verbosity=2)
