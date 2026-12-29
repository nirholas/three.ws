"""Tests for isolate.py: python test_isolate.py"""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import isolate
from mesh_check import InvalidMeshError
from pipeline import PipelineStepError
from test_mesh_check import PLAIN, join, split


def compressed_in_name_only() -> bytes:
    """Makes the check start gltfpack."""
    doc, body = split(PLAIN)
    doc["extensionsUsed"] = ["EXT_meshopt_compression"]
    return join(doc, body)


class IsolateTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        (self.folder / "job").mkdir()
        self.target = self.folder / "job/input.glb"

    def fake_gltfpack(self, script: str) -> None:
        path = self.folder / "gltfpack"
        path.write_text("#!/bin/sh\n" + script)
        path.chmod(0o755)
        change = mock.patch.dict(os.environ, {"GLTFPACK_BIN": str(path)})
        change.start()
        self.addCleanup(change.stop)

    def sleeper_started(self) -> bool:
        path = self.folder / "pid"
        return path.exists() and path.stat().st_size > 0

    def sleeper_is_gone(self) -> bool:
        pid = int((self.folder / "pid").read_text())
        for _ in range(100):
            try:
                if Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()[0] == "Z":
                    return True
            except (FileNotFoundError, ProcessLookupError):
                return True
            time.sleep(0.02)
        return False

    def test_a_good_file_is_written(self):
        isolate.check_glb(PLAIN, self.target)
        self.assertEqual(split(self.target.read_bytes()), split(PLAIN))

    def test_the_reason_for_a_refusal_comes_back(self):
        with self.assertRaisesRegex(InvalidMeshError, "not a binary glTF"):
            isolate.check_glb(b"this is not a model at all", self.target)
        self.assertFalse(self.target.exists())

    def test_a_slow_check_is_stopped_with_all_its_processes(self):
        self.fake_gltfpack(f'echo $$ > "{self.folder}/pid"\nexec sleep 300\n')
        # The time runs out as soon as gltfpack is there, however slow the machine.
        clock = SimpleNamespace(sleep=time.sleep, monotonic=lambda: 1000 if self.sleeper_started() else 0)
        with mock.patch.object(isolate, "time", clock):
            with self.assertRaisesRegex(InvalidMeshError, "longer than 100s to check"):
                isolate.check_glb(compressed_in_name_only(), self.target, timeout_s=100)
        self.assertTrue(self.sleeper_is_gone())

    def test_a_shutdown_stops_the_check(self):
        self.fake_gltfpack(f'echo $$ > "{self.folder}/pid"\nexec sleep 300\n')
        stop = threading.Event()

        def stop_once_running():
            ends = time.monotonic() + 30
            while not self.sleeper_started() and time.monotonic() < ends:
                time.sleep(0.02)
            stop.set()

        threading.Thread(target=stop_once_running).start()
        with self.assertRaisesRegex(PipelineStepError, "shutting down"):
            isolate.check_glb(compressed_in_name_only(), self.target, stop=stop)
        self.assertTrue(self.sleeper_is_gone())

    def test_memory_is_limited(self):
        doc, body = split(PLAIN)
        # No data behind it, so the reader fills 480 MB with zeros.
        doc["accessors"].append({"componentType": 5126, "type": "VEC3", "count": 40_000_000})
        doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"] = len(doc["accessors"]) - 1
        with mock.patch.object(isolate, "MEMORY_BYTES", 700 * 1024 * 1024):
            with self.assertRaisesRegex(InvalidMeshError, "too much memory"):
                isolate.check_glb(join(doc, body), self.target)

    def test_the_check_does_not_see_this_services_secrets(self):
        with mock.patch.object(isolate.subprocess, "Popen", side_effect=OSError) as popen, \
                mock.patch.dict(os.environ, {"API_KEY": "secret-for-this-test"}):
            with self.assertRaises(OSError):
                isolate.check_glb(PLAIN, self.target)
        self.assertNotIn("secret-for-this-test", str(popen.call_args))

    def test_no_check_starts_after_the_time_is_up(self):
        with self.assertRaisesRegex(PipelineStepError, "no time left"):
            isolate.check_glb(PLAIN, self.target, timeout_s=0)


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
