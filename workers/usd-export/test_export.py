"""End-to-end tests for the OpenUSD exporter. No network, no cloud storage.

Fixtures are glTF files assembled in memory, so every number checked here is
known exactly: a 1 m textured box (watertight, so its mass is volume x density
with no approximation) and a skinned, animated, morph-targeted two-mesh column
whose two skins share joints but not bind matrices (the layout that splits
into two Skeleton prims driven by one SkelAnimation). Both must pass both
validators, and the skinned points UsdSkel computes must equal glTF linear
blend skinning of the same pose.

    python test_export.py
"""

from __future__ import annotations

import contextlib
import io
import json
import math
import os
import shutil
import struct
import sys
import tempfile
import unittest

import numpy as np

# main.py needs both to import; nothing is stored there.
os.environ.setdefault("API_KEY", "test-key")
os.environ.setdefault("FILES_DIR", os.path.join(tempfile.gettempdir(), "usd-export-unused"))

import semantics  # noqa: E402
from export import ExportOptions, export_glb, source_name  # noqa: E402
from export import main as export_main  # noqa: E402
from gltf_reader import InputFormatError, load_glb  # noqa: E402


# ------------------------------------------------------------ glb builder
class GlbBuilder:
    def __init__(self):
        self.bin = bytearray()
        self.doc = {"asset": {"version": "2.0"}, "buffers": [], "bufferViews": [], "accessors": [],
                    "nodes": [], "meshes": [], "scenes": [{"nodes": []}], "scene": 0}

    def view(self, data: bytes) -> int:
        while len(self.bin) % 4:
            self.bin.append(0)
        self.doc["bufferViews"].append({"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)})
        self.bin.extend(data)
        return len(self.doc["bufferViews"]) - 1

    def accessor(self, arr: np.ndarray, kind: str, ctype: int = 5126, minmax: bool = False) -> int:
        bv = self.view(arr.tobytes())
        acc = {"bufferView": bv, "componentType": ctype, "count": int(arr.shape[0]), "type": kind}
        if minmax:
            acc["min"] = arr.min(axis=0).tolist()
            acc["max"] = arr.max(axis=0).tolist()
        self.doc["accessors"].append(acc)
        return len(self.doc["accessors"]) - 1

    def node(self, **kw) -> int:
        self.doc["nodes"].append(kw)
        return len(self.doc["nodes"]) - 1

    def glb(self) -> bytes:
        while len(self.bin) % 4:
            self.bin.append(0)
        self.doc["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(self.doc).encode()
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        return (struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(js), b"JSON") + js
                + struct.pack("<I4s", len(self.bin), b"BIN\x00") + bytes(self.bin))


def box_glb(size=1.0) -> bytes:
    """Unit cube (24 verts, per-face normals and UVs) with a PNG base color texture."""
    from PIL import Image

    h = size / 2
    faces = [((1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 1)),
             ((0, -1, 0), (0, 0, 1)), ((0, 0, 1), (0, 1, 0)), ((0, 0, -1), (0, 1, 0))]
    pos, nrm, uv, idx = [], [], [], []
    for n, up in faces:
        n, up = np.array(n, float), np.array(up, float)
        right = np.cross(up, n)
        base = len(pos)
        for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            pos.append(n * h + right * su * h + up * sv * h)
            nrm.append(n)
            uv.append(((su + 1) / 2, (1 - sv) / 2))
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    b = GlbBuilder()
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (180, 120, 60)).save(buf, format="PNG")
    img_view = b.view(buf.getvalue())
    b.doc["images"] = [{"bufferView": img_view, "mimeType": "image/png"}]
    b.doc["samplers"] = [{}]
    b.doc["textures"] = [{"source": 0, "sampler": 0}]
    b.doc["materials"] = [{"name": "Wood", "pbrMetallicRoughness": {
        "baseColorTexture": {"index": 0}, "metallicFactor": 0.0, "roughnessFactor": 0.7}}]
    prim = {"attributes": {
        "POSITION": b.accessor(np.array(pos, np.float32), "VEC3", minmax=True),
        "NORMAL": b.accessor(np.array(nrm, np.float32), "VEC3"),
        "TEXCOORD_0": b.accessor(np.array(uv, np.float32), "VEC2")},
        "indices": b.accessor(np.array(idx, np.uint16), "SCALAR", 5123), "material": 0}
    b.doc["meshes"].append({"name": "Box", "primitives": [prim]})
    b.doc["scenes"][0]["nodes"].append(b.node(name="Box", mesh=0))
    return b.glb()


def room_glb() -> bytes:
    """A 4 m x 3 m room (0.2 m walls, 2.5 m high) with a 0.9 m doorway in the
    front wall and its door leaf standing open into the room: the shape a
    floor plan export produces. One mesh of separate boxes, Y up, meters."""
    boxes = []  # (center x, y, z), (size x, y, z), yaw radians

    def wall(x0, z0, x1, z1):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        length = math.hypot(x1 - x0, z1 - z0)
        boxes.append(((cx, 1.25, cz), (length + 0.2, 2.5, 0.2), math.atan2(z1 - z0, x1 - x0)))

    wall(0, 0, 4, 0)          # back
    wall(4, 0, 4, 3)          # right
    wall(0, 3, 0, 0)          # left
    wall(0, 3, 1.55, 3)       # front, left of the doorway
    wall(2.45, 3, 4, 3)       # front, right of the doorway
    yaw = math.radians(-70)   # leaf hinged at x=1.55 swung 70 degrees into the room
    hx, hz = 1.55 + 0.1, 3.0
    boxes.append(((hx + math.cos(yaw) * 0.45, 1.05, hz + math.sin(yaw) * 0.45), (0.9, 2.1, 0.04), yaw))
    pos, idx = [], []
    corners = [(sx, sy, sz) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    for (cx, cy, cz), (lx, ly, lz), a in boxes:
        base = len(pos)
        c, s_ = math.cos(a), math.sin(a)
        for sx, sy, sz in corners:
            x, z = sx * lx / 2, sz * lz / 2
            pos.append((cx + x * c - z * s_, cy + sy * ly / 2, cz + x * s_ + z * c))
        for q in quads:
            idx += [base + q[0], base + q[1], base + q[2], base + q[0], base + q[2], base + q[3]]
    b = GlbBuilder()
    prim = {"attributes": {"POSITION": b.accessor(np.array(pos, np.float32), "VEC3", minmax=True)},
            "indices": b.accessor(np.array(idx, np.uint16), "SCALAR", 5123)}
    b.doc["meshes"].append({"name": "Room", "primitives": [prim]})
    b.doc["scenes"][0]["nodes"].append(b.node(name="Room", mesh=0))
    return b.glb()


def hinged_room_glb(joint: str = "revolute") -> bytes:
    """room_glb's walls with the door leaf on its own hinge node: the node sits
    just inside the doorway at x=1.575, swung 70 degrees open into the room, and carries the
    `threews_physics` extras that make the exporter articulate it."""
    full = load_glb(room_glb())
    walls = np.array(full.accessor(full.doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]))[:40]
    widx = np.array(full.accessor(full.doc["meshes"][0]["primitives"][0]["indices"]))[:, 0][:180]
    leaf_w, leaf_h, leaf_t = 0.85, 2.07, 0.04
    corners = np.array([(sx * leaf_w / 2, sy * leaf_h / 2, sz * leaf_t / 2)
                        for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)], np.float32)
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    lidx = [i for q in quads for i in (q[0], q[1], q[2], q[0], q[2], q[3])]
    b = GlbBuilder()
    wall_prim = {"attributes": {"POSITION": b.accessor(walls.astype(np.float32), "VEC3", minmax=True)},
                 "indices": b.accessor(widx.astype(np.uint16), "SCALAR", 5123)}
    leaf_prim = {"attributes": {"POSITION": b.accessor(corners, "VEC3", minmax=True)},
                 "indices": b.accessor(np.array(lidx, np.uint16), "SCALAR", 5123)}
    b.doc["meshes"] += [{"name": "Walls", "primitives": [wall_prim]}, {"name": "Leaf", "primitives": [leaf_prim]}]
    walls_node = b.node(name="Walls", mesh=0)
    leaf_node = b.node(name="Door 1 leaf", mesh=1, translation=[leaf_w / 2, 0, 0])
    half = math.radians(70) / 2
    hinge = b.node(name="Door 1 hinge", children=[leaf_node], translation=[1.575, 0.01 + leaf_h / 2, 3.0],
                   rotation=[0, math.sin(half), 0, math.cos(half)],
                   extras={"threews_physics": {"joint": joint, "axis": [0, 1, 0], "lower_deg": -70,
                                               "upper_deg": 20, "label": "door", "density": 500}})
    b.doc["scenes"][0]["nodes"] += [walls_node, hinge]
    return b.glb()


def blocked_open_floor(usd_path: str, height: float = 0.5) -> tuple[float, int]:
    """Fraction of open floor (more than 0.1 m from any visible surface) that
    a collider blocks at `height` above the floor, and the sample count."""
    import trimesh
    from pxr import Usd, UsdGeom, UsdPhysics

    stage = Usd.Stage.Open(usd_path)
    cache = UsdGeom.XformCache()
    colliders, visual = [], []
    for prim in stage.Traverse():
        if not prim.IsA(UsdGeom.Mesh):
            continue
        mesh = UsdGeom.Mesh(prim)
        pts = np.array(mesh.GetPointsAttr().Get(), dtype=float)
        m = np.array(cache.GetLocalToWorldTransform(prim)).T
        world = (np.c_[pts, np.ones(len(pts))] @ m.T)[:, :3]
        counts = np.array(mesh.GetFaceVertexCountsAttr().Get())
        flat = np.array(mesh.GetFaceVertexIndicesAttr().Get())
        tris, at = [], 0
        for n in counts:
            tris += [(flat[at], flat[at + k], flat[at + k + 1]) for k in range(1, n - 1)]
            at += n
        tm = trimesh.Trimesh(world, np.array(tris), process=False)
        if prim.HasAPI(UsdPhysics.CollisionAPI):
            approx = UsdPhysics.MeshCollisionAPI(prim).GetApproximationAttr().Get()
            colliders.append((approx == UsdPhysics.Tokens.convexHull, trimesh.convex.convex_hull(world)
                              if approx == UsdPhysics.Tokens.convexHull else tm))
        elif UsdGeom.Imageable(prim).ComputePurpose() != UsdGeom.Tokens.guide:
            visual.append(tm)
    allv = trimesh.util.concatenate(visual)
    lo, hi = allv.bounds
    gx, gy = np.meshgrid(np.linspace(lo[0], hi[0], 80), np.linspace(lo[1], hi[1], 60))
    pts = np.c_[gx.ravel(), gy.ravel(), np.full(gx.size, lo[2] + height)]
    open_floor = np.abs(trimesh.proximity.ProximityQuery(allv).signed_distance(pts)) > 0.1
    pts = pts[open_floor]
    inside = np.zeros(len(pts), bool)
    for solid, c in colliders:
        # A convex hull is a solid. An exact triangle mesh is only a surface to
        # PhysX, so a point is blocked by it when it is within the clearance.
        inside |= c.contains(pts) if solid else trimesh.proximity.ProximityQuery(c).signed_distance(pts) ** 2 < 0.01
    return float(inside.mean()), len(pts)


RINGS, SEG, HEIGHT, RADIUS = 9, 12, 1.6, 0.15


def column_geometry(y0: float, y1: float):
    """Open-ended cylinder from y0 to y1 with smooth normals."""
    pos, nrm, idx = [], [], []
    for r in range(RINGS):
        y = y0 + (y1 - y0) * r / (RINGS - 1)
        for s in range(SEG):
            a = 2 * math.pi * s / SEG
            pos.append((RADIUS * math.cos(a), y, RADIUS * math.sin(a)))
            nrm.append((math.cos(a), 0, math.sin(a)))
    for r in range(RINGS - 1):
        for s in range(SEG):
            a, bb = r * SEG + s, r * SEG + (s + 1) % SEG
            c, d = a + SEG, bb + SEG
            idx += [a, c, bb, bb, c, d]
    return np.array(pos, np.float32), np.array(nrm, np.float32), np.array(idx, np.uint16)


def skinned_glb() -> tuple[bytes, dict]:
    """Two meshes (lower and upper column halves) skinned to a 2-joint chain.

    Skin 1 is authored with an offset mesh space: its points are shifted by
    +0.25 on X and its inverse binds absorb that shift, so the two skins agree
    on joints but not on bind matrices. The animation bends the upper joint
    and drives one morph target on the upper mesh.
    """
    b = GlbBuilder()
    root = b.node(name="Armature", children=[])
    j0 = b.node(name="Hips", translation=[0, 0, 0], children=[])
    j1 = b.node(name="Spine", translation=[0, HEIGHT / 2, 0])
    b.doc["nodes"][j0]["children"].append(j1)
    b.doc["nodes"][root]["children"].append(j0)
    joints = [j0, j1]
    world_bind = [np.eye(4), np.eye(4)]
    world_bind[1][1, 3] = HEIGHT / 2
    offsets = [np.zeros(3), np.array([0.25, 0, 0])]
    meshes = []
    for part, (y0, y1) in enumerate(((0, HEIGHT / 2), (HEIGHT / 2, HEIGHT))):
        pos, nrm, idx = column_geometry(y0, y1)
        pos = pos + offsets[part].astype(np.float32)
        t = np.clip((pos[:, 1] - offsets[part][1]) / HEIGHT, 0, 1)
        w1 = np.clip((t - 0.25) / 0.5, 0, 1).astype(np.float32)
        weights = np.stack([1 - w1, w1, np.zeros_like(w1), np.zeros_like(w1)], axis=1)
        jidx = np.tile(np.array([0, 1, 0, 0], np.uint8), (len(pos), 1))
        shift = np.eye(4)
        shift[:3, 3] = -offsets[part]
        ibs = np.stack([np.linalg.inv(world_bind[i]) @ shift for i in range(2)]).astype(np.float32)
        ib_acc = b.accessor(ibs.transpose(0, 2, 1).reshape(2, 16).copy(), "MAT4")
        b.doc.setdefault("skins", []).append({"joints": joints, "inverseBindMatrices": ib_acc, "name": f"Skin{part}"})
        attrs = {"POSITION": b.accessor(pos, "VEC3", minmax=True), "NORMAL": b.accessor(nrm, "VEC3"),
                 "JOINTS_0": b.accessor(jidx, "VEC4", 5121), "WEIGHTS_0": b.accessor(weights, "VEC4")}
        prim = {"attributes": attrs, "indices": b.accessor(idx, "SCALAR", 5123)}
        mesh = {"name": f"Column{part}", "primitives": [prim]}
        if part == 1:
            bulge = np.zeros_like(pos)
            bulge[:, [0, 2]] = pos[:, [0, 2]] - offsets[part][[0, 2]]
            bulge *= 0.5 * (np.abs(pos[:, 1] - 1.2) < 0.15)[:, None]
            prim["targets"] = [{"POSITION": b.accessor(bulge.astype(np.float32), "VEC3", minmax=True)}]
            mesh["extras"] = {"targetNames": ["Bulge"]}
            mesh["weights"] = [0.0]
        b.doc["meshes"].append(mesh)
        meshes.append(b.node(name=f"Column{part}", mesh=part, skin=part))
    b.doc["scenes"][0]["nodes"] += [root, *meshes]
    times = np.array([[0.0], [0.5], [1.0]], np.float32)
    ang = np.radians([0.0, 40.0, 0.0])
    rots = np.array([[0, 0, math.sin(a / 2), math.cos(a / 2)] for a in ang], np.float32)
    wts = np.array([[0.0], [1.0], [0.0]], np.float32)
    t_acc = b.accessor(times, "SCALAR", minmax=True)
    b.doc["animations"] = [{"name": "Bend", "samplers": [
        {"input": t_acc, "output": b.accessor(rots, "VEC4"), "interpolation": "LINEAR"},
        {"input": t_acc, "output": b.accessor(wts.reshape(-1, 1), "SCALAR"), "interpolation": "LINEAR"}],
        "channels": [{"sampler": 0, "target": {"node": j1, "path": "rotation"}},
                     {"sampler": 1, "target": {"node": meshes[1], "path": "weights"}}]}]
    return b.glb(), {"joints": joints, "spine": j1}


# ------------------------------------------------------------------ tests
class ExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="usd-export-test-")
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)

    def out(self, name: str) -> str:
        return os.path.join(self.tmp, name)

    def assert_validated(self, rep: dict):
        v = rep["validation"]
        for kind in ("usd", "usdz"):
            for tool in ("usdchecker", "asset_validator"):
                self.assertEqual(v[kind][tool]["errors"], [], f"{kind} {tool} errors")
        self.assertTrue(v["passed"])

    def test_box_prop_is_simulation_ready(self):
        from pxr import Usd, UsdGeom, UsdPhysics, UsdSemantics

        stages = []
        rep = export_glb(box_glb(size=0.6), self.out("box"), ExportOptions(prompt="a wooden crate"), on_stage=stages.append)
        self.assertEqual(stages, ["converting", "physics", "packaging", "validating"])
        self.assert_validated(rep)
        self.assertEqual(rep["semantics"]["label"], "box")
        # 0.6 m is the box class size, so native size is kept and mass is exact.
        self.assertEqual(rep["scale"]["method"], "native")
        dens = rep["semantics"]["density"]
        self.assertAlmostEqual(rep["physics"]["mass_kg"], dens * 0.216, places=2)
        self.assertIn("watertight", rep["physics"]["mass_method"])
        self.assertEqual(rep["physics"]["collision"]["tool"], "CoACD")

        stage = Usd.Stage.Open(self.out("box/asset.usd"))
        self.assertEqual(UsdGeom.GetStageUpAxis(stage), UsdGeom.Tokens.z)
        self.assertEqual(UsdGeom.GetStageMetersPerUnit(stage), 1.0)
        root = stage.GetDefaultPrim()
        self.assertTrue(root.HasAPI(UsdPhysics.RigidBodyAPI))
        self.assertTrue(root.HasAPI(UsdPhysics.MassAPI))
        labels = UsdSemantics.LabelsAPI(root, "class").GetLabelsAttr().Get()
        self.assertEqual(list(labels), ["box"])
        hulls = [p for p in stage.Traverse() if p.HasAPI(UsdPhysics.CollisionAPI)]
        self.assertGreaterEqual(len(hulls), 1)
        bbox = UsdGeom.BBoxCache(Usd.TimeCode.Default(), [UsdGeom.Tokens.default_]).ComputeWorldBound(root).ComputeAlignedRange()
        self.assertAlmostEqual(bbox.GetMin()[2], 0.0, places=4)  # stands on the ground plane
        self.assertAlmostEqual(bbox.GetMax()[2], 0.6, places=4)
        self.assertTrue(stage.GetRootLayer().customLayerData["threews"]["physics"]["mass_method"])

    def test_box_keeps_its_material_and_texture(self):
        # Scale is checked above; this pins the other half of a faithful export:
        # the glTF base color texture and PBR factors reach UsdPreviewSurface,
        # and the texture travels inside the USDZ rather than as a dangling path.
        import zipfile

        from pxr import Usd, UsdGeom, UsdShade

        export_glb(box_glb(size=0.6), self.out("box-mat"), ExportOptions(prompt="a wooden crate"))
        stage = Usd.Stage.Open(self.out("box-mat/asset.usd"))
        meshes = [p for p in stage.Traverse() if p.IsA(UsdGeom.Mesh) and "Collision" not in str(p.GetPath())]
        self.assertTrue(meshes)
        material, _ = UsdShade.MaterialBindingAPI(meshes[0]).ComputeBoundMaterial()
        self.assertTrue(material, "the box mesh is bound to a material")
        self.assertEqual(material.GetPrim().GetName(), "Wood")
        surface = material.ComputeSurfaceSource()[0]
        self.assertEqual(surface.GetIdAttr().Get(), "UsdPreviewSurface")
        self.assertAlmostEqual(surface.GetInput("roughness").Get(), 0.7, places=4)
        self.assertAlmostEqual(surface.GetInput("metallic").Get(), 0.0, places=4)
        diffuse = surface.GetInput("diffuseColor").GetConnectedSources()[0]
        tex = UsdShade.Shader(diffuse[0].source.GetPrim())
        self.assertEqual(tex.GetIdAttr().Get(), "UsdUVTexture")
        tex_path = tex.GetInput("file").Get().path.lstrip("./")
        self.assertTrue(tex_path.startswith("textures/"))
        with zipfile.ZipFile(self.out("box-mat/asset.usdz")) as z:
            self.assertIn(tex_path, z.namelist())

    def test_implausible_size_is_rescaled_to_class_size(self):
        # Text to 3D models fit output into a box of a unit or two; a 1.87 m mug is not a mug.
        rep = export_glb(box_glb(size=1.87), self.out("mug"), ExportOptions(prompt="ceramic coffee mug", validate=False))
        cls = semantics.classify("ceramic coffee mug", None).cls
        self.assertEqual(rep["scale"]["method"], "category-typical-size")
        self.assertAlmostEqual(max(rep["stats"]["size_m"]), cls.size_m, places=3)
        self.assertAlmostEqual(rep["physics"]["mass_kg"], cls.density * cls.size_m ** 3, places=3)

    def test_caller_overrides_win(self):
        rep = export_glb(box_glb(), self.out("override"), ExportOptions(
            prompt="a wooden crate", label="pallet", size_m=2.0, density_kg_m3=500, validate=False))
        self.assertEqual(rep["semantics"]["label"], "pallet")
        self.assertEqual(rep["scale"]["method"], "caller-size")
        self.assertAlmostEqual(max(rep["stats"]["size_m"]), 2.0, places=3)
        self.assertAlmostEqual(rep["physics"]["mass_kg"], 500 * 8.0, places=1)

    def test_skinned_animated_export_matches_gltf_skinning(self):
        from pxr import Usd, UsdGeom, UsdSkel, Vt

        glb, info = skinned_glb()
        rep = export_glb(glb, self.out("skinned"), ExportOptions(prompt="character", category="avatar"))
        self.assert_validated(rep)
        self.assertTrue(rep["rigged"])
        self.assertTrue(rep["animated"])
        self.assertEqual(rep["stats"]["skeletons"], 2)   # bind matrices differ
        self.assertEqual(rep["stats"]["joints"], 2)
        self.assertEqual(rep["stats"]["animations"], 1)  # one SkelAnimation drives both
        self.assertEqual(rep["stats"]["blend_shapes"], 1)
        self.assertEqual(rep["physics"]["body"].split()[0], "kinematic")

        stage = Usd.Stage.Open(self.out("skinned/asset.usd"))
        root = UsdSkel.Root(stage.GetDefaultPrim())
        self.assertTrue(root)
        anims = [p for p in stage.Traverse() if p.IsA(UsdSkel.Animation)]
        self.assertEqual(len(anims), 1)

        from gltf_to_usd import Converter, ExportReport, _apply, _posed_world, placement
        from gltf_reader import load_glb as _load

        conv = Converter(_load(glb), ExportReport())
        prims = conv.collect_primitives()
        k = placement(conv.rest_world_points(prims), rep["stats"]["scale"])
        anim = conv.doc["animations"][0]
        by = {}
        for ch in anim["channels"]:
            if ch["target"]["path"] == "weights":
                continue
            smp = anim["samplers"][ch["sampler"]]
            by.setdefault(ch["target"]["node"], []).append(
                (ch["target"]["path"], conv.g.accessor(smp["input"])[:, 0], conv.g.accessor(smp["output"]), "LINEAR"))
        cache = UsdSkel.Cache()
        cache.Populate(root, Usd.PrimDefaultPredicate)
        bindings = cache.ComputeSkelBindings(root, Usd.PrimDefaultPredicate)
        self.assertEqual(len(bindings), 2)
        for frame in (0, 15, 30):
            world = _posed_world(conv, by, set(by), frame / 30.0)
            bulge_w = 1.0 - abs(frame / 30.0 - 0.5) * 2
            for binding in bindings:
                sq = cache.GetSkelQuery(binding.GetSkeleton())
                xf = sq.ComputeSkinningTransforms(Usd.TimeCode(frame))
                for target in binding.GetSkinningTargets():
                    prim = target.GetPrim()
                    part = int(prim.GetName()[-1])
                    p = prims[part]
                    pts = np.array(UsdGeom.Mesh(prim).GetPointsAttr().Get(), dtype=np.float64)
                    if part == 1:
                        # blend shapes apply before skinning, in the authored point space
                        bs = UsdSkel.BlendShape(stage.GetPrimAtPath(prim.GetPath().AppendChild("Bulge")))
                        ids = np.array(bs.GetPointIndicesAttr().Get())
                        pts[ids] += bulge_w * np.array(bs.GetOffsetsAttr().Get())
                    vp = Vt.Vec3fArray.FromNumpy(pts.astype(np.float32))
                    self.assertTrue(target.ComputeSkinnedPoints(xf, vp, Usd.TimeCode(frame)))
                    got = np.array(vp)
                    ib = conv.inverse_binds(p.skin)
                    skin = conv.doc["skins"][p.skin]
                    jm = np.stack([world[j] @ ib[i] for i, j in enumerate(skin["joints"])])
                    src = p.points.copy()
                    if part == 1:
                        src = src + bulge_w * p.targets[0][1]
                    w = p.weights / p.weights.sum(axis=1, keepdims=True)
                    hom = np.c_[src, np.ones(len(src))]
                    ref = sum(w[:, c:c + 1] * np.einsum("vij,vj->vi", jm[p.joints[:, c]], hom)[:, :3]
                              for c in range(p.joints.shape[1]))
                    err = np.abs(got - _apply(k, ref)).max()
                    self.assertLess(err, 1e-4, f"frame {frame} part {part} skinning error {err}")

    def test_draco_input_is_refused_with_a_reason(self):
        b = GlbBuilder()
        b.doc["extensionsRequired"] = ["KHR_draco_mesh_compression"]
        b.doc["extensionsUsed"] = ["KHR_draco_mesh_compression"]
        with self.assertRaises(InputFormatError) as ctx:
            load_glb(b.glb())
        self.assertIn("draco", str(ctx.exception).lower())

    def test_label_naming_a_known_class_takes_its_physics(self):
        # A caller may send label "building" and no prompt. A building is a
        # static collider; it must not export as a dynamic body that falls.
        from pxr import Usd, UsdPhysics

        rep = export_glb(room_glb(), self.out("room-label"), ExportOptions(label="building", size_m=4.2, validate=False))
        self.assertEqual(rep["semantics"]["label"], "building")
        self.assertTrue(rep["semantics"]["static_body"])
        self.assertEqual(rep["semantics"]["source"], "label")
        self.assertIsNone(rep["physics"].get("mass_kg"))
        stage = Usd.Stage.Open(self.out("room-label/asset.usd"))
        self.assertFalse(stage.GetDefaultPrim().HasAPI(UsdPhysics.RigidBodyAPI))

    def test_real_scale_building_keeps_its_size(self):
        # A measured plan or a CAD export is already in meters. Buildings run
        # from a 3 m shed to a tower, so a real-scale one is never squeezed to
        # the class's typical 8 m; only generator output (a 1 to 2 unit box) is.
        cases = [("room", room_glb(), 4.2), ("hall", box_glb(size=15.0), 15.0), ("tower", box_glb(size=120.0), 120.0)]
        for name, glb, size in cases:
            rep = export_glb(glb, self.out(f"building-{name}"), ExportOptions(label="building", validate=False))
            self.assertEqual(rep["scale"]["method"], "native", f"the {size} m {name} was rescaled")
            self.assertAlmostEqual(max(rep["stats"]["size_m"]), size, places=2)
        rep = export_glb(box_glb(size=1.0), self.out("building-gen"), ExportOptions(prompt="a small house", validate=False))
        self.assertEqual(rep["scale"]["method"], "category-typical-size")

    def test_static_building_keeps_rooms_and_doorways_open(self):
        # Convex hulls bridge door swings and seal doorways, so a robot could
        # not drive between rooms. Static colliders use the exact mesh.
        rep = export_glb(room_glb(), self.out("room"), ExportOptions(prompt="a small house", size_m=4.2))
        self.assert_validated(rep)
        self.assertTrue(rep["semantics"]["static_body"])
        blocked, samples = blocked_open_floor(self.out("room/asset.usd"))
        self.assertGreater(samples, 1000)
        self.assertEqual(blocked, 0.0, f"{blocked:.1%} of open floor is inside a collider")

    def test_hinged_door_swings_on_a_revolute_joint(self):
        # A hinge node marked with threews_physics extras must make the leaf its
        # own rigid body on a hinge that closes it into the doorway and opens
        # it to 90 degrees, while the walls stay one static collider that does
        # not include the door.
        from pxr import Gf, Usd, UsdGeom, UsdPhysics, UsdSemantics

        rep = export_glb(hinged_room_glb(), self.out("hinged"), ExportOptions(label="building"))
        self.assert_validated(rep)
        self.assertEqual(rep["scale"]["method"], "native")
        parts = rep["physics"]["articulated"]
        self.assertEqual(len(parts), 1)
        part = parts[0]
        self.assertEqual((part["joint"], part["label"], part["limits_deg"]), ("revolute", "door", [-70.0, 20.0]))
        self.assertAlmostEqual(part["mass_kg"], 0.85 * 2.07 * 0.04 * 500, delta=0.5)

        stage = Usd.Stage.Open(self.out("hinged/asset.usd"))
        root = stage.GetDefaultPrim()
        self.assertFalse(root.HasAPI(UsdPhysics.RigidBodyAPI))
        bodies = [p for p in stage.Traverse() if p.HasAPI(UsdPhysics.RigidBodyAPI)]
        self.assertEqual([str(p.GetPath()) for p in bodies], [part["path"]])
        door = bodies[0]
        self.assertEqual(UsdSemantics.LabelsAPI(door, "class").GetLabelsAttr().Get(), ["door"])
        self.assertAlmostEqual(UsdPhysics.MassAPI(door).GetMassAttr().Get(), part["mass_kg"], places=3)
        hulls = [p for p in Usd.PrimRange(door) if p.HasAPI(UsdPhysics.CollisionAPI)]
        self.assertEqual(len(hulls), 1)
        self.assertEqual(UsdPhysics.MeshCollisionAPI(hulls[0]).GetApproximationAttr().Get(), "convexHull")

        statics = [p for p in stage.Traverse() if p.HasAPI(UsdPhysics.CollisionAPI)
                   and UsdPhysics.MeshCollisionAPI(p).GetApproximationAttr().Get() == "none"]
        self.assertEqual(len(statics), 1)
        self.assertEqual(len(UsdGeom.Mesh(statics[0]).GetFaceVertexCountsAttr().Get()), 60, "door is in the static collider")
        # The leaf hangs in its doorway with millimetres to spare, closer than
        # any solver's contact offset, so it must not collide with its own
        # walls (Newton and PhysX ignore joint collisionEnabled against a
        # static parent). The joint limits keep it inside the opening.
        self.assertTrue(door.HasAPI(UsdPhysics.FilteredPairsAPI), "door collides with its own door frame")
        self.assertEqual(UsdPhysics.FilteredPairsAPI(door).GetFilteredPairsRel().GetTargets(), [statics[0].GetPath()])
        self.assertEqual(part["filtered_against"], [str(statics[0].GetPath())])

        joints = [UsdPhysics.RevoluteJoint(p) for p in stage.Traverse() if p.IsA(UsdPhysics.RevoluteJoint)]
        self.assertEqual(len(joints), 1)
        j = joints[0]
        self.assertEqual(j.GetBody0Rel().GetTargets(), [root.GetPath()])
        self.assertEqual(j.GetBody1Rel().GetTargets(), [door.GetPath()])
        self.assertEqual((j.GetLowerLimitAttr().Get(), j.GetUpperLimitAttr().Get()), (-70.0, 20.0))
        self.assertGreater(UsdPhysics.DriveAPI(j.GetPrim(), "angular").GetDampingAttr().Get(), 0)
        axis_tok = j.GetAxisAttr().Get()
        unit = Gf.Vec3d(*{"X": (1, 0, 0), "Y": (0, 1, 0), "Z": (0, 0, 1)}[axis_tok])
        axis = np.array(Gf.Rotation(j.GetLocalRot1Attr().Get()).TransformDir(unit))
        self.assertTrue(np.allclose(np.abs(axis), (0, 0, 1), atol=1e-5), f"hinge axis {axis} is not vertical")
        self.assertTrue(np.allclose(j.GetLocalPos0Attr().Get(), j.GetLocalPos1Attr().Get(), atol=1e-6))

        # Rotating the leaf to the lower limit closes it into the doorway: it
        # lies along the wall (final X), level with the hinge.
        anchor = np.array(j.GetLocalPos1Attr().Get(), dtype=float)
        pts = []
        cache = UsdGeom.XformCache()
        for p in Usd.PrimRange(door):
            if p.IsA(UsdGeom.Mesh) and UsdGeom.Imageable(p).ComputePurpose() != UsdGeom.Tokens.guide:
                m = np.array(cache.GetLocalToWorldTransform(p)).T
                v = np.array(UsdGeom.Mesh(p).GetPointsAttr().Get(), dtype=float)
                pts.append((np.c_[v, np.ones(len(v))] @ m.T)[:, :3])
        pts = np.concatenate(pts)
        rot = np.array(Gf.Matrix3d(Gf.Rotation(Gf.Vec3d(*axis), -70.0)).GetTranspose())
        closed = (pts - anchor) @ rot.T + anchor
        self.assertLess(np.ptp(closed[:, 1]), 0.045, "closed leaf is not flat in the wall line")
        self.assertAlmostEqual(float(closed[:, 1].mean()), float(anchor[1]), delta=0.005)
        self.assertGreater(closed[:, 0].min(), anchor[0] - 0.03)
        self.assertAlmostEqual(float(np.ptp(closed[:, 0])), 0.85, delta=0.03)

        blocked, _ = blocked_open_floor(self.out("hinged/asset.usd"))
        self.assertEqual(blocked, 0.0)

    def test_hinge_extras_on_a_moving_object_are_left_as_geometry(self):
        # A rigid body cannot carry a jointed part in this exporter; a chair
        # with hinge extras exports as one body and says why.
        rep = export_glb(hinged_room_glb(), self.out("hinged-chair"), ExportOptions(label="chair", size_m=1.0, validate=False))
        self.assertEqual(rep["physics"].get("articulated", []), [])
        self.assertTrue(any("hinge" in w for w in rep["warnings"]), rep["warnings"])

    def test_unknown_joint_type_is_left_as_geometry(self):
        rep = export_glb(hinged_room_glb(joint="ball"), self.out("hinged-ball"), ExportOptions(label="building", validate=False))
        self.assertEqual(rep["physics"].get("articulated", []), [])
        self.assertTrue(any("ball" in w for w in rep["warnings"]), rep["warnings"])

    def colored_box(self, *, textured: bool, factor=None, alpha_mode=None) -> bytes:
        g = load_glb(box_glb(size=0.6))
        b = GlbBuilder()
        b.doc, b.bin = g.doc, bytearray(g.bin)
        rgba = np.tile(np.array([0.5, 0.5, 0.5, 0.5], np.float32), (24, 1))
        b.doc["meshes"][0]["primitives"][0]["attributes"]["COLOR_0"] = b.accessor(rgba, "VEC4")
        mat = b.doc["materials"][0]
        if not textured:
            del mat["pbrMetallicRoughness"]["baseColorTexture"]
        if factor:
            mat["pbrMetallicRoughness"]["baseColorFactor"] = factor
        if alpha_mode:
            mat["alphaMode"] = alpha_mode
        return b.glb()

    def test_vertex_colors_the_material_cannot_show_are_reported(self):
        rep = export_glb(self.colored_box(textured=True, alpha_mode="BLEND"), self.out("colors-tex"),
                         ExportOptions(validate=False))
        self.assertEqual(set(rep["unmapped_material_features"]), {"COLOR_0", "COLOR_0 alpha"})
        rep = export_glb(self.colored_box(textured=False), self.out("colors"), ExportOptions(validate=False))
        self.assertEqual(rep["unmapped_material_features"], {})  # shown, and glTF ignores alpha when opaque

    def test_vertex_colors_are_multiplied_by_the_base_color_factor(self):
        from pxr import Usd, UsdGeom

        export_glb(self.colored_box(textured=False, factor=[1, 0.5, 0, 1]), self.out("colors-factor"),
                   ExportOptions(validate=False))
        stage = Usd.Stage.Open(self.out("colors-factor/asset.usd"))
        mesh = next(p for p in stage.Traverse() if p.GetName() == "Box" and p.IsA(UsdGeom.Mesh))
        color = UsdGeom.PrimvarsAPI(mesh).GetPrimvar("displayColor").Get()
        self.assertTrue(np.allclose(color[0], (0.5, 0.25, 0.0)), color[0])

    def test_source_is_recorded_without_its_private_parts(self):
        rep = export_glb(box_glb(), self.out("source"), ExportOptions(
            source_url="https://user:pw@example.com:8443/a/model.glb?X-Signature=secret#x", validate=False))
        self.assertEqual(rep["source"]["url"], "https://example.com:8443/a/model.glb")
        with open(self.out("source/asset.usda")) as fh:
            self.assertNotIn("secret", fh.read())
        self.assertEqual(source_name("/home/someone/private/model.glb"), "model.glb")


class CommandLineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="usd-export-cli-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.glb = os.path.join(self.tmp, "model.glb")

    def run_cli(self, data: bytes, *args) -> tuple[int, str]:
        with open(self.glb, "wb") as fh:
            fh.write(data)
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            code = export_main([self.glb, os.path.join(self.tmp, "out"), "--no-validate", *args])
        return code, err.getvalue()

    def test_an_existing_output_folder_is_kept(self):
        out = os.path.join(self.tmp, "out")
        os.makedirs(out)
        with open(os.path.join(out, "notes.txt"), "w") as fh:
            fh.write("mine")
        for _ in range(2):  # the second run writes over the first one's files
            self.assertEqual(self.run_cli(box_glb(), "--prompt", "a crate")[0], 0)
        with open(os.path.join(out, "notes.txt")) as fh:
            self.assertEqual(fh.read(), "mine")
        with open(os.path.join(out, "asset.usda")) as fh:
            self.assertNotIn(self.tmp, fh.read())  # no local path in the asset

    def test_bad_input_is_a_message_not_a_traceback(self):
        code, err = self.run_cli(b"not a glb, but long enough to read a header")
        self.assertEqual(code, 2)
        self.assertIn("not a binary glTF", err)


class SemanticsTests(unittest.TestCase):
    def test_prompt_classification(self):
        c = semantics.classify("a weathered wooden chair with armrests", None)
        self.assertEqual((c.cls.label, c.cls.group, c.source), ("chair", "furniture", "prompt"))
        self.assertEqual(semantics.classify("red sports car", None).cls.group, "vehicle")
        self.assertEqual(semantics.classify("ceramic coffee mug", None).cls.label, "cup")

    def test_head_noun_beats_a_modifier_noun(self):
        # "basketball" modifies "sneakers"; the object is footwear, not a ball.
        c = semantics.classify("a pair of retro chunky-sole basketball sneakers in black and gold", None)
        self.assertEqual(c.cls.label, "shoe")
        self.assertEqual(semantics.classify("a dining table with a chair", None).cls.label, "table")
        self.assertEqual(semantics.classify("upholstered dining chair, dark wood frame", None).cls.label, "chair")
        self.assertEqual(semantics.classify("Stylized flying squirrel standing on all four legs", None).cls.group, "animal")

    def test_small_vehicles_are_not_cars(self):
        # A go-kart is a vehicle, but scaled as a 4.5 m car it would be wrong
        # by a factor of 2.5 in every axis (and its mass by far more).
        for prompt in ("a go-kart with roll bar, weathered post-apocalyptic", "racing kart", "dune buggy", "an ATV quad bike"):
            c = semantics.classify(prompt, "vehicle")
            self.assertEqual((c.cls.group, c.source), ("vehicle", "prompt"), prompt)
            self.assertLess(c.cls.size_m, 3.0, prompt)
        self.assertEqual(semantics.classify("golf cart", None).cls.label, "kart")

    def test_no_phrase_names_two_classes(self):
        phrases = [p for ps, _ in semantics._TABLE for p in ps]
        self.assertEqual(sorted(phrases), sorted(set(phrases)))
        self.assertEqual(semantics.classify("a notebook", None).cls.label, "laptop")

    def test_rigged_falls_back_to_avatar(self):
        c = semantics.classify("auto-rig", "avatar", rigged=True)
        self.assertEqual(c.cls.group, "character")

    def test_unknown_prompt_uses_generic_class(self):
        c = semantics.classify("zxqv", None)
        self.assertEqual(c.cls.label, semantics.GENERIC.label)

    def test_asset_name_is_a_valid_identifier(self):
        from pxr import Sdf

        for prompt in ("a wooden chair!", "3d model of a car", "", None, "日本の城"):
            name = semantics.asset_name(prompt, "chair")
            self.assertTrue(Sdf.Path.IsValidIdentifier(name), name)


class ServiceTests(unittest.TestCase):
    def test_task_key_is_content_addressed(self):
        import main

        a = main.ExportRequest(glb_url="https://example.com/a.glb", prompt="chair", creation_id="x")
        b = main.ExportRequest(glb_url="https://example.com/a.glb", prompt="chair", creation_id="y")
        c = main.ExportRequest(glb_url="https://example.com/a.glb", prompt="table")
        self.assertEqual(main.task_key(a), main.task_key(b))
        self.assertNotEqual(main.task_key(a), main.task_key(c))

    def test_request_requires_https(self):
        import main
        from pydantic import ValidationError

        with self.assertRaises(ValidationError):
            main.ExportRequest(glb_url="http://example.com/a.glb")
        with self.assertRaises(ValidationError):
            main.ExportRequest(glb_url="https://example.com/a.glb", size_m=-1)


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    sys.exit(0 if result.wasSuccessful() else 1)
