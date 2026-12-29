"""Broken and hostile GLB files are refused with a reason, quickly.

    python test_input_safety.py
"""

from __future__ import annotations

import io
import os
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

import gltf_meshopt
import gltf_to_usd
from gltf_reader import InputFormatError, load_glb
from test_export import GlbBuilder, box_glb, skinned_glb


def editable(glb: bytes) -> GlbBuilder:
    g = load_glb(glb)
    b = GlbBuilder()
    b.doc, b.bin = g.doc, bytearray(g.bin)
    return b


def box() -> GlbBuilder:
    return editable(box_glb())


def convert(b: GlbBuilder):
    return gltf_to_usd.Converter(load_glb(b.glb()), gltf_to_usd.ExportReport()).collect_primitives()


class NodeTreeTests(unittest.TestCase):
    def refuse(self, nodes: list, roots: list, reason: str):
        b = box()
        b.doc["nodes"], b.doc["scenes"] = nodes, [{"nodes": roots}]
        with self.assertRaisesRegex(InputFormatError, reason):
            load_glb(b.glb())

    def test_loops_are_refused(self):
        self.refuse([{"mesh": 0, "children": [0]}], [0], "loop")
        self.refuse([{"children": [1]}, {"children": [2]}, {"children": [0]}], [0], "loop")
        # Out of the scene's reach, but still in the way of a walk up the parents.
        self.refuse([{"mesh": 0}, {"children": [2]}, {"children": [1]}], [0], "loop")

    def test_a_node_has_one_parent(self):
        # Chained diamonds double the paths at every level: 2^40 of them here.
        nodes = [{"children": [i + 1, i + 1]} for i in range(40)] + [{"mesh": 0}]
        self.refuse(nodes, [0], "more than once")
        self.refuse([{"children": [1]}, {"mesh": 0}], [0, 1], "child of node 0")

    def test_a_deep_tree_is_fine(self):
        b = box()
        b.doc["nodes"] = [{"children": [i + 1]} for i in range(5000)] + [{"mesh": 0}]
        b.doc["scenes"] = [{"nodes": [0]}]
        self.assertEqual(len(load_glb(b.glb()).world_matrices()), 5001)


class ReferenceTests(unittest.TestCase):
    def test_every_index_is_checked(self):
        def prim(b):
            return b.doc["meshes"][0]["primitives"][0]

        edits = {
            "scene": lambda b: b.doc.update(scene=3),
            "scene node": lambda b: b.doc["scenes"][0].update(nodes=[7]),
            "child": lambda b: b.doc["nodes"][0].update(children=[-1]),
            "mesh": lambda b: b.doc["nodes"][0].update(mesh=9),
            "mesh type": lambda b: b.doc["nodes"][0].update(mesh="0"),
            "skin": lambda b: b.doc["nodes"][0].update(skin=0),
            "attribute": lambda b: prim(b)["attributes"].update(POSITION=99),
            "negative attribute": lambda b: prim(b)["attributes"].update(NORMAL=-1),
            "indices": lambda b: prim(b).update(indices=99),
            "material": lambda b: prim(b).update(material=5),
            "texture": lambda b: b.doc["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"].update(index=4),
            "image": lambda b: b.doc["textures"][0].update(source=2),
            "sampler": lambda b: b.doc["textures"][0].update(sampler=2),
            "image view": lambda b: b.doc["images"][0].update(bufferView=50),
            "accessor view": lambda b: b.doc["accessors"][0].update(bufferView=50),
            "component type": lambda b: b.doc["accessors"][0].update(componentType=1),
            "accessor type": lambda b: b.doc["accessors"][0].update(type="VEC9"),
            "count": lambda b: b.doc["accessors"][0].update(count=-4),
            "missing count": lambda b: b.doc["accessors"][0].pop("count"),
            "view offset": lambda b: b.doc["bufferViews"][0].update(byteOffset=-8),
            "nodes type": lambda b: b.doc.update(nodes=[3]),
        }
        for name, edit in edits.items():
            with self.subTest(name):
                b = box()
                edit(b)
                with self.assertRaises(InputFormatError):
                    load_glb(b.glb())

    def test_skin_and_animation_indexes_are_checked(self):
        edits = {
            "joint": lambda d: d["skins"][0].update(joints=[0, 99]),
            "bind matrices": lambda d: d["skins"][0].update(inverseBindMatrices=99),
            "sampler": lambda d: d["animations"][0]["channels"][0].update(sampler=9),
            "sampler input": lambda d: d["animations"][0]["samplers"][0].update(input=99),
            "target": lambda d: d["animations"][0]["channels"][0]["target"].update(node=99),
        }
        for name, edit in edits.items():
            with self.subTest(name):
                b = editable(skinned_glb()[0])
                edit(b.doc)
                with self.assertRaises(InputFormatError):
                    load_glb(b.glb())

    def test_vertex_data_that_does_not_fit_is_refused(self):
        def short_normals(b):
            b.doc["accessors"][1]["count"] = 3

        def scalar_positions(b):
            b.doc["accessors"][0].update(type="SCALAR")

        def index_past_the_end(b):
            b.doc["meshes"][0]["primitives"][0]["indices"] = b.accessor(np.array([0, 1, 24], np.uint16), "SCALAR", 5123)

        def nan_position(b):
            pos = np.zeros((24, 3), np.float32)
            pos[3, 1] = np.nan
            b.doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"] = b.accessor(pos, "VEC3")

        for edit in (short_normals, scalar_positions, index_past_the_end, nan_position):
            with self.subTest(edit.__name__):
                b = box()
                edit(b)
                with self.assertRaises(InputFormatError):
                    convert(b)


class SizeLimitTests(unittest.TestCase):
    def test_a_small_file_cannot_ask_for_huge_arrays(self):
        b = box()
        b.doc["accessors"].append({"componentType": 5126, "type": "MAT4", "count": 2_000_000_000})
        with self.assertRaisesRegex(InputFormatError, "too many"):
            load_glb(b.glb())

    def test_accessors_sharing_one_view_are_counted_each(self):
        b = box()
        view = b.view(b"\0" * 120_000)
        b.doc["accessors"] += [{"bufferView": view, "componentType": 5126, "type": "VEC3", "count": 10_000}] * 2200
        with self.assertRaisesRegex(InputFormatError, "too many"):
            load_glb(b.glb())

    def test_overlapping_strides_are_refused(self):
        b = box()
        b.doc["bufferViews"][b.doc["accessors"][0]["bufferView"]]["byteStride"] = 4
        with self.assertRaisesRegex(InputFormatError, "byteStride"):
            convert(b)

    def test_sparse_accessors_still_work_and_are_checked(self):
        def sparse(index: int) -> GlbBuilder:
            b = box()
            idx, val = b.view(np.array([index], np.uint16).tobytes()), b.view(np.array([[7, 8, 9]], np.float32).tobytes())
            b.doc["accessors"].append({"componentType": 5126, "type": "VEC3", "count": 4, "sparse": {
                "count": 1, "indices": {"bufferView": idx, "componentType": 5123}, "values": {"bufferView": val}}})
            return b

        good = load_glb(sparse(2).glb())
        self.assertEqual(good.accessor(-1 + len(good.doc["accessors"])).tolist(), [[0] * 3, [0] * 3, [7, 8, 9], [0] * 3])
        bad = load_glb(sparse(4).glb())
        with self.assertRaisesRegex(InputFormatError, "sparse index"):
            bad.accessor(len(bad.doc["accessors"]) - 1)

def raw_glb(text: bytes, body: bytes = b"") -> bytes:
    """A GLB from JSON written by hand, so it can say what json.dumps never would."""
    text += b" " * (-len(text) % 4)
    chunks = struct.pack("<I4s", len(text), b"JSON") + text
    if body:
        chunks += struct.pack("<I4s", len(body), b"BIN\0") + body
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


class DecoderInputTests(unittest.TestCase):
    """gltfpack opens the paths it finds in a file, so it must only see checked ones."""

    PATH = b"../../etc/passwd"

    def test_a_path_is_refused(self):
        with self.assertRaisesRegex(ValueError, "external resources"):
            gltf_meshopt.self_contained(raw_glb(b'{"buffers":[{"uri":"%s"}]}' % self.PATH))
        with self.assertRaisesRegex(ValueError, "external resources"):
            gltf_meshopt.self_contained(raw_glb(b'{"images":[{"ur\\u0069":"%s"}]}' % self.PATH))

    def test_a_path_behind_a_repeated_key_does_not_reach_the_decoder(self):
        for text in (
            b'{"buffers":[{"uri":"%s","uri":"data:,"}]}',
            b'{"buffers":[{"uri":"%s"}],"buffers":[{"byteLength":4}]}',
            b'{"images":[{"uri":"%s","ur\\u0069":"data:,"}]}',
        ):
            self.assertNotIn(self.PATH, gltf_meshopt.self_contained(raw_glb(text % self.PATH)))

    def test_geometry_is_kept(self):
        glb = box_glb()
        before, after = load_glb(glb), load_glb(gltf_meshopt.self_contained(glb))
        self.assertEqual(before.doc, after.doc)
        self.assertEqual(bytes(before.bin), bytes(after.bin))

    def test_the_decoder_gets_no_settings_of_the_service(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp) / "gltfpack"
            fake.write_text('#!/bin/sh\nenv > "$4"\n')
            fake.chmod(0o755)
            with mock.patch.object(gltf_meshopt, "GLTFPACK_BIN", str(fake)), mock.patch.dict(os.environ, {"API_KEY": "secret"}):
                seen = gltf_meshopt.transcode_meshopt(box_glb())
        self.assertIn(b"PATH=", seen)
        self.assertNotIn(b"secret", seen)


class ImageTests(unittest.TestCase):
    def webp(self, size=(16, 8)) -> bytes:
        buf = io.BytesIO()
        Image.new("RGB", size, (10, 200, 30)).save(buf, format="WEBP", lossless=True)
        return buf.getvalue()

    def test_webp_becomes_png(self):
        out = Image.open(io.BytesIO(gltf_to_usd._transcode_png(self.webp(), 0)))
        self.assertEqual((out.format, out.size), ("PNG", (16, 8)))

    def test_an_oversized_image_is_refused_before_it_is_decoded(self):
        # A 9000 x 9000 image of one color is a few hundred bytes of WebP.
        data = self.webp((9000, 9000))
        self.assertLess(len(data), 100_000)
        with self.assertRaisesRegex(InputFormatError, "9000 x 9000"):
            gltf_to_usd._transcode_png(data, 0)

    def test_other_formats_and_garbage_are_refused(self):
        gif = io.BytesIO()
        Image.new("RGB", (4, 4)).save(gif, format="GIF")
        webp = self.webp((64, 64))
        for name, data in {"gif": gif.getvalue(), "garbage": b"garbage", "cut short": webp[:len(webp) // 2]}.items():
            with self.subTest(name), self.assertRaisesRegex(InputFormatError, "not a readable"):
                gltf_to_usd._transcode_png(data, 0)

    def test_an_image_past_the_end_of_the_file_is_refused(self):
        b = box()
        b.doc["bufferViews"][b.doc["images"][0]["bufferView"]]["byteLength"] = 10 ** 9
        with self.assertRaisesRegex(InputFormatError, "past the end"):
            load_glb(b.glb()).image_bytes(0)


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
