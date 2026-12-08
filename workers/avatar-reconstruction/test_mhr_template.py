"""
The MHR reconstruction template (templates/mhr.glb) and its shape sidecar.

Run: python3 -m pytest -q test_mhr_template.py

The forward-pass test needs the MHR assets and environment that
`node scripts/fetch-mhr-assets.mjs` builds (MHR_CACHE, default <repo>/.cache/mhr);
without them that one test is skipped with that instruction, every other test
runs from the committed files alone.

Pins: the template describes itself, Head is a separate mesh, the head carries the
52 ARKit shapes and 15 visemes, the rig is the canonical `mixamorig:` skeleton, the
material names resolve to the realism classes, body_type bakes three different
bodies onto the floor, and the identity sidecar reproduces MHR's own forward pass
to under half a millimetre without mhr_model.pt.
"""

import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

import glb_ops
import mhr_shape

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
GLB = HERE / "templates" / "mhr.glb"

ARKIT_52 = [
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
    "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
    "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight",
    "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
    "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
    "eyeWideLeft", "eyeWideRight",
    "jawForward", "jawLeft", "jawOpen", "jawRight",
    "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight",
    "mouthFunnel", "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight",
    "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight",
    "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight",
    "tongueOut",
]
VISEMES_15 = [
    "viseme_sil", "viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD", "viseme_kk",
    "viseme_CH", "viseme_SS", "viseme_nn", "viseme_RR", "viseme_aa", "viseme_E",
    "viseme_I", "viseme_O", "viseme_U",
]
# src/shared/avatar-material-realism.js, kept in step by tests/mhr-template.test.js
SKIN_RE = re.compile(r"(^|[_\s-])(skin|body|face|head|torso|arm|leg|hand|feet|foot)(?=[_\s-]|$)", re.I)
EYE_RE = re.compile(r"(^|[_\s-])(eye|cornea|iris|sclera)(left|right)?(?=[_\s-]|$)", re.I)
TEETH_RE = re.compile(r"(^|[_\s-])(teeth|tongue|mouth)(?=[_\s-]|$)", re.I)

BODY_TYPES = ("male", "female", "neutral")


class SPEC:  # registering the template in recon_templates.py is order 894's job
    head_mesh = "Head"
    skin_material = "MHR_Skin"
    eye_material = "MHR_Eye"


def load(_spec, body_type):
    glb = glb_ops.load_glb(GLB.read_bytes())
    glb_ops.bake_body_type(glb, body_type)
    return glb


def _mesh(glb, name):
    return next(m for m in glb.meshes if m.name == name)


def _positions(glb, mesh_name):
    blob = glb.binary_blob()
    return np.concatenate([glb_ops._read_accessor(glb, blob, p.attributes.POSITION) for p in _mesh(glb, mesh_name).primitives])


def test_template_describes_itself():
    glb = load(SPEC, "neutral")
    info = glb_ops.template_info(glb)
    assert info["headMesh"] == SPEC.head_mesh == glb_ops.head_mesh_name(glb) == "Head"
    assert info["skinMeshes"] == ["Body", "Head"]
    assert info["materials"]["skin"] == SPEC.skin_material
    assert info["materials"]["eyes"] == SPEC.eye_material
    assert info["materials"]["hair"] is None
    assert set(info["bodyTypes"]) == set(BODY_TYPES)
    assert {"noseTip", "mouthCornerLeft", "mouthCornerRight", "eyeLeft", "eyeRight"} <= set(info["anchors"])
    assert info["eyeIris"]["radiusUv"] > info["eyeIris"]["pupilRadiusUv"] > 0
    assert info["mhr"]["sidecar"] == "mhr_shape.npz" and info["mhr"]["identityParams"] == 45
    assert glb_ops.get_material_texture(glb, SPEC.skin_material) is not None
    assert glb_ops.get_material_texture(glb, SPEC.eye_material) is not None


def test_head_is_its_own_mesh_and_carries_52_arkit_and_15_visemes():
    glb = load(SPEC, "neutral")
    names = {m.name for m in glb.meshes}
    assert {"Head", "Body", "Eyes", "Teeth", "Tongue", "Mouth"} <= names
    head = _mesh(glb, "Head")
    target_names = head.extras["targetNames"]
    prim = glb_ops._find_head_prim(glb)
    assert len(target_names) == len(prim.targets), "targetNames out of step with the morph targets"
    assert not [n for n in ARKIT_52 + VISEMES_15 if n not in target_names]
    assert len(set(target_names)) == len(target_names)
    for part in ("Eyes", "Teeth", "Tongue", "Mouth"):
        part_targets = _mesh(glb, part).extras["targetNames"]
        assert part_targets, f"{part} has no morph targets"
    assert {"eyeLookUpLeft", "eyeLookInRight"} <= set(_mesh(glb, "Eyes").extras["targetNames"])
    assert {"jawOpen", "viseme_aa"} <= set(_mesh(glb, "Teeth").extras["targetNames"])


def test_jaw_open_moves_the_chin_and_not_the_neck():
    glb = load(SPEC, "neutral")
    head = _mesh(glb, "Head")
    prim = glb_ops._find_head_prim(glb)
    blob = glb.binary_blob()
    target = prim.targets[head.extras["targetNames"].index("jawOpen")]
    d = glb_ops._read_accessor(glb, blob, target["POSITION"] if isinstance(target, dict) else target.POSITION)
    mag = np.linalg.norm(d, axis=1)
    pos = _positions(glb, "Head")
    assert 0.012 < mag.max() < 0.06, "jawOpen should drop the chin by a few centimetres"
    assert d[np.argmax(mag), 1] < 0, "the chin moves down"
    body = {tuple(np.round(p, 5)) for p in _positions(glb, "Body")}
    seam = np.array([tuple(np.round(p, 5)) in body for p in pos])
    assert seam.sum() >= 30, "Head and Body share a seam ring"
    assert mag[seam].max() < 1e-4, "the neck seam must stay welded to the body"


def test_skeleton_is_the_canonical_52_bones():
    glb = load(SPEC, "neutral")
    info = glb_ops.template_info(glb)
    joints = info["skinJoints"]
    assert len(joints) == 52 and len(set(joints)) == 52
    assert all(j.startswith("mixamorig:") for j in joints)
    assert {"mixamorig:Hips", "mixamorig:Head", "mixamorig:LeftHandIndex3", "mixamorig:RightToeBase"} <= set(joints)
    skin = glb.skins[0]
    assert [glb.nodes[j].name for j in skin.joints] == joints
    for j in skin.joints:
        node = glb.nodes[j]
        assert not node.rotation or list(node.rotation) == [0, 0, 0, 1], "rest pose is translation only"


def test_material_names_resolve_to_realism_classes():
    glb = load(SPEC, "neutral")
    got = {m.name for m in glb.materials}
    assert got == {"MHR_Skin", "MHR_Eye", "MHR_Teeth", "MHR_Tongue", "MHR_Mouth"}
    assert SKIN_RE.search("MHR_Skin") and not EYE_RE.search("MHR_Skin")
    assert EYE_RE.search("MHR_Eye")
    for name in ("MHR_Teeth", "MHR_Tongue", "MHR_Mouth"):
        assert TEETH_RE.search(name) and not SKIN_RE.search(name) and not EYE_RE.search(name)


@pytest.mark.parametrize("kind,metres", [("male", 1.756), ("female", 1.629)])
def test_body_type_bakes_stature_and_floor(kind, metres):
    glb = load(SPEC, kind)
    skin = np.concatenate([_positions(glb, "Body"), _positions(glb, "Head")])
    assert abs((skin[:, 1].max() - skin[:, 1].min()) - metres) < 0.01
    assert abs(skin[:, 1].min()) < 0.005, "feet on the floor after the preset's offset"
    info = glb_ops.template_info(glb)
    hips = glb.nodes[glb.skins[0].joints[0]].translation
    assert 0.8 < hips[1] < 1.1
    assert info["bodyTypes"][kind]["morphs"]


def test_male_and_female_bodies_differ_and_neutral_is_the_mean():
    stat = {}
    bodies = {}
    for kind in BODY_TYPES:
        glb = load(SPEC, kind)
        pos = np.concatenate([_positions(glb, "Body"), _positions(glb, "Head")])
        stat[kind] = pos[:, 1].max() - pos[:, 1].min()
        bodies[kind] = pos
    assert stat["male"] > stat["neutral"] > stat["female"]
    assert not np.allclose(bodies["male"], bodies["female"], atol=1e-3)
    hips_w = lambda p: np.ptp(p[(p[:, 1] > 0.80) & (p[:, 1] < 0.95), 0])  # noqa: E731
    assert hips_w(bodies["female"]) / stat["female"] > hips_w(bodies["male"]) / stat["male"]


def test_sidecar_reproduces_the_template_rest_mesh():
    shape = mhr_shape.load()
    glb = load(SPEC, "neutral")
    for part in ("Body", "Head"):
        expect = mhr_shape.part_positions(shape, np.zeros(45), part)
        got = _positions(glb, part)
        assert got.shape == expect.shape
        assert np.abs(got - expect).max() < 2e-5
    for part in mhr_shape.GENERATED_PARTS:
        assert np.abs(_positions(glb, part) - mhr_shape.part_positions(shape, np.zeros(45), part)).max() < 2e-5


def test_sidecar_identity_changes_the_body():
    shape = mhr_shape.load()
    a = mhr_shape.vertices_cm(shape, np.zeros(45))
    b = mhr_shape.vertices_cm(shape, np.eye(45)[1] * 2)
    assert np.abs(a - b).max() > 1.0, "identity component 1 should move the body by centimetres"
    with pytest.raises(ValueError):
        mhr_shape.vertices_cm(shape, np.zeros(46))


def _mhr_env():
    cache = Path(os.environ.get("MHR_CACHE") or ROOT / ".cache" / "mhr")
    python = cache / "venv" / "bin" / "python"
    assets = cache / "src" / "assets"
    return python, assets


def test_sidecar_matches_the_mhr_forward_pass_under_half_a_millimetre():
    python, assets = _mhr_env()
    if not python.exists() or not (assets / "mhr_model.pt").exists():
        pytest.skip("MHR assets not fetched: run `node scripts/fetch-mhr-assets.mjs`")
    shape = mhr_shape.load()
    rng = np.random.default_rng(7)
    draws = [rng.normal(size=45) * 1.5, rng.normal(size=45) * 2.5, np.eye(45)[1] * 3, np.eye(45)[0] * -3]
    np.save(HERE / ".mhr_draws.npy", np.stack(draws))
    code = (
        "import sys, numpy as np, torch\n"
        "from pathlib import Path\n"
        "from mhr.mhr import MHR\n"
        f"m = MHR.from_files(folder=Path({str(assets)!r}), device=torch.device('cpu'), lod=1, wants_pose_correctives=False)\n"
        f"d = np.load({str(HERE / '.mhr_draws.npy')!r})\n"
        "out = [m(torch.tensor(x, dtype=torch.float32)[None], torch.zeros(1, 204), None, apply_correctives=False)[0][0].numpy() for x in d]\n"
        f"np.save({str(HERE / '.mhr_forward.npy')!r}, np.stack(out))\n"
    )
    try:
        subprocess.run([str(python), "-s", "-c", code], check=True, capture_output=True, timeout=900)
        truth = np.load(HERE / ".mhr_forward.npy")
        for ident, ref in zip(draws, truth):
            err_mm = np.linalg.norm(mhr_shape.vertices_cm(shape, ident) - ref, axis=1).max() * 10
            assert err_mm < 0.5, f"sidecar vs mhr forward pass: {err_mm:.4f} mm"
    finally:
        for name in (".mhr_draws.npy", ".mhr_forward.npy"):
            (HERE / name).unlink(missing_ok=True)


def _pose_correctives(glb):
    node = next(n for n in glb.nodes if n.name == "ReconstructionTemplate")
    return node.extras["poseCorrectives"]


def _target(glb, mesh_name, target_name):
    mesh = _mesh(glb, mesh_name)
    target = mesh.primitives[0].targets[mesh.extras["targetNames"].index(target_name)]
    return glb_ops._read_accessor(glb, glb.binary_blob(), target["POSITION"] if isinstance(target, dict) else target.POSITION)


def test_pose_correctives_ship_as_morph_targets_with_their_network():
    """MHR's pose correctives ride as K morph targets on Body and Head plus the
    network src/pose-correctives.js runs (one sparse layer, a ReLU, the basis)."""
    glb = load(SPEC, "neutral")
    pc = _pose_correctives(glb)
    import base64
    k, hidden = len(pc["targets"]), pc["hidden"]
    assert pc["version"] == 1 and k == 24
    assert pc["bones"] == [j.replace("mixamorig:", "") for j in glb_ops.template_info(glb)["skinJoints"]]
    assert len(np.frombuffer(base64.b64decode(pc["bind"]), np.float32)) == 9 * len(pc["joints"])
    row_ptr = np.frombuffer(base64.b64decode(pc["rowPtr"]), np.uint32)
    assert len(row_ptr) == hidden + 1 and row_ptr[-1] == len(np.frombuffer(base64.b64decode(pc["weights"]), np.float32))
    assert len(np.frombuffer(base64.b64decode(pc["basis"]), np.float32)) == k * hidden
    body = set(_mesh(glb, "Body").extras["targetNames"])
    head = set(_mesh(glb, "Head").extras["targetNames"])
    assert set(pc["targets"]) <= body and set(pc["targets"]) <= head
    reach = [np.linalg.norm(_target(glb, "Body", t), axis=1).max() for t in pc["targets"]]
    assert min(reach) > 0.005, "every corrective target moves the body by millimetres at full weight"
    # The face is left alone: correctives only reach the neck end of the Head.
    head_reach = max(np.linalg.norm(_target(glb, "Head", t), axis=1).max() for t in pc["targets"])
    assert head_reach < max(reach)


def test_pose_correctives_match_mhr_itself():
    """The template's pose-to-feature mapping against MHR's own: random poses of
    the canonical skeleton become MHR world rotations (every folded joint turns
    with its canonical bone), MHR's inverse kinematics gives its joint
    parameters, and MHR's corrective model computes its features and offsets.
    Our features must agree to float precision, and the shipped morph targets
    driven by the shipped weights must carry most of MHR's correction on the
    reference poses from the animation library."""
    python, assets = _mhr_env()
    if not python.exists() or not (assets / "corrective_activation.npz").exists():
        pytest.skip("MHR assets not fetched: run `node scripts/fetch-mhr-assets.mjs`")
    glb = load(SPEC, "neutral")
    pc = _pose_correctives(glb)
    ref = np.array([r["pose"] for r in pc["reference"]], dtype=np.float64)
    np.save(HERE / ".mhr_ref_poses.npy", ref)
    code = (
        "import importlib.util, sys, numpy as np, torch\n"
        "from pathlib import Path\n"
        "from scipy.spatial.transform import Rotation\n"
        f"spec = importlib.util.spec_from_file_location('bd', {str(ROOT / 'scripts' / 'build-mhr-template-data.py')!r})\n"
        "bd = importlib.util.module_from_spec(spec); sys.modules['bd'] = bd; spec.loader.exec_module(bd)\n"
        "from mhr.mhr import MHR\n"
        f"assets = Path({str(assets)!r})\n"
        "mhr = bd.load_mhr(assets)\n"
        "bones, parents, _, _, owner = bd.canonical_rig(mhr)\n"
        "joints = bd.corrective_joints(mhr, owner)\n"
        "m = MHR.from_files(folder=assets, device=torch.device('cpu'), lod=1, wants_pose_correctives=True)\n"
        "sk0 = m(torch.zeros(1, 45), torch.zeros(1, 204), None, apply_correctives=False)[1][0].detach().numpy().astype(np.float64)\n"
        "rng = np.random.default_rng(11)\n"
        "axis = rng.normal(size=(8, len(bones), 3)); axis /= np.linalg.norm(axis, axis=-1, keepdims=True)\n"
        "ang = rng.uniform(0, 1.6, size=(8, len(bones), 1))\n"
        "rand = np.concatenate([axis * np.sin(ang / 2), np.cos(ang / 2)], -1)\n"
        f"ref = np.load({str(HERE / '.mhr_ref_poses.npy')!r}).reshape(-1, len(bones), 4)\n"
        "quats = np.concatenate([rand, ref])\n"
        # The reference poses are stored to six decimals, so a hair off unit length.
        "quats /= np.linalg.norm(quats, axis=-1, keepdims=True)\n"
        "ours = bd.pose_features(quats, parents, joints)\n"
        "R = bd.quat_to_mat(quats); D = np.empty_like(R)\n"
        "for b, p in enumerate(parents): D[:, b] = R[:, b] if p < 0 else D[:, p] @ R[:, b]\n"
        "Wb = bd.quat_to_mat(sk0[:, 3:7])\n"
        "sk = np.repeat(sk0[None], len(quats), 0)\n"
        "sk[:, :, 3:7] = Rotation.from_matrix((D[:, np.asarray(owner)] @ Wb[None]).reshape(-1, 3, 3)).as_quat().reshape(len(quats), -1, 4)\n"
        "jp = m.character_torch.skeleton.skeleton_state_to_joint_parameters(torch.tensor(sk, dtype=torch.float64)).float()\n"
        "theirs = m.pose_correctives_model._pose_features_from_joint_params(jp).detach().numpy()\n"
        "offsets = m.pose_correctives_model(jp).detach().numpy()\n"
        f"np.savez({str(HERE / '.mhr_correctives.npz')!r}, ours=ours, theirs=theirs, offsets_cm=offsets[len(rand):])\n"
    )
    try:
        subprocess.run([str(python), "-s", "-c", code], check=True, capture_output=True, timeout=900)
        got = np.load(HERE / ".mhr_correctives.npz")
        feature_err = np.abs(got["ours"] - got["theirs"]).max()
        assert feature_err < 1e-5, f"pose features differ from MHR's by {feature_err:.2e}"
        assert np.abs(got["theirs"]).max() > 0.5, "the random poses should bend the joints"
        shape = mhr_shape.load()
        src = shape.src["Body"]
        targets = np.stack([_target(glb, "Body", t) for t in pc["targets"]])  # (K, V, 3) m
        for r, truth_cm in zip(pc["reference"], got["offsets_cm"]):
            truth = truth_cm.reshape(-1, 3)[src] * 0.01
            approx = np.tensordot(np.asarray(r["weights"]), targets, 1)
            err = np.linalg.norm(approx - truth, axis=1).max()
            full = np.linalg.norm(truth, axis=1).max()
            assert err < 0.02 and err < 0.5 * full, f"{r['clip']}: corrective residual {err * 1000:.1f} mm of {full * 1000:.1f} mm"
    finally:
        for name in (".mhr_ref_poses.npy", ".mhr_correctives.npz"):
            (HERE / name).unlink(missing_ok=True)


def test_build_is_deterministic():
    python, _ = _mhr_env()
    manifest = Path(os.environ.get("MHR_CACHE") or ROOT / ".cache" / "mhr") / "build" / "manifest.json"
    if not manifest.exists():
        pytest.skip("template data not built: run scripts/build-mhr-template-data.py")
    import hashlib
    import tempfile

    digests = []
    with tempfile.TemporaryDirectory() as tmp:
        for i in range(2):
            out = Path(tmp) / f"mhr{i}.glb"
            env = {**os.environ, "MHR_CACHE": str(manifest.parent.parent)}
            subprocess.run(["node", str(ROOT / "scripts" / "build-mhr-template.mjs"), "--out", str(out)],
                           check=True, capture_output=True, env=env, cwd=ROOT, timeout=300)
            digests.append(hashlib.sha256(out.read_bytes()).hexdigest())
    assert digests[0] == digests[1]
    assert digests[0] == hashlib.sha256(GLB.read_bytes()).hexdigest(), "templates/mhr.glb is stale: rebuild it"
