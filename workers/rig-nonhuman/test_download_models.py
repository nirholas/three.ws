"""Tests for download_models.py, against a server on this machine:
python test_download_models.py
"""

from __future__ import annotations

import functools
import hashlib
import json
import sys
import tempfile
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import download_models as dm

DATA = b"weights" * 1000


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class DownloadTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        remote = self.root / "hub/org/model/resolve/rev1/model.ckpt"
        remote.parent.mkdir(parents=True)
        remote.write_bytes(DATA)
        server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(self.root / "hub")))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.hub = f"http://127.0.0.1:{server.server_port}"
        self.item = dm.ModelFile("unirig", "experiments/a/model.ckpt", "org/model", "rev1", "model.ckpt",
                                 hashlib.sha256(DATA).hexdigest())

    def test_a_file_is_downloaded_once(self):
        folder = self.root / "unirig"
        self.assertTrue(dm.fetch(self.item, folder, self.hub))
        self.assertEqual((folder / self.item.path).read_bytes(), DATA)
        self.assertFalse(dm.fetch(self.item, folder, self.hub))

    def test_a_damaged_file_is_replaced(self):
        target = self.root / "unirig" / self.item.path
        target.parent.mkdir(parents=True)
        target.write_bytes(b"half")
        self.assertTrue(dm.fetch(self.item, self.root / "unirig", self.hub))
        self.assertEqual(target.read_bytes(), DATA)

    def test_a_wrong_checksum_leaves_nothing_behind(self):
        with self.assertRaisesRegex(RuntimeError, "checksum"):
            dm.fetch(self.item._replace(sha256="0" * 64), self.root / "unirig", self.hub)
        self.assertEqual([p for p in (self.root / "unirig").rglob("*") if p.is_file()], [])

    def test_it_writes_through_a_link_to_an_empty_volume(self):
        folder = self.root / "unirig"
        folder.mkdir()
        (folder / "experiments").symlink_to(self.root / "volume/unirig/experiments")
        dm.fetch(self.item, folder, self.hub)
        self.assertEqual((self.root / "volume/unirig/experiments/a/model.ckpt").read_bytes(), DATA)

    def test_missing_files_are_listed_until_all_are_there(self):
        folders = {"unirig": self.root / "u", "skintokens": self.root / "s"}
        self.assertEqual(len(dm.missing_files(folders)), len(dm.FILES) + 1)
        for item in dm.FILES:
            path = folders[item.engine] / item.path
            path.parent.mkdir(parents=True)
            path.write_bytes(b"x")
        dm.write_opt_config(folders["unirig"])
        self.assertEqual(dm.missing_files(folders), [])
        self.assertEqual(json.loads((folders["unirig"] / dm.OPT_CONFIG_PATH).read_text())["model_type"], "opt")


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
