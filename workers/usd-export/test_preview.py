"""Tests for render_preview.py. Not run in the Docker build, because the image
has no matplotlib:

    pip install -r requirements-dev.txt && python test_preview.py
"""

from __future__ import annotations

import io
import shutil
import tempfile
import unittest
from pathlib import Path

from PIL import Image

import render_preview
from export import ExportOptions, export_glb
from gltf_reader import load_glb
from test_export import GlbBuilder, box_glb, hinged_room_glb


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="usd-preview-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def test_preview_renders_from_the_exported_stage(self):
        glb = box_glb(size=0.6)
        export_glb(glb, self.tmp, ExportOptions(prompt="a wooden crate", validate=False))
        src = Path(self.tmp, "source.glb")
        src.write_bytes(glb)
        png = Path(self.tmp, "preview.png")
        meta = render_preview.render(src, Path(self.tmp, "asset.usdz"), png)
        self.assertEqual(meta["label"], "box")
        self.assertGreaterEqual(meta["hulls"], 1)
        self.assertFalse(meta["kinematic"])
        self.assertGreater(meta["mass_kg"], 0)
        with Image.open(png) as img:
            self.assertGreater(img.width, 1000)
            # Not an empty frame: some pixels differ from the background.
            self.assertGreater(len(img.convert("RGB").getcolors(maxcolors=1 << 20) or []), 50)
        self.assertRegex(render_preview.physics_title(meta), r"convex hulls, .* kg, rigid body$")

    def test_a_static_building_is_not_called_a_rigid_body(self):
        export_glb(hinged_room_glb(), self.tmp, ExportOptions(label="building", validate=False))
        *_, meta = render_preview.usd_faces(Path(self.tmp, "asset.usd"))
        self.assertEqual(render_preview.physics_title(meta),
                         "UsdPhysics: static triangle mesh, 1 hinged part(s)")

    def test_a_webp_only_texture_is_drawn(self):
        g = load_glb(box_glb())
        b = GlbBuilder()
        b.doc, b.bin = g.doc, bytearray(g.bin)
        buf = io.BytesIO()
        Image.new("RGB", (4, 4), (10, 200, 30)).save(buf, format="WEBP", lossless=True)
        b.doc["images"] = [{"bufferView": b.view(buf.getvalue()), "mimeType": "image/webp"}]
        b.doc["textures"] = [{"extensions": {"EXT_texture_webp": {"source": 0}}}]
        src = Path(self.tmp, "webp.glb")
        src.write_bytes(b.glb())
        _, rgb = render_preview.gltf_faces(src)
        self.assertGreater(rgb[0][1], 0.7)


if __name__ == "__main__":
    unittest.main()
