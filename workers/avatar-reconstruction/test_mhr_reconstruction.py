"""
RECON_TEMPLATE=mhr: the MHR template wired into the selfie reconstruction pipeline.

Run: python3 -m pytest -q test_mhr_reconstruction.py

test_mhr_template.py pins the GLB itself. This file pins what the worker does with
it: the registry entry, the boot gate, the precomputed UV map, the identity morph
and iris recolour on the MHR head, and a whole job (`face_pipeline.process`) on a
real photograph, asserting the painted face, the 52 ARKit plus 15 viseme targets,
the canonical skeleton and the body-type bake all survive.

The end-to-end test needs the MediaPipe task models the Dockerfile bakes into the
image (FACE_LANDMARKER_MODEL / FACE_DETECTOR_MODEL, or workers/avatar-reconstruction/models)
and fetches the same benchmark photo smoke_test.py uses. It skips, saying why, when
either is unreachable; the image build runs smoke_test.py on this template as well.
"""

import json
import struct
import urllib.request

import numpy as np
import pytest

import face_geometry as fg
import glb_ops
import recon_templates as rt
from test_parametric_template import ARKIT_52, VISEMES_15

SPEC = rt.MHR


def test_registry_entry_matches_the_glb_it_names():
    assert rt.get("mhr") is SPEC and rt.get(" MHR ") is SPEC
    glb = rt.load(SPEC, "neutral")
    info = glb_ops.template_info(glb)
    assert info["headMesh"] == SPEC.head_mesh == glb_ops.head_mesh_name(glb)
    assert info["materials"]["skin"] == SPEC.skin_material
    assert info["materials"]["eyes"] == SPEC.eye_material
    assert info["materials"]["hair"] == SPEC.hair_material is None
    assert glb_ops.get_material_texture(glb, SPEC.skin_material) is not None
    assert glb_ops.get_material_texture(glb, SPEC.eye_material) is not None, (
        "eye_mode=iris_texture needs a textured eye material"
    )
    assert SPEC.eye_mode == "iris_texture" and SPEC.uv_alignment == "anchors"
    assert set(info["bodyTypes"]) == set(rt.BODY_TYPES)


def test_recon_template_env_selects_mhr(monkeypatch):
    monkeypatch.setenv("RECON_TEMPLATE", "mhr")
    assert rt.active() is SPEC
    monkeypatch.setenv("RECON_TEMPLATE", "mhr-typo")
    with pytest.raises(ValueError, match="unknown reconstruction template"):
        rt.active()
    monkeypatch.delenv("RECON_TEMPLATE")
    assert rt.active().key == "wolf3d", "the default must stay wolf3d until the owner flips it"


def test_head_carries_the_full_face_rig_and_the_canonical_skeleton():
    glb = rt.load(SPEC, "neutral")
    names = next(m for m in glb.meshes if m.name == SPEC.head_mesh).extras["targetNames"]
    assert len(names) == len(glb_ops._find_head_prim(glb).targets)
    assert not [n for n in ARKIT_52 + VISEMES_15 if n not in names]
    joints = [glb.nodes[j].name for j in glb.skins[0].joints]
    assert joints == glb_ops.template_info(glb)["skinJoints"]
    assert all(j.startswith("mixamorig:") for j in joints)
    assert {"mixamorig:Hips", "mixamorig:Neck", "mixamorig:Head", "mixamorig:LeftHand",
            "mixamorig:RightFoot"} <= set(joints)


def test_uv_map_belongs_to_this_template_and_lands_on_the_face():
    uv = json.loads(SPEC.uv_map_path.read_text())
    assert uv["template"] == "mhr" and uv["uv_alignment"] == "anchors"
    glb = rt.load(SPEC, "neutral")
    head, _, _ = glb_ops.get_head_mesh_data(glb)
    vtx = np.asarray(uv["landmark_vtx"])
    assert len(vtx) == 468 and int(vtx.max()) < len(head)
    assert (head[vtx, 2] > np.median(head[:, 2])).all(), "a landmark snapped to the back of the head"
    assert head[vtx[152], 1] < head[vtx[1], 1] - 0.05, "chin is not below the nose tip"
    # The two ear edges (MediaPipe 234 and 454) sit on opposite sides of the head.
    assert head[vtx[454], 0] * head[vtx[234], 0] < 0


def test_identity_morph_keeps_topology_ratio_and_the_neck_seam():
    glb = rt.load(SPEC, "neutral")
    base, uvs, faces = glb_ops.get_head_mesh_data(glb)
    fmap = fg.FaceMap.load(SPEC.uv_map_path)
    assert fmap is not None
    wide = fmap.canonical_norm.copy()
    wide[:, 0] *= 1.2
    morphed = fg.morph_head_to_landmarks(base.astype(np.float64), fmap, wide, strength=1.0)
    assert np.linalg.norm(morphed - base, axis=1).max() > 1e-3, "morph did nothing"
    blob = glb.binary_blob()
    mesh = next(m for m in glb.meshes if m.name == "Body")
    body = np.concatenate([glb_ops._read_accessor(glb, blob, p.attributes.POSITION)
                           for p in mesh.primitives])
    keys = {tuple(k) for k in np.round(body * 1e5).astype(np.int64)}
    seam = np.array([tuple(k) in keys for k in np.round(base * 1e5).astype(np.int64)])
    assert seam.any(), "head shares no vertices with the body; the seam check is vacuous"
    glb_ops.set_head_geometry(glb, morphed, faces=faces)
    out = glb_ops.load_glb(glb_ops.save_glb(glb))
    pos2, uvs2, faces2 = glb_ops.get_head_mesh_data(out)
    assert pos2.shape == base.shape
    np.testing.assert_array_equal(faces2, faces)
    np.testing.assert_allclose(uvs2, uvs, atol=1e-6)
    np.testing.assert_allclose(pos2[seam], base[seam], atol=1e-6,
                               err_msg="neck seam vertices moved: the head tore off the body")
    prim = glb_ops._find_head_prim(out)
    assert len(prim.targets) == len(glb_ops._find_head_prim(glb).targets)


def test_iris_recolour_leaves_the_sclera_white():
    import face_pipeline as fp

    glb = rt.load(SPEC, "neutral")
    tex = glb_ops.get_material_texture(glb, SPEC.eye_material)
    iris = glb_ops.template_info(glb)["eyeIris"]
    out = np.asarray(fp._recolour_iris(tex, np.array([40.0, 110.0, 200.0]), iris), dtype=np.float32)
    src = np.asarray(tex.convert("RGB"), dtype=np.float32)
    h, w = src.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot((xx + 0.5) / w - iris["centerUv"][0], (yy + 0.5) / h - iris["centerUv"][1])
    sclera = r > iris["radiusUv"] * 1.2
    ring = (r > iris["pupilRadiusUv"] * 1.5) & (r < iris["radiusUv"] * 0.8)
    np.testing.assert_array_equal(out[sclera], src[sclera])
    blue = out[ring].mean(axis=0)
    assert blue[2] > blue[0] + 40, f"iris did not take the eye colour: mean {blue}"


def test_saved_glb_stays_spec_valid():
    data = glb_ops.save_glb(rt.load(SPEC, "male"))
    (json_len,) = struct.unpack_from("<I", data, 12)
    doc = json.loads(data[20:20 + json_len])
    bad = [i for i, a in enumerate(doc["accessors"]) if "bufferView" not in a and "byteOffset" in a]
    assert not bad, f"{len(bad)} accessors carry byteOffset without a bufferView"
    cutoff = [m["name"] for m in doc["materials"]
              if "alphaCutoff" in m and m.get("alphaMode", "OPAQUE") != "MASK"]
    assert not cutoff, f"alphaCutoff written on non-MASK materials: {cutoff}"


def _photo_bytes():
    import smoke_test

    try:
        with urllib.request.urlopen(smoke_test.DEFAULT_PHOTO, timeout=60) as resp:
            return resp.read()
    except OSError as exc:
        pytest.skip(f"benchmark photo unreachable ({exc}); smoke_test.py covers this at image build")


def test_end_to_end_job_on_a_real_photo(monkeypatch):
    import base64

    import face_pipeline

    monkeypatch.setenv("RECON_TEMPLATE", "mhr")
    for model in (face_pipeline.FACE_LANDMARKER_MODEL, face_pipeline.FACE_DETECTOR_MODEL):
        if not model.exists():
            pytest.skip(f"MediaPipe model {model} is not on disk (the Dockerfile bakes it in)")
    photo = "data:image/png;base64," + base64.b64encode(_photo_bytes()).decode("ascii")

    tpl = rt.load(SPEC, "female")
    tpl_head, _, tpl_faces = glb_ops.get_head_mesh_data(tpl)
    tpl_tex = np.asarray(glb_ops.get_material_texture(tpl, SPEC.skin_material).convert("RGB"),
                         dtype=np.int16)
    tpl_ibm = glb_ops._read_accessor(tpl, tpl.binary_blob(), tpl.skins[0].inverseBindMatrices)

    out = glb_ops.load_glb(face_pipeline.process("mhr-e2e", [photo], "female"))

    head, _, faces = glb_ops.get_head_mesh_data(out)
    assert head.shape == tpl_head.shape, "head vertex count changed; the rig would detach"
    np.testing.assert_array_equal(faces, tpl_faces)
    assert np.linalg.norm(head - tpl_head, axis=1).max() > 1e-3, "identity morph did not run"

    tex = np.asarray(glb_ops.get_material_texture(out, SPEC.skin_material).convert("RGB"),
                     dtype=np.int16)
    assert tex.shape == tpl_tex.shape
    assert float(np.mean(np.abs(tex - tpl_tex) > 6)) > 0.02, "the photo did not reach the skin texture"

    names = next(m for m in out.meshes if m.name == SPEC.head_mesh).extras["targetNames"]
    assert len(names) == len(glb_ops._find_head_prim(out).targets)
    assert not [n for n in ARKIT_52 + VISEMES_15 if n not in names]

    joints = [out.nodes[j].name for j in out.skins[0].joints]
    assert joints == glb_ops.template_info(out)["skinJoints"], "skeleton is not the canonical one"
    prim = glb_ops._find_head_prim(out)
    assert prim.attributes.JOINTS_0 is not None and prim.attributes.WEIGHTS_0 is not None

    ibm = glb_ops._read_accessor(out, out.binary_blob(), out.skins[0].inverseBindMatrices)
    np.testing.assert_allclose(ibm, tpl_ibm, atol=1e-5,
                               err_msg="female bake did not reach the output skeleton")
    neutral = rt.load(SPEC, "neutral")
    neutral_ibm = glb_ops._read_accessor(neutral, neutral.binary_blob(), neutral.skins[0].inverseBindMatrices)
    assert not np.allclose(ibm, neutral_ibm), "body_type=female produced the neutral body"


def _mesh_positions(glb, name):
    blob = glb.binary_blob()
    mesh = next(m for m in glb.meshes if m.name == name)
    return glb_ops._read_accessor(glb, blob, mesh.primitives[0].attributes.POSITION).astype(np.float64)


def test_mouth_interior_follows_a_head_that_moves_back():
    """
    MHR's Teeth, Tongue and Mouth are separate meshes. When the identity morph
    pushes the lips back, they must travel with the lips: left behind, the teeth
    stand proud of a recessed mouth (the grimace seen on the first staged runs).
    The eyes stay put, their iris texture is aligned to the template anchors.
    """
    glb = rt.load(SPEC, "neutral")
    base, _, faces = glb_ops.get_head_mesh_data(glb)
    before = {n: _mesh_positions(glb, n) for n in ("Teeth", "Tongue", "Mouth", "Eyes")}
    morphed = base.astype(np.float64).copy()
    face = base[:, 2] > 0.10
    morphed[face, 2] -= 0.015
    glb_ops.set_head_geometry(glb, morphed, faces=faces)
    out = glb_ops.load_glb(glb_ops.save_glb(glb))
    for name in ("Teeth", "Tongue", "Mouth"):
        moved = (_mesh_positions(out, name) - before[name])[:, 2]
        assert moved.mean() < -0.008, f"{name} stayed behind the lips (mean z move {moved.mean():.4f})"
        assert moved.min() >= -0.0151, f"{name} moved further than the head did"
    np.testing.assert_allclose(_mesh_positions(out, "Eyes"), before["Eyes"], atol=1e-6)
