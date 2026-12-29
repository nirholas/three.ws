"""Reads what an OpenUSD asset says about its body: hulls, mass, inertia, labels.

Files the check cannot judge correctly are refused with the reason, because the
engine would load them anyway and give a wrong verdict.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from typing import Optional

import numpy as np
from pxr import Gf, Tf, Usd, UsdGeom, UsdPhysics

from checks import BodyProps, quat_to_matrix


@dataclass
class AssetInfo:
    root_path: str
    label: Optional[str]     # UsdSemantics "class" label of the root prim
    category: Optional[str]
    dynamic: bool            # has a rigid body that gravity moves
    kinematic: bool          # rigid body driven by animation, not by forces
    collision_meshes: int


def _label(prim: Usd.Prim, taxonomy: str) -> Optional[str]:
    attr = prim.GetAttribute(f"semantics:labels:{taxonomy}")
    vals = attr.Get() if attr and attr.HasAuthoredValue() else None
    return str(vals[0]) if vals else None


def _check_units(stage: Usd.Stage) -> None:
    """The engine assumes meters and kilograms, and the drop poses assume Z is up."""
    up = UsdGeom.GetStageUpAxis(stage)
    if up != UsdGeom.Tokens.z:
        raise ValueError(f"the stage is {up}-up; export it Z-up (upAxis = \"Z\"), or turn the asset and set upAxis")
    if not UsdGeom.StageHasAuthoredMetersPerUnit(stage):
        raise ValueError("the stage does not set metersPerUnit, which OpenUSD reads as centimeters; "
                         "set metersPerUnit = 1 if the asset is in meters")
    meters = UsdGeom.GetStageMetersPerUnit(stage)
    if not math.isclose(meters, 1.0, rel_tol=1e-6):
        raise ValueError(f"the stage has metersPerUnit = {meters:g}; export it in meters (metersPerUnit = 1)")
    kilograms = UsdPhysics.GetStageKilogramsPerUnit(stage)
    if not math.isclose(kilograms, 1.0, rel_tol=1e-6):
        raise ValueError(f"the stage has kilogramsPerUnit = {kilograms:g}; export it in kilograms (kilogramsPerUnit = 1)")


def _mass_frame(mass_api: UsdPhysics.MassAPI) -> tuple[Optional[np.ndarray], Optional[np.ndarray]]:
    """The authored center of mass and inertia tensor. OpenUSD marks a value the
    file leaves to the engine with -inf (center of mass) or zeros (the rest)."""
    com = np.asarray(mass_api.GetCenterOfMassAttr().Get(), dtype=np.float64)
    diagonal = np.asarray(mass_api.GetDiagonalInertiaAttr().Get(), dtype=np.float64)
    inertia = None
    if diagonal.any():
        axes = mass_api.GetPrincipalAxesAttr().Get()
        quat = (*axes.GetImaginary(), axes.GetReal())
        r = quat_to_matrix(quat) if any(quat) else np.eye(3)
        inertia = r @ np.diag(diagonal) @ r.T
    return (com if np.isfinite(com).all() else None), inertia


def refuse_outside_files(path: str) -> None:
    """OpenUSD opens any file a stage names. An uploaded one may only use itself."""
    try:
        stage = Usd.Stage.Open(path)
    except Tf.ErrorException:
        return  # read_asset gives the reason
    folder = os.path.dirname(os.path.realpath(path))
    for layer in stage.GetUsedLayers():
        real = layer.realPath
        if real and not os.path.realpath(real.split("[", 1)[0]).startswith(folder + os.sep):
            raise ValueError("the file refers to another file by its full path; package the asset as USDZ first")


def read_asset(path: str) -> tuple[Optional[BodyProps], AssetInfo]:
    """The body's physical description and what kind of body it is.

    Returns (None, info) when the default prim has no dynamic rigid body: a
    static collider or a kinematic character is not dropped.
    """
    try:
        stage = Usd.Stage.Open(path)
    except Tf.ErrorException as exc:
        raise ValueError("OpenUSD could not open this file; it is missing, damaged or not a USD file") from exc
    root = stage.GetDefaultPrim()
    if not root:
        raise ValueError("the stage has no default prim")

    has_body = root.HasAPI(UsdPhysics.RigidBodyAPI)
    rb = UsdPhysics.RigidBodyAPI(root)
    kinematic = bool(has_body and rb.GetKinematicEnabledAttr().Get())
    enabled = bool(has_body and rb.GetRigidBodyEnabledAttr().Get() is not False)

    cache = UsdGeom.XformCache()
    root_to_world = cache.GetLocalToWorldTransform(root)
    world_to_root = root_to_world.GetInverse()
    hull_points = []
    other_colliders = []
    collision_meshes = 0
    moving_parts = []
    for prim in Usd.PrimRange(root):
        if prim != root and prim.HasAPI(UsdPhysics.RigidBodyAPI):
            moving_parts.append(str(prim.GetPath()))
            continue
        if not prim.HasAPI(UsdPhysics.CollisionAPI):
            continue
        if not prim.IsA(UsdGeom.Mesh):
            other_colliders.append(f"{prim.GetPath()} ({prim.GetTypeName()})")
        else:
            collision_meshes += 1
            pts = UsdGeom.Mesh(prim).GetPointsAttr().Get()
            if not pts:
                continue
            m = np.array(cache.GetLocalToWorldTransform(prim) * world_to_root, dtype=np.float64)
            p = np.asarray(pts, dtype=np.float64)
            hull_points.append((np.c_[p, np.ones(len(p))] @ m)[:, :3])

    info = AssetInfo(
        root_path=str(root.GetPath()),
        label=_label(root, "class"),
        category=_label(root, "category"),
        dynamic=enabled and not kinematic,
        kinematic=kinematic,
        collision_meshes=collision_meshes,
    )
    if not info.dynamic:
        return None, info
    _check_units(stage)
    if not np.allclose(Gf.Transform(root_to_world).GetScale(), 1.0, atol=1e-4):
        raise ValueError("the root prim is scaled; apply the scale to the geometry first")
    if moving_parts:
        raise ValueError(f"only a single rigid body can be checked; {moving_parts[0]} moves on its own")
    if other_colliders:
        raise ValueError(f"only mesh colliders can be checked; convert {other_colliders[0]} to a mesh")
    if not hull_points:
        raise ValueError("the rigid body has no collision meshes")
    mass_api = UsdPhysics.MassAPI(root)
    mass = mass_api.GetMassAttr().Get()
    if not mass or mass <= 0:
        raise ValueError("the rigid body has no authored physics:mass")
    com, inertia = _mass_frame(mass_api)
    return BodyProps(np.concatenate(hull_points), float(mass), com, inertia), info
