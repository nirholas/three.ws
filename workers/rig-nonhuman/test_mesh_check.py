"""Tests for mesh_check.py: python test_mesh_check.py

Files that cannot be rigged, or that try to reach other files or use a lot of
memory, are refused before Blender or a model sees them.
"""

from __future__ import annotations

import base64
import io
import json
import shutil
import struct
import sys
import time
import unittest
from unittest import mock

import numpy as np
import trimesh
from PIL import Image

import gltf_meshopt
import mesh_check
from mesh_check import InvalidMeshError, _image_size, checked_glb

PLAIN = trimesh.Scene({"a": trimesh.creation.icosphere(subdivisions=1)}).export(file_type="glb")


def split(glb: bytes) -> tuple[dict, bytes]:
    size = struct.unpack_from("<I", glb, 12)[0]
    return json.loads(glb[20:20 + size]), glb[28 + size:]


def join(doc: dict | bytes, body: bytes = b"") -> bytes:
    text = doc if isinstance(doc, bytes) else json.dumps(doc).encode()
    text += b" " * (-len(text) % 4)
    body += b"\0" * (-len(body) % 4)
    chunks = struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(body), b"BIN\0") + body
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def picture(kind: str, size=(40, 30), **options) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, (200, 80, 20)).save(out, format=kind, **options)
    return out.getvalue()


class MeshCheckTests(unittest.TestCase):
    def refuse(self, glb: bytes, reason: str) -> None:
        began = time.monotonic()
        with self.assertRaisesRegex(InvalidMeshError, reason):
            checked_glb(glb)
        self.assertLess(time.monotonic() - began, 10)

    def refuse_edit(self, reason: str, edit) -> None:
        doc, body = split(PLAIN)
        edit(doc)
        self.refuse(join(doc, body), reason)

    def test_a_good_file_keeps_its_content(self):
        self.assertEqual(split(checked_glb(PLAIN)), split(PLAIN))

    def test_other_formats_are_refused(self):
        for data in (b"", b"glTF", b"solid cube\n" * 10, b"PK\x03\x04" + b"\0" * 40):
            self.refuse(data, "not a binary glTF")

    def test_paths_are_refused_without_compression_too(self):
        # Blender opens these paths itself, so gltfpack's check is not enough.
        for field in ("buffers", "images"):
            for uri in ("../../etc/passwd", "/etc/passwd", "file:///etc/passwd", "https://example.com/x.png"):
                with self.subTest(field=field, uri=uri):
                    self.refuse_edit("external resources",
                                     lambda d: d.setdefault(field, []).append({"uri": uri, "byteLength": 4}))

    def test_a_path_behind_a_repeated_key_is_gone(self):
        doc, body = split(PLAIN)
        text = json.dumps(doc).encode()
        text = b'{"images":[{"uri":"/etc/passwd"}],"images":[],' + text[1:]
        self.assertNotIn(b"passwd", checked_glb(join(text, body)))

    def test_there_must_be_a_surface(self):
        points = trimesh.Scene({"p": trimesh.PointCloud(np.random.rand(20, 3))}).export(file_type="glb")
        self.refuse(points, "no triangles")
        flat = trimesh.Trimesh(vertices=np.zeros((3, 3)), faces=[[0, 1, 2]], process=False)
        self.refuse(trimesh.Scene({"f": flat}).export(file_type="glb"), "zero surface area")
        self.refuse_edit("no triangles", lambda d: d.update(nodes=[], scenes=[{"nodes": []}]))

    def test_vertex_data_is_checked(self):
        doc, body = split(PLAIN)
        prim = doc["meshes"][0]["primitives"][0]

        def write(accessor: int, value: bytes) -> bytes:
            view = doc["bufferViews"][doc["accessors"][accessor]["bufferView"]]
            at = view.get("byteOffset", 0) + doc["accessors"][accessor].get("byteOffset", 0)
            return join(doc, body[:at] + value + body[at + len(value):])

        self.refuse(write(prim["indices"], struct.pack("<I", 60_000)), "vertex that does not exist")
        self.refuse(write(prim["attributes"]["POSITION"], struct.pack("<f", float("nan"))), "not a number")

    def test_node_trees_are_checked(self):
        def loop(d):
            d["nodes"] += [{"children": [len(d["nodes"]) + 1]}, {"children": [len(d["nodes"])]}]

        self.refuse_edit("loop", loop)
        self.refuse_edit("more than 20000 nodes", lambda d: d["nodes"].extend([{}] * 20_001))

    def test_small_files_cannot_expand(self):
        self.refuse_edit("too much data", lambda d: d["accessors"].append(
            {"componentType": 5126, "type": "MAT4", "count": 2_000_000_000}))

        def many_copies(d):  # 80 triangles, drawn 30000 times
            mesh = next(n["mesh"] for n in d["nodes"] if "mesh" in n)
            d["meshes"][mesh]["primitives"] *= 3
            d["nodes"] += [{"mesh": mesh}] * 10_000
        self.refuse_edit("2000000 triangles", many_copies)

        def instancing(d):
            d["accessors"].append({"componentType": 5126, "type": "VEC3", "count": 1_000_000})
            node = next(n for n in d["nodes"] if "mesh" in n)
            node["extensions"] = {"EXT_mesh_gpu_instancing": {"attributes": {"TRANSLATION": len(d["accessors"]) - 1}}}
        self.refuse_edit("2000000 triangles", instancing)

        def shape_keys(d):  # every one of them points at the same few vertices
            prim = d["meshes"][0]["primitives"][0]
            d["accessors"][prim["attributes"]["POSITION"]]["count"] = 2000
            prim["targets"] = [{"POSITION": prim["attributes"]["POSITION"]}] * 60_000
        self.refuse_edit("too much data", shape_keys)

        self.refuse_edit("too much data", lambda d: d["bufferViews"].append(
            {"buffer": 0, "byteLength": 4, "extensions": {"EXT_meshopt_compression": {"count": 10 ** 9, "byteStride": 16}}}))

    def test_compression_that_cannot_be_read_is_named(self):
        self.refuse_edit("KHR_draco_mesh_compression",
                         lambda d: d.update(extensionsRequired=["KHR_draco_mesh_compression"]))

    def test_nonsense_is_an_error_message_not_a_crash(self):
        for name, value in (("nodes", 5), ("nodes", [3]), ("accessors", {}), ("extensionsUsed", 7),
                            ("extensionsUsed", [{}]), ("images", [None]), ("bufferViews", "x")):
            with self.subTest(name=name, value=value):
                self.refuse_edit("input GLB|glTF", lambda d: d.update({name: value}))
        self.refuse(join(b'{"asset":' + b"[" * 200_000), "glTF")
        self.refuse(join(b"[]"), "glTF")

    def test_image_sizes_are_read_from_the_header(self):
        for kind, options in (("PNG", {}), ("JPEG", {}), ("JPEG", {"progressive": True}),
                              ("WEBP", {}), ("WEBP", {"lossless": True}), ("WEBP", {"exif": b"Exif\0\0" + b"x" * 20})):
            with self.subTest(kind=kind, **options):
                self.assertEqual(_image_size(picture(kind, (300, 170), **options)), (300, 170))

    def test_images_are_limited(self):
        doc, body = split(PLAIN)

        def with_image(data: bytes, inline: bool) -> bytes:
            new = json.loads(json.dumps(doc))
            if inline:
                new["images"] = [{"uri": "data:image/png;base64," + base64.b64encode(data).decode()}]
                return join(new, body)
            new["bufferViews"].append({"buffer": 0, "byteOffset": len(body), "byteLength": len(data)})
            new["images"] = [{"bufferView": len(new["bufferViews"]) - 1, "mimeType": "image/png"}]
            new["buffers"][0]["byteLength"] = len(body) + len(data)
            return join(new, body + data)

        huge = picture("PNG", (40, 30))[:16] + struct.pack(">II", 60_000, 60_000) + b"\0" * 40
        for inline in (True, False):
            with self.subTest(inline=inline):
                checked_glb(with_image(picture("PNG"), inline))
                self.refuse(with_image(huge, inline), "60000 x 60000")
                self.refuse(with_image(b"garbage" * 10, inline), "not a readable")

    def test_an_image_cannot_hide_in_a_second_buffer(self):
        # Blender would read it there, and this check would look in the first.
        doc, body = split(PLAIN)
        doc["buffers"].append({"byteLength": 4, "uri": "data:;base64,YWJjZA=="})
        doc["bufferViews"].append({"buffer": 1, "byteLength": 4})
        doc["images"] = [{"bufferView": len(doc["bufferViews"]) - 1, "mimeType": "image/png"}]
        self.refuse(join(doc, body), "outside its binary chunk")

    def test_data_addresses_that_blender_opens_as_paths_are_refused(self):
        # Blender only decodes ";base64,". The rest it opens as a path, and
        # "data:x/../../name" is "../name".
        png = base64.b64encode(picture("PNG", (4, 4))[:33]).decode()
        image = "data:image/png," + png + "/.." * (png.count("/") + 2) + "/../secret.txt"
        for field, uri in (
            ("images", image),
            ("buffers", "data:base64," + "A" * 200 + "/../../secret.txt"),
            ("buffers", "data:,abcd"),
            ("buffers", "data:;base64,AAAA/../../secret.txt"),
            ("buffers", "data:x/../../secret.txt?;base64,AAAA"),
            ("images", None),
        ):
            with self.subTest(uri=uri):
                self.refuse_edit("not plain base64",
                                 lambda d: d.setdefault(field, []).append({"uri": uri, "byteLength": 24}))

    def _with_images(self, data: bytes, count: int) -> bytes:
        doc, body = split(PLAIN)
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(body), "byteLength": len(data)})
        doc["images"] = [{"bufferView": len(doc["bufferViews"]) - 1, "mimeType": "image/png"}] * count
        doc["buffers"][0]["byteLength"] = len(body) + len(data)
        return join(doc, body + data)

    def test_many_images_cannot_share_one_large_piece(self):
        dot = picture("PNG", (1, 1))
        self.refuse(self._with_images(dot, 1001), "more than 1000 images")
        self.refuse(self._with_images(dot + b"\0" * 3_000_000, 100), "too much image data")

    def test_all_images_together_have_a_pixel_limit(self):
        large = picture("PNG")[:16] + struct.pack(">II", 8192, 8192) + b"\0" * 40
        checked_glb(self._with_images(large, 4))
        self.refuse(self._with_images(large, 5), "too many image pixels")

    def test_a_jpeg_header_is_not_searched_for_ever(self):
        steps = 0

        class Counted(bytes):
            def __getitem__(self, key):
                nonlocal steps
                steps += 1
                return super().__getitem__(key)

        with self.assertRaisesRegex(InvalidMeshError, "not a readable"):
            _image_size(Counted(b"\xff\xd8" + b"\xff" * 1_000_000))
        self.assertLess(steps, 10_000)
        filled = picture("JPEG")
        self.assertEqual(_image_size(filled[:2] + b"\xff" * 20 + filled[2:]), (40, 30))

    def test_meshes_in_a_long_chain_are_refused(self):
        def chain(length):
            def edit(d):
                mesh = next(n["mesh"] for n in d["nodes"] if "mesh" in n)
                d["nodes"] = [{"mesh": mesh, "children": [i + 1]} for i in range(length - 1)] + [{"mesh": mesh}]
                d["scenes"] = [{"nodes": [0]}]
            return edit

        self.refuse_edit("deeply nested", chain(1500))
        doc, body = split(PLAIN)
        chain(100)(doc)
        checked_glb(join(doc, body))

    def test_the_json_part_has_a_size_limit(self):
        with mock.patch.object(mesh_check, "MAX_JSON_BYTES", 100):
            self.refuse(PLAIN, "JSON part of the input GLB is too large")

    def test_animations_cannot_expand(self):
        def edit(d):
            d["accessors"].append({"componentType": 5121, "type": "SCALAR", "count": 60_000_000})
            d["animations"] = [{"samplers": [{"output": len(d["accessors"]) - 1}] * 2}]
        self.refuse_edit("too much data", edit)

    def test_the_decoded_file_is_checked_again(self):
        doc, body = split(PLAIN)
        doc["nodes"] += [{}] * 20_001
        with mock.patch.object(mesh_check, "decode_if_meshopt", return_value=(join(doc, body), ".glb")):
            self.refuse(PLAIN, "more than 20000 nodes")

    @unittest.skipUnless(shutil.which(gltf_meshopt.GLTFPACK_BIN), "gltfpack is not installed")
    def test_a_compressed_file_comes_out_plain(self):
        import subprocess
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp:
            source, packed = Path(tmp) / "a.glb", Path(tmp) / "b.glb"
            source.write_bytes(PLAIN)
            subprocess.run([gltf_meshopt.GLTFPACK_BIN, "-i", source, "-o", packed, "-cc"], check=True,
                           capture_output=True)
            data = packed.read_bytes()
        self.assertIn(b"EXT_meshopt_compression", data)
        self.assertNotIn(b"EXT_meshopt_compression", checked_glb(data))


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
