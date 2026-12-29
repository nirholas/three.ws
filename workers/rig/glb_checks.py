"""Checks on a caller's GLB before anything heavy reads it.

A small file can describe a huge or impossible model: thousands of parts that
share one block of vertices, node loops, data outside the file, or paths to
other files on this machine. check_glb() refuses all of that with a message
the caller can act on, and geometry_only() makes a plain copy, without
pictures or materials, for the code that only needs the shape.

Needs numpy and the standard library.
"""

from __future__ import annotations

import json
import os
import struct

import numpy as np

from gltf_meshopt import external_references

MAX_VERTICES = int(os.environ.get("MAX_VERTICES", "500000"))
MAX_TRIANGLES = 4 * MAX_VERTICES
MAX_JSON_BYTES = 8 * 1024 * 1024
MAX_NODES = 10_000
# Each part can get 52 morph targets, however few vertices it has.
MAX_PARTS = 1_000
# World coordinates past this are no model, and overflow further on.
MAX_COORDINATE = 1e6

_COMPONENT_BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
_FLOAT = 5126
_INDEX_TYPES = {5121: "<u1", 5123: "<u2", 5125: "<u4"}
_LISTS = (
    "accessors", "animations", "bufferViews", "buffers", "cameras", "images", "materials",
    "meshes", "nodes", "samplers", "scenes", "skins", "textures",
)
# Extensions that move or hide the geometry itself. Material extensions pass
# through untouched.
_UNSUPPORTED = ("KHR_draco_mesh_compression", "EXT_mesh_gpu_instancing")


class InvalidMeshError(ValueError):
    """The caller's mesh cannot be rigged.

    The message describes only what the caller sent, so it is safe to return
    as it is. Any other error is a fault of ours and is reported without detail.
    """


def split_glb(data: bytes) -> tuple[dict, bytes]:
    """The JSON document and the binary chunk of a GLB.

    Anything after those two is refused: a second JSON chunk would be ignored
    here and used by pygltflib, which keeps the last one."""
    if len(data) < 12 or data[:4] != b"glTF":
        raise InvalidMeshError(
            "input is not a binary glTF: expected a .glb starting with the 'glTF' magic header"
        )
    if len(data) < 20 or data[16:20] != b"JSON":
        raise InvalidMeshError("input GLB is damaged: it has no JSON chunk")
    size = struct.unpack_from("<I", data, 12)[0]
    if size > MAX_JSON_BYTES:
        raise InvalidMeshError(f"input GLB has more than {MAX_JSON_BYTES} bytes of JSON")
    end = 20 + size
    if end > len(data):
        raise InvalidMeshError("input GLB is cut off")
    try:
        doc = json.loads(data[20:end])
    except (ValueError, RecursionError) as exc:
        raise InvalidMeshError("input GLB is damaged: its JSON cannot be read") from exc
    if not isinstance(doc, dict):
        raise InvalidMeshError("input GLB is damaged: its JSON is not an object")
    total = struct.unpack_from("<I", data, 8)[0]
    if not end <= total <= len(data):
        raise InvalidMeshError("input GLB is cut off")
    body = b""
    if total >= end + 8 and data[end + 4:end + 8] == b"BIN\0":
        start = end + 8
        end = start + struct.unpack_from("<I", data, end)[0]
        if end > total:
            raise InvalidMeshError("input GLB is cut off")
        body = data[start:end]
    if end != total:
        raise InvalidMeshError("input GLB has more than one JSON chunk followed by one binary chunk")
    return doc, body


def join_glb(doc: dict, body: bytes) -> bytes:
    text = json.dumps(doc, separators=(",", ":")).encode("ascii")
    text += b" " * (-len(text) % 4)
    body += b"\0" * (-len(body) % 4)
    chunks = struct.pack("<I", len(text)) + b"JSON" + text
    if body:
        chunks += struct.pack("<I", len(body)) + b"BIN\0" + body
    return b"glTF" + struct.pack("<II", 2, 12 + len(chunks)) + chunks


def _item(doc: dict, kind: str, index) -> dict:
    items = doc.get(kind) or []
    if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(items):
        raise InvalidMeshError(f"input GLB refers to a missing entry in {kind}")
    return items[index]


def _whole(value, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise InvalidMeshError("input GLB is malformed")
    return value


def _check_accessor(doc: dict, body: bytes, index, what: str, types, components) -> tuple:
    """(count, byte offset, stride, bytes per element), once it is known to
    lie inside the file."""
    acc = _item(doc, "accessors", index)
    if acc.get("sparse") is not None or acc.get("bufferView") is None:
        raise InvalidMeshError(f"input GLB stores {what} as sparse data, which is not supported")
    if acc.get("type") not in types or acc.get("componentType") not in components:
        raise InvalidMeshError(
            f"input GLB stores {what} in an unsupported number format; export it without quantization"
        )
    view = _item(doc, "bufferViews", acc["bufferView"])
    if _whole(view.get("buffer", 0)) != 0:
        raise InvalidMeshError("input GLB keeps geometry outside its own binary chunk")
    count = _whole(acc.get("count"), 1)
    width = _COMPONENT_BYTES[acc["componentType"]] * _COMPONENTS[acc["type"]]
    stride = _whole(view.get("byteStride") or width, width)
    start, offset = _whole(view.get("byteOffset") or 0), _whole(acc.get("byteOffset") or 0)
    length = _whole(view.get("byteLength"))
    if offset + stride * (count - 1) + width > length or start + length > len(body):
        raise InvalidMeshError(f"input GLB is damaged: {what} lies outside the file")
    return count, start + offset, stride, width


def _values(body: bytes, place: tuple, dtype: str) -> np.ndarray:
    """The numbers at a place that _check_accessor() returned."""
    count, base, stride, width = place
    raw = np.frombuffer(body, np.uint8, stride * (count - 1) + width, base)
    rows = np.lib.stride_tricks.as_strided(raw, (count, width), (stride, 1))
    return rows.copy().view(dtype)


def _check_positions(doc: dict, body: bytes, index) -> int:
    place = _check_accessor(doc, body, index, "POSITION", ("VEC3",), (_FLOAT,))
    if not np.isfinite(_values(body, place, "<f4")).all():
        raise InvalidMeshError("input GLB has vertex positions that are not finite numbers")
    return place[0]


def _check_indices(doc: dict, body: bytes, index, vertices: int) -> int:
    place = _check_accessor(doc, body, index, "indices", ("SCALAR",), _INDEX_TYPES)
    if _values(body, place, _INDEX_TYPES[doc["accessors"][index]["componentType"]]).max() >= vertices:
        raise InvalidMeshError("input GLB is damaged: a triangle uses a vertex that does not exist")
    return place[0]


def _check_transform(node: dict) -> None:
    if node.get("matrix") is not None and any(
            node.get(key) is not None for key in ("translation", "rotation", "scale")):
        # glTF forbids it, and readers disagree on what it means.
        raise InvalidMeshError("input GLB is damaged: a node has a matrix and also a translation, rotation or scale")
    for key, length in (("matrix", 16), ("translation", 3), ("rotation", 4), ("scale", 3)):
        values = node.get(key)
        if values is None:
            continue
        # Nested, these can still grow too large; validate_input_mesh() checks the result.
        if len(values) != length or not all(abs(v) < 1e6 for v in values):
            raise InvalidMeshError(f"input GLB is damaged: a node has an impossible {key}")


def _check_nodes(doc: dict) -> dict[int, int]:
    """How often each mesh is drawn, once the node tree is known to be a tree."""
    nodes = doc.get("nodes") or []
    if len(nodes) > MAX_NODES:
        raise InvalidMeshError(f"input GLB has more than {MAX_NODES} nodes")
    parent: dict[int, int] = {}
    draws: dict[int, int] = {}
    for i, node in enumerate(nodes):
        _check_transform(node)
        for child in node.get("children") or []:
            _item(doc, "nodes", child)
            if child in parent:
                raise InvalidMeshError("input GLB is damaged: a node has two parents")
            parent[child] = i
        if node.get("mesh") is not None:
            _item(doc, "meshes", node["mesh"])
            draws[node["mesh"]] = draws.get(node["mesh"], 0) + 1
    # With one parent each, every node is reachable from a root unless there is a loop.
    todo = [i for i in range(len(nodes)) if i not in parent]
    seen = 0
    while todo:
        seen += 1
        todo.extend(nodes[todo.pop()].get("children") or [])
    if seen != len(nodes):
        raise InvalidMeshError("input GLB is damaged: its nodes form a loop")
    return draws


def _check(doc: dict, body: bytes) -> None:
    for kind in _LISTS:
        items = doc.get(kind, [])
        if not isinstance(items, list) or not all(isinstance(x, dict) for x in items):
            raise InvalidMeshError(f"input GLB is malformed: {kind} is not a list of objects")
    if external_references(doc):
        raise InvalidMeshError("input GLB refers to other files; pack everything into the .glb")
    named = set(doc.get("extensionsRequired") or []) | set(doc.get("extensionsUsed") or [])
    for extension in _UNSUPPORTED:
        if extension in named:
            raise InvalidMeshError(f"input GLB uses {extension}, which is not supported")
    if doc.get("scenes"):
        _item(doc, "scenes", doc.get("scene") or 0)

    draws = _check_nodes(doc)
    checked: dict[int, int] = {}
    vertices = triangles = parts = 0
    for mi, mesh in enumerate(doc.get("meshes") or []):
        times = max(draws.get(mi, 0), 1)
        parts += len(mesh.get("primitives") or []) * times
        if parts > MAX_PARTS:
            raise InvalidMeshError(f"input GLB has more than {MAX_PARTS} parts; join some of them first")
        for prim in mesh.get("primitives") or []:
            if prim.get("mode") is not None and _whole(prim["mode"]) > 6:
                raise InvalidMeshError("input GLB is damaged: a part has an unknown mode")
            attributes = prim.get("attributes") or {}
            if attributes.get("POSITION") is None:
                continue
            index = _whole(attributes["POSITION"])
            if index not in checked:
                checked[index] = _check_positions(doc, body, index)
            count = corners = checked[index]
            for name, kind in (("NORMAL", "VEC3"), ("TANGENT", "VEC4")):
                if attributes.get(name) is not None:
                    n = _check_accessor(doc, body, attributes[name], name, (kind,), (_FLOAT,))[0]
                    if n != count:
                        raise InvalidMeshError(f"input GLB is damaged: {name} and POSITION differ in length")
            if prim.get("indices") is not None:
                corners = _check_indices(doc, body, prim["indices"], count)
            vertices += count * times
            triangles += corners // 3 * times
            if vertices > MAX_VERTICES:
                raise InvalidMeshError(f"input GLB has more than {MAX_VERTICES} vertices; simplify it first")
            if triangles > MAX_TRIANGLES:
                raise InvalidMeshError(f"input GLB has more than {MAX_TRIANGLES} triangles; simplify it first")


def check_glb(data: bytes) -> tuple[dict, bytes]:
    """Raise InvalidMeshError unless the file is self-contained, consistent
    and of a sane size. Returns split_glb()'s parts."""
    doc, body = split_glb(data)
    try:
        _check(doc, body)
    except InvalidMeshError:
        raise
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError) as exc:
        raise InvalidMeshError("input GLB is malformed") from exc
    return doc, body


def geometry_only(doc: dict, body: bytes) -> bytes:
    """A GLB with the same nodes and triangles and nothing else, so a loader
    never sees a caller's pictures or any data that was not checked."""
    accessors, views = [], []
    renumbered: dict[int, int] = {}

    def keep(index: int) -> int:
        if index not in renumbered:
            acc = doc["accessors"][index]
            views.append(doc["bufferViews"][acc["bufferView"]])
            wanted = ("byteOffset", "componentType", "count", "type")
            accessors.append({**{k: acc[k] for k in wanted if acc.get(k) is not None},
                              "bufferView": len(views) - 1})
            renumbered[index] = len(accessors) - 1
        return renumbered[index]

    meshes = []
    for mesh in doc.get("meshes") or []:
        prims = []
        for prim in mesh.get("primitives") or []:
            position = (prim.get("attributes") or {}).get("POSITION")
            if position is None:
                continue
            plain = {"attributes": {"POSITION": keep(position)}, "mode": prim.get("mode", 4)}
            if prim.get("indices") is not None:
                plain["indices"] = keep(prim["indices"])
            prims.append(plain)
        meshes.append({"primitives": prims})

    node_keys = ("children", "mesh", "matrix", "translation", "rotation", "scale")
    nodes = [{k: n[k] for k in node_keys if n.get(k) is not None} for n in doc.get("nodes") or []]
    # The rigged file draws every mesh, so meshes that no node places count too.
    placed = {n["mesh"] for n in nodes if "mesh" in n}
    children = {c for n in nodes for c in n.get("children") or []}
    nodes += [{"mesh": i} for i in range(len(meshes)) if i not in placed]
    out = {
        "asset": {"version": "2.0"},
        "buffers": [{"byteLength": len(body)}],
        "bufferViews": views,
        "accessors": accessors,
        "meshes": meshes,
        "nodes": nodes,
        "scene": 0,
        "scenes": [{"nodes": [i for i in range(len(nodes)) if i not in children]}],
    }
    return join_glb(out, body)
