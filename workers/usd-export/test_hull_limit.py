"""The opt-in hull vertex limit (physics.HULL_VERTEX_LIMIT).

Physics engines cut a convex collision hull down to 64 vertices when they cook
it: PhysX does by default, and Newton does on import (Mesh.MAX_HULL_VERTICES).
CoACD hulls on curved models carry hundreds or thousands, so the hull that is
simulated is smaller than the one in the file. Measured on a real export (a
chair whose largest hull had 3,579 points): Newton rested it on its reduced
hulls exactly at the floor while the authored hulls read 8.55 cm below it, in
4 of 7 drops. With `hull_vertex_limit` the exporter writes hulls the engines
keep as they are. Without it the export is unchanged, task ids included.

    python test_hull_limit.py
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest

import numpy as np

os.environ.setdefault("API_KEY", "build-gate")
os.environ.setdefault("GCS_BUCKET", "build-gate")

import physics  # noqa: E402
from export import ExportOptions, export_glb  # noqa: E402
from test_export import GlbBuilder  # noqa: E402


def sphere(subdivisions: int = 3, radius: float = 0.5):
    import trimesh

    m = trimesh.creation.icosphere(subdivisions=subdivisions, radius=radius)
    return np.asarray(m.vertices, dtype=np.float64), np.asarray(m.faces, dtype=np.int64)


def sphere_glb() -> bytes:
    v, f = sphere()
    b = GlbBuilder()
    prim = {"attributes": {"POSITION": b.accessor(v.astype(np.float32), "VEC3", minmax=True)},
            "indices": b.accessor(f.astype(np.uint32).reshape(-1), "SCALAR", 5125)}
    b.doc["meshes"].append({"name": "Ball", "primitives": [prim]})
    b.doc["scenes"][0]["nodes"].append(b.node(name="Ball", mesh=0))
    return b.glb()


def collision_point_counts(usd_path: str) -> list[int]:
    from pxr import Usd, UsdGeom, UsdPhysics

    stage = Usd.Stage.Open(usd_path)
    return [len(UsdGeom.Mesh(p).GetPointsAttr().Get()) for p in stage.Traverse()
            if p.IsA(UsdGeom.Mesh) and p.HasAPI(UsdPhysics.CollisionAPI)]


class HullCapTests(unittest.TestCase):
    def test_the_limit_is_the_engines_cooking_limit(self):
        self.assertEqual(physics.HULL_VERTEX_LIMIT, 64)

    def test_a_capped_hull_keeps_at_most_the_limit_and_only_input_points(self):
        v, _ = sphere()
        self.assertGreater(len(v), 64)
        cv, cf = physics.cap_hull_vertices(v, 64)
        self.assertLessEqual(len(cv), 64)
        self.assertGreaterEqual(len(cv), 4)
        self.assertTrue(np.all(cf < len(cv)))
        # Every kept point is one of the original hull's points, so the capped hull lies inside it.
        d = np.linalg.norm(cv[:, None, :] - v[None, :, :], axis=2).min(axis=1)
        self.assertLess(float(d.max()), 1e-9)
        import trimesh

        capped = trimesh.Trimesh(cv, cf, process=False)
        self.assertTrue(capped.is_watertight)
        # A 64-point hull inscribed in the sphere: 84% of its volume, not a sliver.
        self.assertGreater(abs(capped.volume), 0.8 * (4 / 3) * np.pi * 0.5 ** 3)
        self.assertGreater(capped.volume, 0)  # faces wound outward

    def test_a_hull_under_the_limit_is_returned_as_is(self):
        v = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=np.float64)
        f = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], dtype=np.int64)
        cv, cf = physics.cap_hull_vertices(v, 64, faces=f)
        self.assertIs(cv, v)
        self.assertIs(cf, f)

    def test_decompose_caps_every_hull_only_when_asked(self):
        v, f = sphere()
        plain, info = physics.decompose(v, f)
        self.assertGreater(max(len(h[0]) for h in plain), 64)
        self.assertNotIn("hull_vertex_limit", info)
        capped, cinfo = physics.decompose(v, f, hull_vertex_limit=64)
        self.assertLessEqual(max(len(h[0]) for h in capped), 64)
        self.assertEqual(cinfo["hull_vertex_limit"], 64)
        self.assertGreaterEqual(cinfo["hulls_capped"], 1)
        self.assertEqual(len(capped), len(plain))


class ExportTests(unittest.TestCase):
    def test_an_export_with_the_limit_writes_hulls_the_engines_keep(self):
        glb = sphere_glb()
        with tempfile.TemporaryDirectory() as plain_dir, tempfile.TemporaryDirectory() as capped_dir:
            plain = export_glb(glb, plain_dir, ExportOptions(prompt="a rubber ball", validate=False))
            capped = export_glb(glb, capped_dir, ExportOptions(prompt="a rubber ball", validate=False,
                                                                hull_vertex_limit=64))
            self.assertGreater(max(collision_point_counts(os.path.join(plain_dir, "asset.usd"))), 64)
            self.assertLessEqual(max(collision_point_counts(os.path.join(capped_dir, "asset.usd"))), 64)
            self.assertNotIn("hull_vertex_limit", plain["physics"]["collision"])
            self.assertEqual(capped["physics"]["collision"]["hull_vertex_limit"], 64)


class ServiceTests(unittest.TestCase):
    def test_a_request_without_the_limit_keeps_its_task_id(self):
        import main

        req = main.ExportRequest(glb_url="https://three.ws/a.glb", prompt="chair")
        before = json.dumps({"exporter": main.EXPORTER_VERSION, "glb_url": "https://three.ws/a.glb",
                             "prompt": "chair", "category": None, "label": None, "size_m": None,
                             "density_kg_m3": None}, sort_keys=True)
        self.assertEqual(main.task_key(req), hashlib.sha256(before.encode()).hexdigest()[:40])

    def test_a_request_with_the_limit_is_a_different_export(self):
        import main

        plain = main.ExportRequest(glb_url="https://three.ws/a.glb", prompt="chair")
        capped = main.ExportRequest(glb_url="https://three.ws/a.glb", prompt="chair", hull_vertex_limit=64)
        self.assertNotEqual(main.task_key(plain), main.task_key(capped))

    def test_the_limit_is_bounded(self):
        import main
        from pydantic import ValidationError

        for bad in (3, 256):
            with self.assertRaises(ValidationError):
                main.ExportRequest(glb_url="https://three.ws/a.glb", hull_vertex_limit=bad)


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
