"""OpenUSD reading and scene authoring for the simulation checks (pxr, usd-core).

Reads what an exported asset says about its body (collision hulls, mass,
inertia, labels, whether it is meant to move) and writes the two scenes the
engines load:

  physics scene: Z-up meters, a PhysicsScene with gravity, a static ground
    box, and one reference to the asset per drop orientation, spaced so the
    drops never touch. ovphysx opens this file.

  sensor scene: the asset standing upright on the ground, a ring of cameras
    around it, lights, and one RenderProduct per camera with color, semantic
    segmentation, the semantic id map and distance to image plane. ovrtx opens
    this file.

pxr runs only in processes that never load ovstage: ovstage carries its own
USD and one process may hold only one USD image.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdPhysics, UsdRender, UsdShade

from checks import BodyProps, Placement

GROUND_LABEL = "ground"
GROUND_HALF_THICKNESS = 0.5
CAMERA_RING = 8
CAMERA_ELEVATION_DEG = 25.0
CAMERA_RESOLUTION = (512, 512)
CAMERA_FOCAL_MM = 35.0
CAMERA_APERTURE_MM = 36.0
RENDER_VARS = ("LdrColor", "SemanticSegmentation", "SemanticIdMap", "DistanceToImagePlaneSD")


@dataclass
class AssetInfo:
    root_path: str
    label: Optional[str]
    category: Optional[str]
    dynamic: bool        # has a rigid body that gravity moves
    kinematic: bool      # rigid body driven by animation, not by forces
    static_body: bool    # exported as a static collider (architecture, terrain, trees)
    collision_meshes: int
    articulated_parts: int
    exporter: Optional[str]


def _quat_xyzw(q) -> tuple[float, float, float, float]:
    im = q.GetImaginary()
    return (float(im[0]), float(im[1]), float(im[2]), float(q.GetReal()))


def _labels(prim: Usd.Prim, taxonomy: str) -> list[str]:
    attr = prim.GetAttribute(f"semantics:labels:{taxonomy}")
    vals = attr.Get() if attr and attr.HasAuthoredValue() else None
    return [str(v) for v in vals] if vals else []


def read_asset(path: str) -> tuple[BodyProps | None, AssetInfo]:
    """The body's physical description and what kind of body it is.

    Returns (None, info) for assets with no dynamic rigid body on the root:
    a static collider or a kinematic character is not dropped.
    """
    stage = Usd.Stage.Open(path)
    if stage is None:
        raise ValueError("the file is not a readable USD stage")
    root = stage.GetDefaultPrim()
    if not root:
        raise ValueError("the stage has no default prim")
    custom = (stage.GetRootLayer().customLayerData or {}).get("threews", {})
    semantics = custom.get("semantics", {}) if isinstance(custom, dict) else {}

    root_to_world = UsdGeom.XformCache().GetLocalToWorldTransform(root)
    world_to_root = root_to_world.GetInverse()
    cache = UsdGeom.XformCache()
    hull_points = []
    collision_meshes = 0
    articulated = 0
    for prim in Usd.PrimRange(root):
        if prim != root and prim.HasAPI(UsdPhysics.RigidBodyAPI):
            articulated += 1
            continue
        if prim.HasAPI(UsdPhysics.CollisionAPI) and prim.IsA(UsdGeom.Mesh):
            collision_meshes += 1
            pts = UsdGeom.Mesh(prim).GetPointsAttr().Get()
            if not pts:
                continue
            m = np.array(cache.GetLocalToWorldTransform(prim) * world_to_root, dtype=np.float64)
            p = np.asarray(pts, dtype=np.float64)
            hull_points.append((np.c_[p, np.ones(len(p))] @ m)[:, :3])

    has_body = root.HasAPI(UsdPhysics.RigidBodyAPI)
    rb = UsdPhysics.RigidBodyAPI(root)
    kinematic = bool(has_body and rb.GetKinematicEnabledAttr().Get())
    enabled = bool(has_body and rb.GetRigidBodyEnabledAttr().Get() is not False)
    labels = _labels(root, "class")
    categories = _labels(root, "category")
    info = AssetInfo(
        root_path=str(root.GetPath()),
        label=labels[0] if labels else semantics.get("label"),
        category=categories[0] if categories else semantics.get("group"),
        dynamic=enabled and not kinematic,
        kinematic=kinematic,
        static_body=bool(semantics.get("static_body")) or not has_body,
        collision_meshes=collision_meshes,
        articulated_parts=articulated,
        exporter=custom.get("exporter") if isinstance(custom, dict) else None,
    )
    if not info.dynamic:
        return None, info
    if not hull_points:
        raise ValueError("the rigid body has no collision meshes")
    mass_api = UsdPhysics.MassAPI(root)
    mass = mass_api.GetMassAttr().Get()
    if not mass or mass <= 0:
        raise ValueError("the rigid body has no authored physics:mass")
    com = mass_api.GetCenterOfMassAttr().Get()
    inertia = mass_api.GetDiagonalInertiaAttr().Get()
    axes = mass_api.GetPrincipalAxesAttr().Get()
    body = BodyProps(
        hull_points=np.concatenate(hull_points),
        mass_kg=float(mass),
        center_of_mass=np.asarray(com if com is not None else (0, 0, 0), dtype=np.float64),
        diagonal_inertia=np.asarray(inertia if inertia is not None else (0, 0, 0), dtype=np.float64),
        principal_axes_xyzw=_quat_xyzw(axes) if axes is not None else (0.0, 0.0, 0.0, 1.0),
    )
    return body, info


def _new_stage(path: str) -> Usd.Stage:
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    UsdPhysics.SetStageKilogramsPerUnit(stage, 1.0)
    world = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(world.GetPrim())
    return stage


def _label_both_schemas(prim: Usd.Prim, label: str) -> None:
    """Label a prim in OpenUSD UsdSemantics and in the Omniverse SemanticsAPI.

    Scene geometry this service adds (the ground) carries both, so the
    renderer returns at least one label whichever schema it reads. That makes
    the ground a control: if the ground's label comes back and the asset's
    does not, the asset's labels are the problem, not the renderer.
    """
    prim.ApplyAPI("SemanticsLabelsAPI", "class")
    prim.CreateAttribute("semantics:labels:class", Sdf.ValueTypeNames.TokenArray).Set([label])
    add_legacy_semantics(prim, label)


def add_legacy_semantics(prim: Usd.Prim, label: str) -> None:
    prim.AddAppliedSchema("SemanticsAPI:class")
    prim.CreateAttribute("semantic:class:params:semanticData", Sdf.ValueTypeNames.String).Set(label)
    prim.CreateAttribute("semantic:class:params:semanticType", Sdf.ValueTypeNames.String).Set("class")


def _ground(stage: Usd.Stage, center_x: float, length: float, width: float) -> None:
    ground = UsdGeom.Cube.Define(stage, "/World/Ground")
    ground.CreateSizeAttr(1.0)
    xf = UsdGeom.Xformable(ground)
    xf.AddTranslateOp().Set(Gf.Vec3d(center_x, 0.0, -GROUND_HALF_THICKNESS))
    xf.AddScaleOp().Set(Gf.Vec3f(length, width, 2 * GROUND_HALF_THICKNESS))
    ground.CreateDisplayColorAttr([Gf.Vec3f(0.42, 0.42, 0.44)])
    prim = ground.GetPrim()
    UsdPhysics.CollisionAPI.Apply(prim)
    mat = UsdShade.Material.Define(stage, "/World/GroundMaterial")
    pm = UsdPhysics.MaterialAPI.Apply(mat.GetPrim())
    pm.CreateStaticFrictionAttr(0.6)
    pm.CreateDynamicFrictionAttr(0.5)
    pm.CreateRestitutionAttr(0.0)
    UsdShade.MaterialBindingAPI.Apply(prim).Bind(mat, UsdShade.Tokens.weakerThanDescendants, "physics")
    _label_both_schemas(prim, GROUND_LABEL)


def _reference_asset(stage: Usd.Stage, path: str, asset_path: str, translate, quat_xyzw) -> Usd.Prim:
    """A wrapper Xform holding the pose, with the asset referenced beneath it.

    The pose lives on the wrapper so whatever transform the asset authors on
    its own root is kept, not overwritten.
    """
    wrapper = UsdGeom.Xform.Define(stage, path)
    wrapper.AddTranslateOp().Set(Gf.Vec3d(*translate))
    x, y, z, w = quat_xyzw
    wrapper.AddOrientOp().Set(Gf.Quatf(float(w), float(x), float(y), float(z)))
    body = stage.DefinePrim(f"{path}/Body")
    body.GetReferences().AddReference(asset_path)
    return body


def write_physics_scene(asset_path: str, placements: list[Placement], out_path: str) -> list[str]:
    """Author the drop scene; returns the world path of each dropped body, in order."""
    stage = _new_stage(out_path)
    scene = UsdPhysics.Scene.Define(stage, "/World/PhysicsScene")
    scene.CreateGravityDirectionAttr(Gf.Vec3f(0.0, 0.0, -1.0))
    scene.CreateGravityMagnitudeAttr(9.81)
    xs = [p.position[0] for p in placements]
    span = (max(xs) - min(xs)) if xs else 0.0
    _ground(stage, (max(xs) + min(xs)) / 2 if xs else 0.0, span + 40.0, 40.0)
    rel = _relative(asset_path, out_path)
    bodies = []
    for i, p in enumerate(placements):
        body = _reference_asset(stage, f"/World/Drop_{i}", rel, p.position, p.orientation.quat_xyzw)
        bodies.append(str(body.GetPath()))
    stage.GetRootLayer().Save()
    return bodies


def _relative(asset_path: str, scene_path: str) -> str:
    a, s = Path(asset_path).resolve(), Path(scene_path).resolve().parent
    try:
        return "./" + a.relative_to(s).as_posix()
    except ValueError:
        return a.as_posix()


def _look_at_quat(eye: np.ndarray, target: np.ndarray) -> Gf.Quatf:
    """Orientation for a USD camera (looks down its -Z, +Y up) at `eye` facing `target`."""
    fwd = target - eye
    fwd /= np.linalg.norm(fwd)
    z_axis = -fwd
    x_axis = np.cross(np.array([0.0, 0.0, 1.0]), z_axis)
    x_axis /= np.linalg.norm(x_axis)
    y_axis = np.cross(z_axis, x_axis)
    # USD multiplies row vectors, so the rows are where the camera's local axes land in world.
    m = Gf.Matrix4d(*x_axis, 0.0, *y_axis, 0.0, *z_axis, 0.0, 0.0, 0.0, 0.0, 1.0)
    return Gf.Quatf(m.ExtractRotation().GetQuat())


def camera_ring(center: np.ndarray, radius: float, count: int = CAMERA_RING,
                elevation_deg: float = CAMERA_ELEVATION_DEG) -> list[tuple[np.ndarray, np.ndarray]]:
    """Camera eye positions on a ring around `center`, each with the target it faces."""
    half_fov = math.atan((CAMERA_APERTURE_MM / 2) / CAMERA_FOCAL_MM)
    distance = 1.25 * radius / math.sin(half_fov)
    el = math.radians(elevation_deg)
    out = []
    for i in range(count):
        az = 2 * math.pi * i / count
        eye = center + distance * np.array([math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)])
        out.append((eye, center))
    return out


def write_sensor_scene(asset_path: str, body_points: np.ndarray, out_path: str,
                       legacy_label: Optional[str] = None) -> list[str]:
    """Author the camera-ring scene; returns the RenderProduct paths.

    `body_points` is any point set covering the asset in its own frame (the
    collision hulls, or the visual bounds for a static asset). With
    `legacy_label` the asset root also gets the Omniverse SemanticsAPI label,
    used only to diagnose a renderer that does not read UsdSemantics.
    """
    stage = _new_stage(out_path)
    lo, hi = body_points.min(axis=0), body_points.max(axis=0)
    lift = -float(lo[2])
    body = _reference_asset(stage, "/World/Asset", _relative(asset_path, out_path), (0.0, 0.0, lift), (0, 0, 0, 1))
    if legacy_label:
        add_legacy_semantics(body, legacy_label)
    center = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (hi[2] - lo[2]) / 2])
    radius = max(float(np.linalg.norm(hi - lo)) / 2, 0.05)
    _ground(stage, 0.0, max(20.0, 10 * radius), max(20.0, 10 * radius))

    dome = UsdLux.DomeLight.Define(stage, "/World/Lights/Dome")
    dome.CreateIntensityAttr(600.0)
    sun = UsdLux.DistantLight.Define(stage, "/World/Lights/Key")
    sun.CreateIntensityAttr(2500.0)
    sun.CreateAngleAttr(1.0)
    UsdGeom.Xformable(sun).AddRotateXYZOp().Set(Gf.Vec3f(45.0, 0.0, 35.0))

    UsdGeom.Scope.Define(stage, "/World/Cameras")
    stage.DefinePrim("/Render", "Scope")
    products = []
    for i, (eye, target) in enumerate(camera_ring(center, radius)):
        cam = UsdGeom.Camera.Define(stage, f"/World/Cameras/Cam_{i}")
        cam.CreateFocalLengthAttr(CAMERA_FOCAL_MM)
        cam.CreateHorizontalApertureAttr(CAMERA_APERTURE_MM)
        cam.CreateVerticalApertureAttr(CAMERA_APERTURE_MM)
        cam.CreateClippingRangeAttr(Gf.Vec2f(0.01, 1000.0))
        xf = UsdGeom.Xformable(cam)
        xf.AddTranslateOp().Set(Gf.Vec3d(*eye.tolist()))
        xf.AddOrientOp().Set(_look_at_quat(eye, target))
        product = UsdRender.Product.Define(stage, f"/Render/Cam_{i}")
        product.CreateResolutionAttr(Gf.Vec2i(*CAMERA_RESOLUTION))
        product.CreateCameraRel().SetTargets([cam.GetPath()])
        var_paths = []
        for name in RENDER_VARS:
            var = UsdRender.Var.Define(stage, product.GetPath().AppendChild(name))
            var.CreateSourceNameAttr(name)
            var_paths.append(var.GetPath())
        product.CreateOrderedVarsRel().SetTargets(var_paths)
        products.append(str(product.GetPath()))
    stage.GetRootLayer().Save()
    return products


def visual_points(path: str) -> np.ndarray:
    """Points of every mesh under the default prim, in the root's frame (for static assets)."""
    stage = Usd.Stage.Open(path)
    root = stage.GetDefaultPrim()
    world_to_root = UsdGeom.XformCache().GetLocalToWorldTransform(root).GetInverse()
    cache = UsdGeom.XformCache()
    pts = []
    for prim in Usd.PrimRange(root):
        if prim.IsA(UsdGeom.Mesh):
            p = UsdGeom.Mesh(prim).GetPointsAttr().Get()
            if p:
                m = np.array(cache.GetLocalToWorldTransform(prim) * world_to_root, dtype=np.float64)
                a = np.asarray(p, dtype=np.float64)
                pts.append((np.c_[a, np.ones(len(a))] @ m)[:, :3])
    if not pts:
        raise ValueError("the asset has no mesh geometry")
    return np.concatenate(pts)
