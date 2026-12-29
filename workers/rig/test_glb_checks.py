"""Hostile and broken files are refused with a reason: python test_glb_checks.py"""

import json
import struct
import sys

import glb_checks
from fixtures import textured_avatar_glb
from glb_checks import MAX_NODES, MAX_PARTS, InvalidMeshError, check_glb, geometry_only, join_glb, split_glb
from rig_glb import validate_input_mesh

GOOD, _ = textured_avatar_glb()
PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def refused(name: str, change, expected: str) -> None:
    """change(doc, body) edits the good file, and may return a new body."""
    doc, body = split_glb(GOOD)
    body = change(doc, body) or body
    try:
        validate_input_mesh(join_glb(doc, body))
    except InvalidMeshError as exc:
        check(f"{name} is refused", expected in str(exc), str(exc))
    else:
        check(f"{name} is refused", False, "it was accepted")


def position(doc) -> dict:
    return doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]]


check("a good file passes", len(validate_input_mesh(GOOD).faces) > 0)
plain, _ = split_glb(geometry_only(*check_glb(GOOD)))
check("the plain copy has no pictures or materials", not {"images", "textures", "materials"} & set(plain))


def many_draws(doc, body):
    doc["nodes"] += [{"mesh": 0}] * 9000


def shared_primitives(doc, body):
    doc["meshes"][0]["primitives"] *= 9000


def loop(doc, body):
    doc["nodes"] += [{"children": [len(doc["nodes"]) + 1]}, {"children": [len(doc["nodes"])]}]


def two_parents(doc, body):
    doc["nodes"] += [{"children": [len(doc["nodes"]) + 2]}, {"children": [len(doc["nodes"]) + 2]}, {}]


def not_finite(doc, body):
    view = doc["bufferViews"][position(doc)["bufferView"]]
    at = view.get("byteOffset", 0) + position(doc).get("byteOffset", 0)
    return body[:at] + struct.pack("<f", float("nan")) + body[at + 4:]


def index_past_the_end(doc, body):
    acc = doc["accessors"][doc["meshes"][0]["primitives"][0]["indices"]]
    at = doc["bufferViews"][acc["bufferView"]].get("byteOffset", 0) + acc.get("byteOffset", 0)
    # The smallest index that is wrong.
    index = struct.pack({5121: "<B", 5123: "<H", 5125: "<I"}[acc["componentType"]], position(doc)["count"])
    return body[:at] + index + body[at + len(index):]


def nested_scales(doc, body):
    first = len(doc["nodes"])
    doc["nodes"] += [{"scale": [9e5] * 3, "children": [first + i + 1]} for i in range(7)]
    doc["nodes"].append({"scale": [9e5] * 3, "children": doc["scenes"][0]["nodes"]})
    doc["scenes"][0]["nodes"] = [first]


def short_normals(doc, body):
    doc["accessors"].append({**position(doc), "count": position(doc)["count"] - 1})
    doc["meshes"][0]["primitives"][0]["attributes"]["NORMAL"] = len(doc["accessors"]) - 1


def limited(name: str, change, expected: str, **limits) -> None:
    """refused(), with lower limits."""
    before = {k: getattr(glb_checks, k) for k in limits}
    vars(glb_checks).update(limits)
    refused(name, change, expected)
    vars(glb_checks).update(before)


refused("one mesh drawn 9000 times", many_draws, f"more than {MAX_PARTS} parts")
refused("9000 parts sharing their vertices", shared_primitives, f"more than {MAX_PARTS} parts")
vertices = sum(split_glb(GOOD)[0]["accessors"][p["attributes"]["POSITION"]]["count"]
               for m in split_glb(GOOD)[0]["meshes"] for p in m["primitives"])
limited("one vertex too many", lambda d, b: None, "vertices", MAX_VERTICES=vertices - 1)
limited("a mesh drawn twice counts twice, so it", lambda d, b: d["nodes"].append({"mesh": 0}), "vertices",
        MAX_VERTICES=vertices)
limited("one triangle too many", lambda d, b: None, "triangles", MAX_TRIANGLES=len(validate_input_mesh(GOOD).faces) - 1)
refused("more nodes than the limit", lambda d, b: d["nodes"].extend([{}] * MAX_NODES), "nodes")
refused("an index past the last vertex", index_past_the_end, "does not exist")
refused("nested scales that overflow", nested_scales, "too far")
refused("a matrix next to a translation", lambda d, b: d["nodes"][0].update(
    matrix=[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], translation=[0, 5, 0]), "a matrix and also")
refused("normals that do not match the vertices", short_normals, "NORMAL and POSITION differ")
refused("a number for the materials", lambda d, b: d.update(materials=5), "materials is not a list")
refused("no value for the skins", lambda d, b: d.update(skins=None), "skins is not a list")
refused("a text mode", lambda d, b: d["meshes"][0]["primitives"][0].update(mode="x"), "malformed")
refused("an unknown mode", lambda d, b: d["meshes"][0]["primitives"][0].update(mode=7), "unknown mode")
refused("a node loop", loop, "loop")
refused("a node with two parents", two_parents, "two parents")
refused("a NaN position", not_finite, "finite")
refused("an endless scale", lambda d, b: d["nodes"][0].update(scale=[float("inf")] * 3), "impossible scale")
refused("a NaN matrix", lambda d, b: d["nodes"][0].update(matrix=[float("nan")] * 16), "impossible matrix")
refused("a short translation", lambda d, b: d["nodes"][0].update(translation=[1, 2]), "impossible translation")
refused("a count past the end of the file", lambda d, b: position(d).update(count=10**9), "outside the file")
refused("a view past the end of the file", lambda d, b: d["bufferViews"][position(d)["bufferView"]].update(
    byteOffset=len(b)), "outside the file")
refused("a sparse position", lambda d, b: position(d).update(sparse={"count": 1}), "sparse")
refused("a position without data", lambda d, b: position(d).update(bufferView=None), "sparse")
refused("a quantized position", lambda d, b: position(d).update(componentType=5122), "quantization")
refused("a missing accessor", lambda d, b: d["accessors"].clear(), "missing entry")
refused("a negative index", lambda d, b: d["meshes"][0]["primitives"][0].update(indices=-1), "missing entry")
refused("text where a number belongs", lambda d, b: position(d).update(count="12"), "malformed")
refused("a list where an object belongs", lambda d, b: d.update(nodes=[[]]), "malformed")
refused("a picture path", lambda d, b: d["images"][0].update(uri="../../etc/passwd"), "other files")
refused("Draco compression", lambda d, b: d.update(extensionsUsed=["KHR_draco_mesh_compression"]), "draco")
refused("no meshes at all", lambda d, b: d.update(meshes=[], nodes=[]), "")


def chunks(*parts) -> bytes:
    data = b"".join(struct.pack("<I", len(d)) + kind + d for kind, d in parts)
    return b"glTF" + struct.pack("<II", 2, 12 + len(data)) + data


good_doc, good_body = split_glb(GOOD)
text = json.dumps(good_doc).encode()
text += b" " * (-len(text) % 4)
JSON, BIN = (b"JSON", text), (b"BIN\0", good_body)
check("one JSON and one binary chunk are read", split_glb(chunks(JSON, BIN)) == (good_doc, good_body))

for name, data, expected in (
    ("a second JSON chunk", chunks(JSON, BIN, JSON), "more than one"),
    ("a second JSON and binary chunk", chunks(JSON, BIN, JSON, BIN), "more than one"),
    ("a second binary chunk", chunks(JSON, BIN, BIN), "more than one"),
    ("a binary chunk that comes third", chunks(JSON, JSON, BIN), "more than one"),
    ("a binary chunk longer than the file", chunks(JSON, BIN)[:-4], "cut off"),
    ("a binary chunk longer than the stated size", GOOD[:8] + struct.pack("<I", len(GOOD) - 4) + GOOD[12:], "cut off"),
    ("an HTML page", b"<!doctype html>", "not a binary glTF"),
    ("a file cut off in the JSON", GOOD[:100], "cut off"),
    ("broken JSON", GOOD[:20] + b"x" + GOOD[21:], "cannot be read"),
    ("deeply nested JSON", b"glTF" + struct.pack("<III", 2, 0, 200_000) + b"JSON" + b"[" * 200_000, "cannot be read"),
    ("a huge JSON chunk", b"glTF" + struct.pack("<III", 2, 0, glb_checks.MAX_JSON_BYTES + 1) + b"JSON", "bytes of JSON"),
):
    try:
        check_glb(data)
    except InvalidMeshError as exc:
        check(f"{name} is refused", expected in str(exc), str(exc))
    else:
        check(f"{name} is refused", False)


def bomb(doc, body):
    """Data the rigger never reads, but a general loader would allocate."""
    doc["accessors"].append({"componentType": 5126, "count": 10**12, "type": "MAT4"})


doc, body = split_glb(GOOD)
bomb(doc, body)
check("an unused oversized accessor is never loaded", len(validate_input_mesh(join_glb(doc, body)).faces) > 0)
check("materials survive the check", json.dumps(split_glb(GOOD)[0]["materials"]) != "[]")

print(f"\n{PASS} checks passed")
