"""Checks a caller's GLB before Blender and the models see it.

checked_glb() returns the file rewritten so that every later reader sees the
same document, with meshopt compression removed. It raises InvalidMeshError,
with a message that is safe to show, for a file that cannot be rigged, points to
other files, or would expand to far more data than it holds.
"""

from __future__ import annotations

import base64
import binascii
import io
import logging
import math
import re

import numpy as np
import trimesh

from gltf_meshopt import decode_if_meshopt, gltf_document, self_contained
from skeleton_roots import SkeletonNormalizeError, check_node_tree

log = logging.getLogger("rig-nonhuman.mesh")

MAX_JSON_BYTES = 16 * 1024 * 1024
MAX_NODES = 20_000
MAX_TRIANGLES = 2_000_000
# A few bytes of JSON can declare a huge array, or point many meshes at one.
MAX_ACCESSOR_BYTES = 512 * 1024 * 1024
MAX_VERTEX_VALUES = 100_000_000
MAX_IMAGE_PIXELS = 8192 * 8192
MAX_TOTAL_IMAGE_PIXELS = 4 * MAX_IMAGE_PIXELS
# Many images can name the same large piece of the file, and each is a copy.
MAX_IMAGES = 1000
MAX_TOTAL_IMAGE_BYTES = 256 * 1024 * 1024
# trimesh walks from every mesh node up to the top of the scene.
MAX_PARENT_STEPS = 1_000_000
MAX_JPEG_SEGMENTS = 2000

_COMPONENT_BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
_WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
# Blender opens a data: address without ";base64," as a path, "data:x/../../name"
# included, and other readers disagree on what else counts as base64.
_INLINE_DATA = re.compile(r"data:[A-Za-z0-9_.+/-]*;base64,[A-Za-z0-9+/]*={0,2}")
_UNREADABLE_COMPRESSION = {"KHR_draco_mesh_compression", "KHR_meshopt_compression"}


class InvalidMeshError(ValueError):
    """The caller's file cannot be rigged. The message is safe to return."""


def _count(value) -> int:
    if type(value) is not int or value < 0:
        raise InvalidMeshError("input GLB has a count or index that is not a whole number")
    return value


def _at(document: dict, field: str, index) -> dict:
    items = document.get(field, [])
    if _count(index) >= len(items):
        raise InvalidMeshError(f"input GLB refers to {field}[{index}], which does not exist")
    return items[index]


def _image_size(data: bytes | memoryview) -> tuple[int, int]:
    """Width and height from the header of a PNG, JPEG or WebP. Nothing is decoded."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        kind = data[12:16]
        if kind == b"VP8X":
            return 1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little")
        if kind == b"VP8L":
            bits = int.from_bytes(data[21:25], "little")
            return 1 + (bits & 0x3FFF), 1 + (bits >> 14 & 0x3FFF)
        if kind == b"VP8 ":
            return (int.from_bytes(data[26:28], "little") & 0x3FFF,
                    int.from_bytes(data[28:30], "little") & 0x3FFF)
    if data[:2] == b"\xff\xd8":
        at = 2
        for _ in range(MAX_JPEG_SEGMENTS):
            if at + 9 > len(data) or data[at] != 0xFF:
                break
            marker = data[at + 1]
            if marker == 0xFF:
                at += 1
            elif marker == 0x01 or 0xD0 <= marker <= 0xD7:
                at += 2
            elif 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                return int.from_bytes(data[at + 7:at + 9], "big"), int.from_bytes(data[at + 5:at + 7], "big")
            else:
                at += 2 + int.from_bytes(data[at + 2:at + 4], "big")
    raise InvalidMeshError("input GLB has an image that is not a readable PNG, JPEG or WebP")


def _check_inline_data(document: dict) -> None:
    for field in ("buffers", "images"):
        for entry in document.get(field, []):
            if "uri" in entry and not (isinstance(entry["uri"], str) and _INLINE_DATA.fullmatch(entry["uri"])):
                raise InvalidMeshError(f"input GLB has data in {field} that is not plain base64")


def _check_images(document: dict, binary: memoryview) -> None:
    if len(document.get("images", [])) > MAX_IMAGES:
        raise InvalidMeshError(f"input GLB has more than {MAX_IMAGES} images")
    total = size = 0
    for image in document.get("images", []):
        if "uri" in image:
            try:
                data = base64.b64decode(image["uri"].partition(",")[2])
            except (binascii.Error, ValueError) as exc:
                raise InvalidMeshError("input GLB has an image that is not valid base64") from exc
        elif "bufferView" in image:
            view = _at(document, "bufferViews", image["bufferView"])
            if view.get("buffer") != 0 or "uri" in _at(document, "buffers", 0):
                raise InvalidMeshError("input GLB keeps an image outside its binary chunk")
            start = _count(view.get("byteOffset", 0))
            data = binary[start:start + _count(view.get("byteLength", 0))]
        else:
            continue
        size += len(data)
        if size > MAX_TOTAL_IMAGE_BYTES:
            raise InvalidMeshError("input GLB expands to too much image data")
        width, height = _image_size(data)
        total += width * height
        if width * height > MAX_IMAGE_PIXELS or total > MAX_TOTAL_IMAGE_PIXELS:
            raise InvalidMeshError(f"input GLB has too many image pixels; the last image is {width} x {height}")


def _instances(document: dict, node: dict) -> int:
    ext = (node.get("extensions") or {}).get("EXT_mesh_gpu_instancing")
    if not ext:
        return 1
    return max((_count(_at(document, "accessors", i).get("count", 0))
                for i in ext.get("attributes", {}).values()), default=1)


def _parent_steps(document: dict) -> int:
    """Steps from each node with a mesh to the top. The nodes must be a tree."""
    nodes = document.get("nodes", [])
    below = {child for node in nodes for child in node.get("children", [])}
    stack = [(i, 1) for i in range(len(nodes)) if i not in below]
    steps = 0
    while stack:
        i, depth = stack.pop()
        if "mesh" in nodes[i]:
            steps += depth
        stack.extend((child, depth + 1) for child in nodes[i].get("children", []))
    return steps


def _check_document(document: dict, binary: memoryview) -> None:
    _check_inline_data(document)
    compressed = _UNREADABLE_COMPRESSION & set(document.get("extensionsRequired", []))
    if compressed:
        raise InvalidMeshError(f"input GLB uses {sorted(compressed)[0]}; export it without that compression")
    if len(document.get("nodes", [])) > MAX_NODES:
        raise InvalidMeshError(f"input GLB has more than {MAX_NODES} nodes")
    try:
        check_node_tree(document)
    except SkeletonNormalizeError as exc:
        raise InvalidMeshError(f"input GLB is broken: {exc}") from exc
    if _parent_steps(document) > MAX_PARENT_STEPS:
        raise InvalidMeshError("input GLB has too many meshes in deeply nested nodes")

    size = 0
    for accessor in document.get("accessors", []):
        size += (_count(accessor.get("count", 0)) * _WIDTH.get(accessor.get("type"), 16)
                 * _COMPONENT_BYTES.get(accessor.get("componentType"), 4))
    for view in document.get("bufferViews", []):
        ext = (view.get("extensions") or {}).get("EXT_meshopt_compression")
        if ext:
            size += _count(ext.get("count", 0)) * _count(ext.get("byteStride", 0))
    if size > MAX_ACCESSOR_BYTES:
        raise InvalidMeshError("input GLB expands to too much data")

    triangles = values = 0
    for node in document.get("nodes", []):
        if "mesh" not in node:
            continue
        copies = _instances(document, node)
        for prim in _at(document, "meshes", node["mesh"]).get("primitives", []):
            attributes = prim.get("attributes", {})
            if "POSITION" not in attributes:
                continue
            vertices = _count(_at(document, "accessors", attributes["POSITION"]).get("count", 0))
            corners = vertices
            if "indices" in prim:
                corners = _count(_at(document, "accessors", prim["indices"]).get("count", 0))
            streams = len(attributes) + sum(len(target) for target in prim.get("targets", []))
            values += copies * (vertices * streams + corners)
            triangles += copies * (corners // 3 if prim.get("mode", 4) == 4 else corners)
    for animation in document.get("animations", []):
        for sampler in animation.get("samplers", []):
            values += _count(_at(document, "accessors", sampler.get("output")).get("count", 0))
    if triangles > MAX_TRIANGLES:
        raise InvalidMeshError(f"input GLB has more than {MAX_TRIANGLES} triangles; simplify it first")
    if values > MAX_VERTEX_VALUES:
        raise InvalidMeshError("input GLB expands to too much data")
    _check_images(document, binary)


def _check_surface(data: bytes) -> None:
    """There must be triangles with an area, and no index past the vertices."""
    try:
        # Textures play no part here, so they are not decoded.
        scene = trimesh.load_scene(io.BytesIO(data), file_type="glb", process=False, skip_materials=True)
        placed = [scene.graph[name] for name in scene.graph.nodes_geometry]
    except MemoryError:
        raise
    except Exception as exc:  # trimesh raises many types for a damaged file
        log.warning("input GLB failed to parse: %s", type(exc).__name__)
        raise InvalidMeshError("input GLB could not be parsed as a mesh") from exc
    faces_seen, area = 0, 0.0
    for matrix, name in placed:
        geometry = scene.geometry[name]
        faces = getattr(geometry, "faces", None)
        if faces is None or len(faces) == 0:
            continue
        points = np.asarray(geometry.vertices, dtype=np.float64)
        if faces.min() < 0 or faces.max() >= len(points):
            raise InvalidMeshError("input GLB has a triangle that uses a vertex that does not exist")
        points = trimesh.transform_points(points, matrix)
        if not np.isfinite(points).all():
            raise InvalidMeshError("input GLB has a vertex position that is not a number")
        a, b, c = (points[faces[:, k]] for k in range(3))
        faces_seen += len(faces)
        area += float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()) / 2
    if not faces_seen:
        raise InvalidMeshError(
            "input GLB contains no triangles; rigging needs a surface mesh, "
            "not a point cloud or a curves-only export"
        )
    if not (area > 0.0 and math.isfinite(area)):
        raise InvalidMeshError("input GLB has zero surface area; every triangle is degenerate")


def _binary_chunk(data: bytes) -> memoryview:
    at = 20 + int.from_bytes(data[12:16], "little")
    return memoryview(data)[at + 8:]


def checked_glb(data: bytes) -> bytes:
    """The GLB to rig, or InvalidMeshError. See the top of this file."""
    if len(data) < 20 or data[:4] != b"glTF":
        raise InvalidMeshError(
            "input is not a binary glTF: expected a .glb starting with the 'glTF' magic header"
        )
    if int.from_bytes(data[12:16], "little") > MAX_JSON_BYTES:
        raise InvalidMeshError("the JSON part of the input GLB is too large")
    try:
        # Blender opens the paths it finds in a file, so this runs on every
        # input and not only on compressed ones.
        data = self_contained(data)
        _check_document(gltf_document(data), _binary_chunk(data))
        decoded, _ = decode_if_meshopt(data)
        if decoded is not data:
            data = decoded
            _check_document(gltf_document(data), _binary_chunk(data))
    except InvalidMeshError:
        raise
    except ValueError as exc:  # from gltf_meshopt, which writes messages for callers
        raise InvalidMeshError(str(exc)) from exc
    except (AttributeError, KeyError, IndexError, RecursionError, TypeError) as exc:
        raise InvalidMeshError("input GLB is not valid glTF") from exc
    _check_surface(data)
    return data
