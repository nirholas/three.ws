"""Synthetic assets in the exporter's exact layout, for the tests and the build gate.

A box authored the way workers/usd-export/physics.py authors a dynamic prop:
a Z-up meters stage whose default prim is an Xform with RigidBodyAPI and
MassAPI (mass, center of mass, diagonal inertia, principal axes),
UsdSemantics class and category labels, a visual mesh under Geometry and a
convex-hull collider bound to a physics material under Collisions.
"""

from __future__ import annotations

from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, UsdShade

_BOX_FACES = [4] * 6
_BOX_INDICES = [0, 1, 3, 2, 4, 6, 7, 5, 0, 4, 5, 1, 2, 3, 7, 6, 0, 2, 6, 4, 1, 5, 7, 3]


def _box_points(sx: float, sy: float, sz: float) -> list[Gf.Vec3f]:
    return [Gf.Vec3f(x, y, z) for x in (-sx / 2, sx / 2) for y in (-sy / 2, sy / 2) for z in (0.0, sz)]


def make_box_asset(path: str, size=(0.4, 0.3, 0.2), mass: float = 4.0, label: str = "box",
                   category: str = "container", rigid: bool = True, kinematic: bool = False,
                   static_body: bool = False) -> str:
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    stage.GetRootLayer().customLayerData = {"threews": {
        "exporter": "threews.usd.export.v1",
        "semantics": {"label": label, "group": category, "static_body": static_body}}}
    root = UsdGeom.Xform.Define(stage, "/Box")
    stage.SetDefaultPrim(root.GetPrim())
    prim = root.GetPrim()
    prim.ApplyAPI("SemanticsLabelsAPI", "class")
    prim.CreateAttribute("semantics:labels:class", Sdf.ValueTypeNames.TokenArray).Set([label])
    prim.ApplyAPI("SemanticsLabelsAPI", "category")
    prim.CreateAttribute("semantics:labels:category", Sdf.ValueTypeNames.TokenArray).Set([category])

    sx, sy, sz = size
    pts = _box_points(sx, sy, sz)
    vis = UsdGeom.Mesh.Define(stage, "/Box/Geometry/geometry_0")
    vis.CreatePointsAttr(pts)
    vis.CreateFaceVertexCountsAttr(_BOX_FACES)
    vis.CreateFaceVertexIndicesAttr(_BOX_INDICES)

    mat = UsdShade.Material.Define(stage, "/Box/Looks/PhysicsMaterial")
    pm = UsdPhysics.MaterialAPI.Apply(mat.GetPrim())
    pm.CreateStaticFrictionAttr(0.6)
    pm.CreateDynamicFrictionAttr(0.5)
    pm.CreateRestitutionAttr(0.05)
    pm.CreateDensityAttr(mass / (sx * sy * sz))

    hull = UsdGeom.Mesh.Define(stage, "/Box/Collisions/Hull_00")
    hull.CreatePointsAttr(pts)
    hull.CreateFaceVertexCountsAttr(_BOX_FACES)
    hull.CreateFaceVertexIndicesAttr(_BOX_INDICES)
    hull.CreatePurposeAttr(UsdGeom.Tokens.guide)
    UsdPhysics.CollisionAPI.Apply(hull.GetPrim())
    UsdPhysics.MeshCollisionAPI.Apply(hull.GetPrim()).CreateApproximationAttr(UsdPhysics.Tokens.convexHull)
    UsdShade.MaterialBindingAPI.Apply(hull.GetPrim()).Bind(mat, UsdShade.Tokens.weakerThanDescendants, "physics")

    if rigid:
        rb = UsdPhysics.RigidBodyAPI.Apply(prim)
        rb.CreateRigidBodyEnabledAttr(True)
        if kinematic:
            rb.CreateKinematicEnabledAttr(True)
        m = UsdPhysics.MassAPI.Apply(prim)
        m.CreateMassAttr(mass)
        m.CreateCenterOfMassAttr(Gf.Vec3f(0.0, 0.0, sz / 2))
        m.CreateDiagonalInertiaAttr(Gf.Vec3f(mass / 12 * (sy * sy + sz * sz), mass / 12 * (sx * sx + sz * sz),
                                             mass / 12 * (sx * sx + sy * sy)))
        m.CreatePrincipalAxesAttr(Gf.Quatf(1.0, 0.0, 0.0, 0.0))
    stage.GetRootLayer().Save()
    return path
