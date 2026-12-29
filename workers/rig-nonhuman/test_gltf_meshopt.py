"""Tests for gltf_meshopt.py: python test_gltf_meshopt.py

The decoding part needs gltfpack on PATH or in GLTFPACK_BIN. Without it, that
part is skipped and the test checks the error a caller gets instead.
"""

from __future__ import annotations

import io
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import trimesh  # noqa: E402

import gltf_meshopt  # noqa: E402

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


plain_glb = trimesh.Scene({"a": trimesh.creation.icosphere(subdivisions=2)}).export(file_type="glb")

# ── document parsing ────────────────────────────────────────────────────────────

doc = gltf_meshopt.gltf_document(plain_glb, ".glb")
check("a glb's json chunk parses", isinstance(doc, dict) and "asset" in doc, str(type(doc)))
check(
    "a gltf json payload parses",
    isinstance(gltf_meshopt.gltf_document(b'{"asset":{"version":"2.0"}}', ".gltf"), dict),
)
for payload, suffix, label in (
    (b"ply\nformat ascii 1.0\n", ".ply", "a ply"),
    (b"not json at all", ".gltf", "malformed gltf json"),
    (b"glTF" + b"\x00" * 4, ".glb", "a truncated glb"),
    (b"solid mesh\n", ".stl", "an stl"),
):
    check(f"{label} yields no gltf document", gltf_meshopt.gltf_document(payload, suffix) is None)

# ── extension detection ─────────────────────────────────────────────────────────

check("a plain glb needs no decode", not gltf_meshopt.uses_meshopt(doc))
check("an empty document needs no decode", not gltf_meshopt.uses_meshopt(None))
for declared in ("extensionsRequired", "extensionsUsed"):
    check(
        f"{declared} announcing {gltf_meshopt.MESHOPT_EXTENSION} needs a decode",
        gltf_meshopt.uses_meshopt({declared: [gltf_meshopt.MESHOPT_EXTENSION]}),
    )
check(
    "an unrelated extension needs no decode",
    not gltf_meshopt.uses_meshopt({"extensionsUsed": ["KHR_materials_unlit"]}),
)
check(
    "an uncompressed payload passes through decode_if_meshopt untouched",
    gltf_meshopt.decode_if_meshopt(plain_glb, ".glb") == (plain_glb, ".glb"),
)

# ── the real decode ─────────────────────────────────────────────────────────────

if shutil.which(gltf_meshopt.GLTFPACK_BIN):
    with tempfile.TemporaryDirectory() as packdir:
        raw = Path(packdir) / "raw.glb"
        packed = Path(packdir) / "packed.glb"
        raw.write_bytes(plain_glb)
        subprocess.run(
            [gltf_meshopt.GLTFPACK_BIN, "-i", str(raw), "-o", str(packed), "-cc"],
            capture_output=True,
            check=True,
            timeout=gltf_meshopt.GLTFPACK_TIMEOUT_S,
        )
        packed_bytes = packed.read_bytes()

    check(
        "a gltfpack-compressed glb is detected",
        gltf_meshopt.uses_meshopt(gltf_meshopt.gltf_document(packed_bytes, ".glb")),
    )

    # The reason this module exists.
    try:
        trimesh.load(io.BytesIO(packed_bytes), file_type="glb", force="mesh", process=False)
        raw_load_failed = False
    except Exception:  # noqa: BLE001: the exact trimesh error is not the contract
        raw_load_failed = True
    check("trimesh alone cannot read a meshopt glb", raw_load_failed)

    decoded, suffix = gltf_meshopt.decode_if_meshopt(packed_bytes, ".glb")
    check("the decode returns a glb", suffix == ".glb" and decoded[:4] == b"glTF", suffix)
    check("the decode is not a passthrough", decoded != packed_bytes)
    check(
        "the decoded asset no longer declares the extension",
        not gltf_meshopt.uses_meshopt(gltf_meshopt.gltf_document(decoded, ".glb")),
    )

    mesh = trimesh.load(io.BytesIO(decoded), file_type="glb", force="mesh", process=False)
    check(
        "the decoded asset loads as real geometry",
        len(mesh.faces) > 0 and len(mesh.vertices) > 0,
        f"faces={len(mesh.faces)}",
    )
    source = trimesh.load(io.BytesIO(plain_glb), file_type="glb", force="mesh", process=False)
    check(
        "the decoded geometry matches the source face count",
        len(mesh.faces) == len(source.faces),
        f"{len(mesh.faces)} vs {len(source.faces)}",
    )
else:
    original_bin = gltf_meshopt.GLTFPACK_BIN
    try:
        gltf_meshopt.GLTFPACK_BIN = "gltfpack-not-installed"
        gltf_meshopt.transcode_meshopt(plain_glb, ".glb")
        check("a missing gltfpack is a readable error", False, "no ValueError raised")
    except ValueError as exc:
        check(
            "a missing gltfpack is a readable error",
            gltf_meshopt.MESHOPT_EXTENSION in str(exc),
            str(exc),
        )
    finally:
        gltf_meshopt.GLTFPACK_BIN = original_bin

# ── external references are refused before gltfpack ever runs ─────────────────────
#
# gltfpack opens the paths in buffers[].uri and images[].uri, so a file could
# name one of this machine's files and get it back in the result. "gltfpack" does
# not exist here, so these checks show that the refusal comes first.

import json as _json

_original_bin = gltf_meshopt.GLTFPACK_BIN
gltf_meshopt.GLTFPACK_BIN = "gltfpack-not-installed"


def _hostile(uri_field: str, uri: str, suffix: str) -> bytes:
    doc = {
        "asset": {"version": "2.0"},
        "extensionsUsed": [gltf_meshopt.MESHOPT_EXTENSION],
        "buffers": [{"byteLength": 16}],
        "images": [],
    }
    doc[uri_field] = [{"uri": uri, "byteLength": 16}]
    raw = _json.dumps(doc).encode()
    if suffix == ".gltf":
        return raw
    raw += b" " * (-len(raw) % 4)
    return b"glTF" + (2).to_bytes(4, "little") + (28 + len(raw)).to_bytes(4, "little") + len(raw).to_bytes(4, "little") + b"JSON" + raw


for field, uri in (("buffers", "../../etc/passwd"), ("buffers", "/etc/passwd"), ("buffers", "file:///etc/passwd"), ("images", "../secret.png"), ("buffers", "http://169.254.169.254/x")):
    for suffix in (".gltf", ".glb"):
        label = f"{suffix} with {field}[].uri {uri!r}"
        try:
            gltf_meshopt.transcode_meshopt(_hostile(field, uri, suffix), suffix)
            check(f"{label} is refused", False, "no ValueError raised")
        except ValueError as exc:
            check(f"{label} is refused", "external" in str(exc), str(exc))

_data_ok = {
    "asset": {"version": "2.0"},
    "extensionsUsed": [gltf_meshopt.MESHOPT_EXTENSION],
    "buffers": [{"uri": "data:application/octet-stream;base64,AAAA", "byteLength": 3}],
}
check("data: URIs are not external references", gltf_meshopt.external_references(_data_ok) == [])
check("a uri-less GLB buffer is not an external reference", gltf_meshopt.external_references({"buffers": [{"byteLength": 4}]}) == [])
gltf_meshopt.GLTFPACK_BIN = _original_bin


def _raw_glb(text: bytes) -> bytes:
    text += b" " * (-len(text) % 4)
    return (b"glTF" + (2).to_bytes(4, "little") + (20 + len(text)).to_bytes(4, "little")
            + len(text).to_bytes(4, "little") + b"JSON" + text)


# Python keeps the last of two equal keys; gltfpack may read the first.
for label, text in (
    ("a repeated uri", b'{"buffers":[{"uri":"../../etc/passwd","uri":"data:,"}]}'),
    ("a repeated buffers list", b'{"buffers":[{"uri":"../../etc/passwd"}],"buffers":[{"byteLength":4}]}'),
    ("an escaped uri key", b'{"images":[{"uri":"../../etc/passwd","ur\\u0069":"data:,"}]}'),
):
    check(f"{label} does not carry a path to the decoder", b"passwd" not in gltf_meshopt.self_contained(_raw_glb(text)))

with tempfile.TemporaryDirectory() as tmp:
    fake = Path(tmp) / "gltfpack"
    fake.write_text('#!/bin/sh\nenv > "$4"\n')
    fake.chmod(0o755)
    os.environ["API_KEY"] = "secret-for-this-test"
    try:
        gltf_meshopt.GLTFPACK_BIN = str(fake)
        seen = gltf_meshopt.transcode_meshopt(plain_glb)
    finally:
        gltf_meshopt.GLTFPACK_BIN = _original_bin
        del os.environ["API_KEY"]
check("the decoder does not get the service's settings", b"PATH=" in seen and b"secret-for-this-test" not in seen)

print(f"\n{PASS} checks passed")
