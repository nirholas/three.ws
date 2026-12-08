"""Collision, rigid body and mass for an exported asset (UsdPhysics).

Collision for anything that moves comes from CoACD (approximate convex
decomposition, MIT licensed, https://github.com/SarahWeiii/CoACD): the visual
mesh is split into a small set of convex hulls, each authored as a
guide-purpose UsdGeom.Mesh with PhysicsCollisionAPI and PhysicsMeshCollisionAPI
(approximation "convexHull"). Static bodies (architecture, terrain, trees)
collide on their exact triangle mesh instead (approximation "none"), so rooms
and doorways stay open.
Convex hulls are what every PhysX-class solver collides fastest and most
robustly; a raw triangle mesh cannot be a dynamic collider at all.

Mass = volume x effective density (semantics.py). Volume comes from the
visual mesh when it is watertight (exact), otherwise from the union of the
hulls (the solid the simulator actually collides with). Centre of mass and
the inertia tensor are computed from the same solid and diagonalised into
`physics:diagonalInertia` + `physics:principalAxes`, so the solver never has
to guess. Every number and the method behind it is written to
`customData["threews:physics"]` on the root prim and to the layer metadata.

Articulated parts (gltf_to_usd.ArticulatedPart: a door leaf on its hinge)
are only authored inside a static asset. Each becomes its own rigid body
with a convex hull collider and volume x density mass, tied to the asset (or
its enclosing part) by a UsdPhysics joint with the file's limits, plus an
angular drive with zero stiffness whose damping settles a swing in about
PART_SETTLE_S, the way hinge friction does. The static collider never
includes a part, so a door can swing through its doorway.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Optional

import numpy as np
from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, UsdShade, Vt

COACD_PARAMS = {
    "threshold": 0.08,
    "max_convex_hull": 24,
    "preprocess_mode": "auto",
    "preprocess_resolution": 50,
    "resolution": 2000,
    "mcts_nodes": 15,
    "mcts_iterations": 100,
    "mcts_max_depth": 2,
    "seed": 0,
}
# CoACD time grows with triangle count; above this the mesh is decimated by
# vertex clustering first. Collision needs shape, not texture-level detail.
MAX_COACD_TRIANGLES = 60000
# Static triangle-mesh colliders cook once and stay cheap at this size; only
# far denser scans are clustered down first.
MAX_STATIC_TRIANGLES = 400000
# Physics engines cut every convex collision hull down to this many vertices
# when they cook it: PhysX by default and Newton on import
# (Mesh.MAX_HULL_VERTICES). A CoACD hull on a curved model can carry thousands,
# so the hull that is simulated is smaller than the authored one (a measured
# chair rested on its reduced hulls with the authored ones 8.55 cm under the
# floor). Opt-in for now: capping changes the hulls, and with them the mass of
# non-watertight models, for callers who did not ask.
HULL_VERTEX_LIMIT = 64
# Time constant of the hinge damping on an articulated part: a pushed door
# slows to about a third of its speed in this many seconds.
PART_SETTLE_S = 1.5


@dataclass
class MassProps:
    mass: float
    volume: float
    center: np.ndarray
    inertia_diag: np.ndarray
    principal_axes: Gf.Quatf
    method: str
    inertia: np.ndarray            # (3,3) about the centre of mass, world axes


def _cluster_decimate(points: np.ndarray, tris: np.ndarray, target: int) -> tuple[np.ndarray, np.ndarray]:
    """Vertex-clustering decimation to roughly `target` triangles (shape-preserving, fast)."""
    lo, hi = points.min(axis=0), points.max(axis=0)
    size = float((hi - lo).max()) or 1.0
    cells = int(np.sqrt(target / 2.0) * 1.6)
    for _ in range(8):
        cell = size / max(cells, 4)
        key = np.floor((points - lo) / cell).astype(np.int64)
        uniq, inverse = np.unique(key, axis=0, return_inverse=True)
        inverse = inverse.reshape(-1)
        sums = np.zeros((len(uniq), 3))
        np.add.at(sums, inverse, points)
        counts = np.bincount(inverse, minlength=len(uniq))[:, None]
        new_pts = sums / counts
        new_tris = inverse[tris]
        keep = (new_tris[:, 0] != new_tris[:, 1]) & (new_tris[:, 1] != new_tris[:, 2]) & (new_tris[:, 0] != new_tris[:, 2])
        new_tris = new_tris[keep]
        if len(new_tris) <= target * 1.25:
            return new_pts, new_tris
        cells = int(cells * 0.8)
    return new_pts, new_tris


def cap_hull_vertices(verts: np.ndarray, limit: int, faces: Optional[np.ndarray] = None):
    """The convex hull of `verts` with at most `limit` vertices, all taken from `verts`.

    Qhull's TA option stops after adding that many points past the first
    simplex, keeping the points that extend the hull most: the reduction
    Newton applies on import, so a capped hull is the one an engine simulates.
    A hull already within the limit is returned untouched.
    """
    if len(verts) <= limit:
        if faces is None:
            return _convex_hull(verts)
        return verts, faces
    from scipy.spatial import ConvexHull, QhullError

    options = f"Qt TA{limit - 4}"
    try:
        hull = ConvexHull(verts, qhull_options=options)
    except QhullError:
        hull = ConvexHull(verts, qhull_options=options + " QJ")
    used = np.unique(hull.simplices)
    remap = np.full(len(verts), -1, dtype=np.int64)
    remap[used] = np.arange(len(used))
    kept = np.asarray(verts[used], dtype=np.float64)
    tris = remap[hull.simplices]
    # Qhull's simplices are unordered; wind each face outward from the hull centre.
    centre = kept.mean(axis=0)
    a, b, c = kept[tris[:, 0]], kept[tris[:, 1]], kept[tris[:, 2]]
    inward = np.einsum("ij,ij->i", np.cross(b - a, c - a), a - centre) < 0
    tris[inward] = tris[inward][:, [0, 2, 1]]
    return kept, tris.astype(np.int64)


def decompose(points: np.ndarray, tris: np.ndarray,
              hull_vertex_limit: Optional[int] = None) -> tuple[list, dict]:
    """CoACD convex decomposition. Returns ([(verts, faces)], info).

    With `hull_vertex_limit`, every hull with more vertices is capped to it
    (cap_hull_vertices); without it the hulls are CoACD's, unchanged.
    """
    import coacd

    coacd.set_log_level("error")
    from importlib.metadata import version

    info = {"tool": "CoACD", "version": version("coacd"), "params": dict(COACD_PARAMS)}
    src_pts, src_tris = points, tris
    if len(tris) > MAX_COACD_TRIANGLES:
        src_pts, src_tris = _cluster_decimate(points, tris, MAX_COACD_TRIANGLES)
        info["decimated_from_triangles"] = int(len(tris))
        info["decimated_to_triangles"] = int(len(src_tris))
    t0 = time.monotonic()
    mesh = coacd.Mesh(np.ascontiguousarray(src_pts, dtype=np.float64), np.ascontiguousarray(src_tris, dtype=np.int64))
    parts = coacd.run_coacd(mesh, **COACD_PARAMS)
    info["seconds"] = round(time.monotonic() - t0, 2)
    hulls = [(np.asarray(v, dtype=np.float64), np.asarray(f, dtype=np.int64)) for v, f in parts if len(f) >= 4]
    if not hulls:
        hulls = [_convex_hull(points)]
        info["fallback"] = "single convex hull (CoACD returned no parts)"
    if hull_vertex_limit:
        capped = [cap_hull_vertices(hv, hull_vertex_limit, faces=hf) for hv, hf in hulls]
        info["hull_vertex_limit"] = int(hull_vertex_limit)
        info["hulls_capped"] = sum(1 for (hv, _), (cv, _) in zip(hulls, capped) if cv is not hv)
        hulls = capped
    info["hulls"] = len(hulls)
    return hulls, info


def _convex_hull(points: np.ndarray):
    import trimesh

    h = trimesh.convex.convex_hull(points)
    return np.asarray(h.vertices, dtype=np.float64), np.asarray(h.faces, dtype=np.int64)


def _solid_props(points: np.ndarray, tris: np.ndarray):
    """Volume, centroid and inertia tensor (unit density) of a closed triangle mesh."""
    import trimesh

    m = trimesh.Trimesh(points, tris, process=False)
    if m.volume < 0:
        m.invert()
    return float(m.volume), np.asarray(m.center_mass, dtype=np.float64), np.asarray(m.moment_inertia, dtype=np.float64), m


def mass_properties(points: np.ndarray, tris: np.ndarray, hulls: list, density: float) -> MassProps:
    import trimesh

    visual = trimesh.Trimesh(points, tris, process=True)
    if visual.is_watertight and visual.is_winding_consistent and visual.volume > 1e-9:
        vol, com, inertia, _ = _solid_props(np.asarray(visual.vertices), np.asarray(visual.faces))
        method = "visual mesh volume (watertight)"
    else:
        vol, first_moment, inertia_sum = 0.0, np.zeros(3), np.zeros((3, 3))
        parts = []
        for hv, hf in hulls:
            v, c, i, _ = _solid_props(hv, hf)
            if v <= 0:
                continue
            parts.append((v, c, i))
            vol += v
            first_moment += v * c
        if vol <= 0:
            raise ValueError("collision hulls enclose no volume")
        com = first_moment / vol
        for v, c, i in parts:
            d = c - com
            # inertia (unit density) about the part centroid, shifted to the overall centroid
            inertia_sum += i + v * (np.dot(d, d) * np.eye(3) - np.outer(d, d))
        inertia = inertia_sum
        method = "sum of convex hull volumes (visual mesh is not watertight)"
    mass = vol * density
    inertia = inertia * density
    evals, evecs = np.linalg.eigh(inertia)
    if np.linalg.det(evecs) < 0:
        evecs[:, 0] = -evecs[:, 0]
    from gltf_reader import matrix_to_quat

    q = matrix_to_quat(evecs)  # x, y, z, w
    floor = mass * 1e-6
    evals = np.maximum(evals, floor)
    return MassProps(mass, vol, com, evals, Gf.Quatf(float(q[3]), float(q[0]), float(q[1]), float(q[2])), method, inertia)


def _author_collider(stage: Usd.Stage, path: Sdf.Path, verts: np.ndarray, faces: np.ndarray,
                     approximation: str, phys_mat: UsdShade.Material) -> None:
    mesh = UsdGeom.Mesh.Define(stage, path)
    mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(verts, dtype=np.float32)))
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(faces), 3, dtype=np.int32)))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(faces.reshape(-1).astype(np.int32)))
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreatePurposeAttr(UsdGeom.Tokens.guide)
    mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*verts.min(axis=0).tolist()), Gf.Vec3f(*verts.max(axis=0).tolist())]))
    mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(_face_normals_faceVarying(verts, faces)))
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.faceVarying)
    prim = mesh.GetPrim()
    UsdPhysics.CollisionAPI.Apply(prim)
    UsdPhysics.MeshCollisionAPI.Apply(prim).CreateApproximationAttr(approximation)
    UsdShade.MaterialBindingAPI.Apply(prim).Bind(phys_mat, UsdShade.Tokens.weakerThanDescendants, "physics")


def static_collision(points: np.ndarray, tris: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
    """The exact triangle mesh as a static collider, decimated only when huge.

    A body that never moves needs no convex hulls: PhysX collides static
    triangle meshes exactly (approximation "none"). Convex hulls of a building
    bridge door swings and wall corners and seal doorways, so a robot could not
    drive from room to room."""
    info = {"method": "exact triangle mesh (static body)", "approximation": "none"}
    if len(tris) > MAX_STATIC_TRIANGLES:
        points, tris = _cluster_decimate(points, tris, MAX_STATIC_TRIANGLES)
        info["decimated_to_triangles"] = int(len(tris))
    info["triangles"] = int(len(tris))
    return points, tris, info


def author_physics(stage: Usd.Stage, root_path: Sdf.Path, points: np.ndarray, tris: np.ndarray,
                   cls, *, kinematic: bool, parts=(), hull_vertex_limit: Optional[int] = None) -> dict:
    """Write collision, physics material, and for moving bodies a rigid body and mass. Returns the metadata record."""
    col_path = root_path.AppendChild("Collisions")
    UsdGeom.Xform.Define(stage, col_path)

    phys_mat_path = root_path.AppendChild("Looks").AppendChild("PhysicsMaterial")
    phys_mat = UsdShade.Material.Define(stage, phys_mat_path)
    pm = UsdPhysics.MaterialAPI.Apply(phys_mat.GetPrim())
    pm.CreateStaticFrictionAttr(float(cls.static_friction))
    pm.CreateDynamicFrictionAttr(float(cls.dynamic_friction))
    pm.CreateRestitutionAttr(float(cls.restitution))
    pm.CreateDensityAttr(float(cls.density))

    if cls.static_body:
        sv, sf, deco = static_collision(points, tris)
        static_path = col_path.AppendChild("Mesh")
        _author_collider(stage, static_path, sv, sf, UsdPhysics.Tokens.none, phys_mat)
    else:
        hulls, deco = decompose(points, tris, hull_vertex_limit=hull_vertex_limit)
        deco = {"method": "convex decomposition", **deco, "approximation": "convexHull"}
        for i, (hv, hf) in enumerate(hulls):
            _author_collider(stage, col_path.AppendChild(f"Hull_{i:02d}"), hv, hf, UsdPhysics.Tokens.convexHull, phys_mat)

    record = {
        "collision": deco,
        "material": cls.material,
        "density_kg_m3": cls.density,
        "static_friction": cls.static_friction,
        "dynamic_friction": cls.dynamic_friction,
        "restitution": cls.restitution,
    }
    root = stage.GetPrimAtPath(root_path)
    if cls.static_body:
        record["body"] = "static collider (no rigid body: architecture, terrain and trees do not move)"
        record["articulated"] = [author_part(stage, root_path, part, phys_mat, static_path) for part in parts]
        return record

    props = mass_properties(points, tris, hulls, cls.density)
    UsdPhysics.RigidBodyAPI.Apply(root)
    rb = UsdPhysics.RigidBodyAPI(root)
    rb.CreateRigidBodyEnabledAttr(True)
    if kinematic:
        rb.CreateKinematicEnabledAttr(True)
    _apply_mass(root, props)
    record.update({
        "body": "kinematic rigid body (animated character drives it)" if kinematic else "dynamic rigid body",
        "mass_kg": round(props.mass, 4),
        "volume_m3": round(props.volume, 6),
        "mass_method": f"volume x density; volume from {props.method}",
        "center_of_mass_m": [round(float(x), 4) for x in props.center],
        "diagonal_inertia_kg_m2": [float(f"{x:.6g}") for x in props.inertia_diag],
    })
    return record


def _apply_mass(prim: Usd.Prim, props: MassProps) -> None:
    mapi = UsdPhysics.MassAPI.Apply(prim)
    mapi.CreateMassAttr(float(props.mass))
    mapi.CreateCenterOfMassAttr(Gf.Vec3f(*props.center.tolist()))
    mapi.CreateDiagonalInertiaAttr(Gf.Vec3f(*props.inertia_diag.tolist()))
    mapi.CreatePrincipalAxesAttr(props.principal_axes)


def _joint_axis(axis: np.ndarray) -> tuple[str, Gf.Quatf]:
    """A joint axis token and the frame rotation that points it along `axis`."""
    for token, unit in (("X", (1, 0, 0)), ("Y", (0, 1, 0)), ("Z", (0, 0, 1))):
        if float(np.dot(axis, unit)) > 1 - 1e-9:
            return token, Gf.Quatf(1, 0, 0, 0)
    q = Gf.Rotation(Gf.Vec3d(1, 0, 0), Gf.Vec3d(*axis.tolist())).GetQuat()
    return "X", Gf.Quatf(q)


def author_part(stage: Usd.Stage, root_path: Sdf.Path, part, phys_mat: UsdShade.Material,
                static_collider: Optional[Sdf.Path] = None) -> dict:
    """One articulated part: rigid body, convex hull collider, mass, joint and hinge damping."""
    spec = part.spec
    pts = np.concatenate(part.points)
    offsets = np.cumsum([0] + [len(p) for p in part.points[:-1]])
    tris = np.concatenate([t + o for t, o in zip(part.tris, offsets)])
    hv, hf = _convex_hull(pts)
    _author_collider(stage, part.path.AppendChild("Collision"), hv, hf, UsdPhysics.Tokens.convexHull, phys_mat)
    props = mass_properties(pts, tris, [(hv, hf)], spec["density"])
    prim = stage.GetPrimAtPath(part.path)
    UsdPhysics.RigidBodyAPI.Apply(prim).CreateRigidBodyEnabledAttr(True)
    _apply_mass(prim, props)

    # Both bodies have identity transforms in the asset's frame, so the anchor
    # is the same point in each; the limits are measured from this pose.
    joint = UsdPhysics.RevoluteJoint.Define(stage, part.path.AppendChild("Joint"))
    joint.CreateBody0Rel().SetTargets([part.parent or root_path])
    joint.CreateBody1Rel().SetTargets([part.path])
    token, rot = _joint_axis(part.axis)
    joint.CreateAxisAttr(token)
    anchor = Gf.Vec3f(*part.anchor.tolist())
    joint.CreateLocalPos0Attr(anchor)
    joint.CreateLocalPos1Attr(anchor)
    joint.CreateLocalRot0Attr(rot)
    joint.CreateLocalRot1Attr(rot)
    joint.CreateLowerLimitAttr(float(spec["lower_deg"]))
    joint.CreateUpperLimitAttr(float(spec["upper_deg"]))
    joint.CreateCollisionEnabledAttr(False)
    # A door leaf hangs in its frame with millimetres to spare, closer than
    # any solver's contact offset, and solvers apply the joint's
    # collisionEnabled only between two bodies, not against static geometry.
    # So a part hinged on the building is filtered against the building's
    # static collider; its joint limits keep it inside the opening, and
    # every other body (a robot, a dropped box) still collides with it.
    filtered = []
    if static_collider is not None and part.parent is None:
        UsdPhysics.FilteredPairsAPI.Apply(prim).CreateFilteredPairsRel().SetTargets([static_collider])
        filtered.append(str(static_collider))

    # Moment of inertia about the hinge line (parallel axis theorem), and the
    # damping that settles a swing in PART_SETTLE_S. UsdPhysics angular drive
    # gains are per degree.
    a = part.axis
    r = props.center - part.anchor
    r_perp = r - np.dot(r, a) * a
    i_axis = float(a @ props.inertia @ a + props.mass * np.dot(r_perp, r_perp))
    damping_rad = i_axis / PART_SETTLE_S
    drive = UsdPhysics.DriveAPI.Apply(joint.GetPrim(), "angular")
    drive.CreateTypeAttr("force")
    drive.CreateStiffnessAttr(0.0)
    drive.CreateDampingAttr(float(damping_rad * np.pi / 180.0))
    drive.CreateTargetVelocityAttr(0.0)
    return {
        "path": str(part.path),
        "label": spec["label"],
        "joint": spec["joint"],
        "attached_to": str(part.parent or root_path),
        "anchor_m": [round(float(x), 4) for x in part.anchor],
        "axis": [round(float(x), 6) for x in part.axis],
        "limits_deg": [float(spec["lower_deg"]), float(spec["upper_deg"])],
        "mass_kg": round(props.mass, 4),
        "density_kg_m3": spec["density"],
        "inertia_about_axis_kg_m2": float(f"{i_axis:.6g}"),
        "damping_nm_s_per_rad": float(f"{damping_rad:.6g}"),
        "collision": "convex hull",
        "filtered_against": filtered,
    }


def _face_normals_faceVarying(v: np.ndarray, f: np.ndarray) -> np.ndarray:
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    n = np.cross(b - a, c - a)
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    n = n / np.where(ln == 0, 1, ln)
    return np.ascontiguousarray(np.repeat(n, 3, axis=0), dtype=np.float32)
