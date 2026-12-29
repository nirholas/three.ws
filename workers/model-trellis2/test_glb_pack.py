"""GLB finishing. The two gltfpack tests run where the binary is installed."""

import io
import json
import shutil

import numpy as np
import pytest
from PIL import Image

import glb_pack

needs_gltfpack = pytest.mark.skipif(shutil.which(glb_pack.GLTFPACK_BIN) is None, reason="gltfpack not installed")


def plane(translucent_rows, size=100):
    alpha = np.full((size, size), 255, dtype=np.uint8)
    alpha[:translucent_rows] = 40
    return alpha


def test_solid_and_empty_textures_stay_opaque():
    assert glb_pack.alpha_mode_for(plane(0)) == "OPAQUE"
    assert glb_pack.alpha_mode_for(np.zeros((0, 0), dtype=np.uint8)) == "OPAQUE"


def test_a_few_stray_pixels_stay_opaque():
    alpha = plane(0)
    alpha[0, :50] = 0
    assert glb_pack.alpha_mode_for(alpha) == "OPAQUE"


def test_translucent_areas_blend():
    assert glb_pack.alpha_mode_for(plane(20)) == "BLEND"


def test_a_mesh_without_a_texture_is_left_alone():
    assert glb_pack.blend_if_translucent(object()) == "OPAQUE"


def test_missing_gltfpack_returns_the_input():
    assert glb_pack.compress(b"glTF1", gltfpack_bin="gltfpack-not-installed") == (b"glTF1", False)


def script(tmp_path, body, mode=0o755):
    path = tmp_path / "gltfpack"
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(mode)
    return str(path)


@pytest.mark.parametrize("body,mode", [("exit 1", 0o755), ("exit 0", 0o755), ("echo junk > $4", 0o755), ("", 0o644)])
def test_a_failing_gltfpack_returns_the_input(tmp_path, body, mode):
    assert glb_pack.compress(b"glTF1", script(tmp_path, body, mode)) == (b"glTF1", False)


def test_gltfpack_has_a_time_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(glb_pack, "GLTFPACK_TIMEOUT_S", 0.2)
    # Without the limit this would succeed.
    slow = script(tmp_path, 'printf glTF > "$4"; exec sleep 3')
    assert glb_pack.compress(b"glTF1", slow) == (b"glTF1", False)


def test_gltfpack_does_not_see_the_api_key(tmp_path, monkeypatch):
    monkeypatch.setenv("API_KEY", "secret-key")
    out, packed = glb_pack.compress(b"glTF1", script(tmp_path, '{ printf glTF; env; } > "$4"'))
    assert packed and b"PATH=" in out and b"secret-key" not in out


def textured_glb(translucent_rows):
    """Made the way TRELLIS.2 does it: trimesh, a PBR material and WebP textures."""
    trimesh = pytest.importorskip("trimesh")
    rgba = np.dstack([np.full((100, 100, 3), 120, dtype=np.uint8), plane(translucent_rows)])
    material = trimesh.visual.material.PBRMaterial(
        baseColorTexture=Image.fromarray(rgba), alphaMode="OPAQUE", metallicFactor=1.0, roughnessFactor=1.0
    )
    box = trimesh.creation.icosphere(subdivisions=3)
    uv = box.vertices[:, :2] / 2 + 0.5
    mesh = trimesh.Trimesh(box.vertices, box.faces, process=False,
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=material))
    mode = glb_pack.blend_if_translucent(mesh)
    return mode, mesh.export(file_type="glb", extension_webp=True)


def read_glb(data):
    size = int.from_bytes(data[12:16], "little")
    doc = json.loads(data[20:20 + size])
    view = doc["bufferViews"][doc["images"][0]["bufferView"]]
    start = 28 + size + view.get("byteOffset", 0)
    return doc, data[start:start + view["byteLength"]]


@needs_gltfpack
@pytest.mark.parametrize("rows,mode", [(0, "OPAQUE"), (30, "BLEND")])
def test_a_real_glb_is_compressed_and_keeps_its_texture(rows, mode):
    alpha_mode, raw = textured_glb(rows)
    packed, compressed = glb_pack.compress(raw)
    assert compressed and len(packed) < len(raw)
    before, texture = read_glb(raw)
    after, packed_texture = read_glb(packed)
    assert alpha_mode == mode == after["materials"][0].get("alphaMode", "OPAQUE")
    assert {"EXT_meshopt_compression", "KHR_mesh_quantization", "EXT_texture_webp"} <= set(after["extensionsUsed"])
    assert packed_texture == texture
    assert Image.open(io.BytesIO(texture)).format == "WEBP"
