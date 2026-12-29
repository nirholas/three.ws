"""drop_test.py and hinge_test.py say why an asset cannot be checked.

Newton is not needed: both refuse before they import it.

    python test_newton_checks.py
"""

from __future__ import annotations

import os
import tempfile
import unittest

import drop_test
import hinge_test
from export import ExportOptions, export_glb
from test_export import box_glb, room_glb


class RefusalTests(unittest.TestCase):
    def export(self, glb: bytes, label: str) -> str:
        tmp = tempfile.TemporaryDirectory(prefix="usd-newton-test-")
        self.addCleanup(tmp.cleanup)
        export_glb(glb, tmp.name, ExportOptions(label=label, validate=False))
        return os.path.join(tmp.name, "asset.usd")

    def test_a_static_building_cannot_be_dropped(self):
        with self.assertRaisesRegex(SystemExit, "not a rigid body with a mass"):
            drop_test.run(self.export(room_glb(), "building"))

    def test_an_asset_without_collision_meshes_cannot_be_dropped(self):
        from pxr import Usd, UsdPhysics

        path = self.export(box_glb(), "crate")
        stage = Usd.Stage.Open(path)
        for prim in stage.Traverse():
            prim.RemoveAPI(UsdPhysics.CollisionAPI)
        stage.Save()
        with self.assertRaisesRegex(SystemExit, "no collision meshes"):
            drop_test.run(path)

    def test_an_asset_without_hinges_has_nothing_to_swing(self):
        with self.assertRaisesRegex(SystemExit, "no articulated parts"):
            hinge_test.run(self.export(box_glb(), "crate"))


if __name__ == "__main__":
    unittest.main()
