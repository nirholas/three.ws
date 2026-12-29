"""Will it print? Checks on the final mesh, with every formula written out.

- **Closed and manifold**: every edge is shared by exactly two faces, with
  consistent winding, so slicers see one solid with an inside and an outside.
- **Thinnest wall**: rays cast inward from points sampled over the surface
  measure the local thickness. The part fails if the 1st percentile is under
  the material's minimum wall, or if more than 0.3% of the samples are (a thin
  fin or tab on a thick part). A few thin samples below that warn, so a single
  sliver at a sharp corner doesn't fail a part.
- **Overhangs**: a face that points down more than 45 degrees past vertical
  needs support on FDM printers. Faces on the bed don't count.
- **Orientation**: each candidate pose (six axis-aligned ones and each large
  flat face down) is scored on overhang area, contact with the bed, and whether
  the axes the part is stretched or bent along in use would pull layers apart.
  FDM parts are weakest across layers, so that stress should run along them.
- **Bed fit**, **volume**, **filament** and **print time**, with the formulas
  in ``estimate()``.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field

import numpy as np
import trimesh

from .materials import Material

OVERHANG_DEG = 45.0
BED_TOLERANCE_MM = 0.05
WALL_SAMPLES = 3000
THIN_FAIL_SHARE = 0.003  # fail when more than this share of the samples is under the minimum
THIN_WARN_SAMPLES = 2  # warn from this many thin samples
NO_FIT = 1000.0  # added to a pose's score when it doesn't fit the bed
BIGGER_BED_GAIN = 10.0  # suggest a bigger printer only for a pose at least this much better
# Slicer assumptions for the estimates: two 0.45 mm perimeters and 4 x 0.2 mm top/bottom layers
# average to a 0.85 mm shell; 20% infill; 0.2 mm layers; 3 s per layer for travel and layer change.
SHELL_MM = 0.85
INFILL = 0.20
LAYER_MM = 0.2
LAYER_OVERHEAD_S = 3.0
FILAMENT_D_MM = 1.75

AXES = {"x": np.array([1.0, 0, 0]), "y": np.array([0, 1.0, 0]), "z": np.array([0, 0, 1.0])}


@dataclass
class Region:
    area_mm2: float
    center_mm: list[float]


@dataclass
class Pose:
    name: str
    rotation: list[list[float]]
    overhang_mm2: float
    overhang_share: float
    bed_contact_mm2: float
    height_mm: float
    size_mm: list[float]
    stress_across_layers: float  # 0: stress runs along the layers (strong); 1: across (weak)
    score: float


@dataclass
class Report:
    watertight: bool
    winding_consistent: bool
    non_manifold_edges: int
    open_edges: int
    bodies: int
    volume_mm3: float
    area_mm2: float
    thinnest_wall_mm: float
    thinnest_wall_at: list[float]
    min_wall_mm: float
    thin_share: float
    overhangs_as_modelled: list[Region]
    overhangs_best_pose: list[Region]
    best: Pose
    poses: list[Pose]
    orientation_reason: str
    bigger_bed: str  # a clearly better way up that only a bigger printer has room for, or ""
    fits_bed: bool
    bed_mm: list[float]
    estimate: dict[str, float]
    checks: list[dict[str, str]] = field(default_factory=list)

    @property
    def printable(self) -> bool:
        return all(c["status"] != "fail" for c in self.checks)

    def to_dict(self) -> dict[str, object]:
        out = asdict(self)
        out["printable"] = self.printable
        return out


# --- topology ---------------------------------------------------------------------------------


def edge_counts(mesh: trimesh.Trimesh) -> tuple[int, int]:
    """(non-manifold edges shared by 3+ faces, open edges with only one face)."""
    _unique, counts = np.unique(mesh.edges_sorted, axis=0, return_counts=True)
    return int((counts > 2).sum()), int((counts == 1).sum())


def components(count: int, pairs: np.ndarray) -> np.ndarray:
    """A component label for each of ``count`` items joined by ``pairs``: label propagation
    with pointer jumping, which converges in a few passes even on large meshes."""
    label = np.arange(count)
    if len(pairs) == 0:
        return label
    while True:
        before = label.copy()
        low = np.minimum(label[pairs[:, 0]], label[pairs[:, 1]])
        np.minimum.at(label, pairs[:, 0], low)
        np.minimum.at(label, pairs[:, 1], low)
        label = label[label]
        if (label == before).all():
            return label


def count_bodies(mesh: trimesh.Trimesh) -> int:
    """Connected pieces: faces that share an edge belong to the same piece."""
    return len(np.unique(components(len(mesh.faces), mesh.face_adjacency)))


# --- wall thickness ---------------------------------------------------------------------------


LEAF_TRIANGLES = 32


def _leaves(triangles: np.ndarray) -> list[np.ndarray]:
    """Split the triangles into small spatial groups: halve along the longest axis of the
    centroids until a group has at most ``LEAF_TRIANGLES``. A one-level bounding volume
    hierarchy, so each ray is tested only against triangles near its path."""
    centers = triangles.mean(axis=1)
    pending = [np.arange(len(triangles))]
    leaves = []
    while pending:
        index = pending.pop()
        if len(index) <= LEAF_TRIANGLES:
            leaves.append(index)
            continue
        c = centers[index]
        axis = int(np.argmax(c.max(axis=0) - c.min(axis=0)))
        order = index[np.argsort(c[:, axis], kind="stable")]
        half = len(order) // 2
        pending += [order[:half], order[half:]]
    return leaves


def _moller_trumbore(
    o: np.ndarray, d: np.ndarray, v0: np.ndarray, e1: np.ndarray, e2: np.ndarray
) -> np.ndarray:
    """Distance along each (ray, triangle) pair to the triangle, or inf for a miss."""
    p = np.cross(d, e2)
    det = np.einsum("...k,...k->...", p, e1)
    ok = np.abs(det) > 1e-12
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    s = o - v0
    u = np.einsum("...k,...k->...", s, p) * inv
    q = np.cross(s, e1)
    v = np.einsum("...k,...k->...", d, q) * inv
    t = np.einsum("...k,...k->...", e2, q) * inv
    hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-4)
    out: np.ndarray = np.where(hit, t, np.inf)
    return out


def _ray_hits(origins: np.ndarray, directions: np.ndarray, triangles: np.ndarray) -> np.ndarray:
    """Distance from each origin along its direction to the nearest triangle (inf for none).

    The triangles are grouped into small boxes (``_leaves``); a slab test finds the boxes each
    ray passes through, and Moller-Trumbore runs only on the triangles in those boxes. Time
    grows with the number of boxes a ray crosses, not with the size of the mesh.
    """
    best = np.full(len(origins), np.inf)
    if len(triangles) == 0 or len(origins) == 0:
        return best
    leaves = _leaves(triangles)
    padded = np.full((len(leaves), LEAF_TRIANGLES), -1)
    for i, leaf in enumerate(leaves):
        padded[i, : len(leaf)] = leaf
    lo = np.array([triangles[leaf].reshape(-1, 3).min(axis=0) for leaf in leaves]) - 1e-6
    hi = np.array([triangles[leaf].reshape(-1, 3).max(axis=0) for leaf in leaves]) + 1e-6
    v0 = triangles[:, 0]
    e1 = triangles[:, 1] - v0
    e2 = triangles[:, 2] - v0
    with np.errstate(divide="ignore", invalid="ignore"):
        inverse = 1.0 / directions
    chunk = max(1, 2_000_000 // len(leaves))
    for start in range(0, len(origins), chunk):
        o = origins[start : start + chunk]
        inv = inverse[start : start + chunk]
        with np.errstate(invalid="ignore"):
            t1 = (lo[None] - o[:, None]) * inv[:, None]
            t2 = (hi[None] - o[:, None]) * inv[:, None]
        # A zero direction component gives nan when the origin is on the slab edge: treat that
        # axis as no constraint.
        near = np.nan_to_num(np.minimum(t1, t2), nan=-np.inf).max(axis=2)
        far = np.nan_to_num(np.maximum(t1, t2), nan=np.inf).min(axis=2)
        rays, boxes = np.nonzero((far >= near) & (far > 0))
        if len(rays) == 0:
            continue
        tri = padded[boxes]  # (pairs, LEAF_TRIANGLES)
        valid = tri >= 0
        pair_ray = np.broadcast_to((rays + start)[:, None], tri.shape)[valid]
        tri = tri[valid]
        t = _moller_trumbore(origins[pair_ray], directions[pair_ray], v0[tri], e1[tri], e2[tri])
        # Pairs come out grouped by ray (np.nonzero is row-major), so reduce each run.
        hit_rays, first = np.unique(pair_ray, return_index=True)
        best[hit_rays] = np.minimum.reduceat(t, first)
    return best


def wall_thickness(
    mesh: trimesh.Trimesh, samples: int = WALL_SAMPLES, seed: int = 0
) -> tuple[np.ndarray, np.ndarray]:
    """Local thickness at points spread over the surface. Returns (thickness, points)."""
    points, face_index = trimesh.sample.sample_surface_even(mesh, samples, seed=seed)
    if len(points) < samples // 2:  # very small or thin parts: fall back to plain sampling
        points, face_index = trimesh.sample.sample_surface(mesh, samples, seed=seed)
    normals = mesh.face_normals[face_index]
    origins = points - normals * 1e-3
    thickness = _ray_hits(origins, -normals, mesh.triangles)
    finite = np.isfinite(thickness)
    return thickness[finite], points[finite]


# --- overhangs and orientation ----------------------------------------------------------------


def overhang_faces(mesh: trimesh.Trimesh, rotation: np.ndarray) -> np.ndarray:
    """Indices of faces that need support when the part is rotated by ``rotation``."""
    normals = mesh.face_normals @ rotation.T
    z = (mesh.triangles_center @ rotation.T)[:, 2]
    z_min = (mesh.vertices @ rotation.T)[:, 2].min()
    limit = -math.sin(math.radians(OVERHANG_DEG))
    on_bed = z <= z_min + BED_TOLERANCE_MM
    faces: np.ndarray = np.nonzero((normals[:, 2] < limit) & ~on_bed)[0]
    return faces


def overhang_regions(mesh: trimesh.Trimesh, faces: np.ndarray, limit: int = 8) -> list[Region]:
    """Group overhanging faces into connected regions, largest first."""
    if len(faces) == 0:
        return []
    chosen = np.zeros(len(mesh.faces), dtype=bool)
    chosen[faces] = True
    pairs = mesh.face_adjacency
    pairs = pairs[chosen[pairs[:, 0]] & chosen[pairs[:, 1]]]
    labels = components(len(mesh.faces), pairs)[faces]
    areas = mesh.area_faces[faces]
    centers = mesh.triangles_center[faces]
    regions = []
    for label in np.unique(labels):
        member = labels == label
        area = float(areas[member].sum())
        center = (centers[member] * areas[member, None]).sum(axis=0) / max(area, 1e-12)
        regions.append(Region(round(area, 2), [round(float(c), 2) for c in center]))
    regions.sort(key=lambda r: -r.area_mm2)
    return regions[:limit]


def rotation_to_bed(normal: np.ndarray) -> np.ndarray:
    """The rotation that turns ``normal`` to point straight down (-Z)."""
    a = normal / np.linalg.norm(normal)
    b = np.array([0.0, 0.0, -1.0])
    v = np.cross(a, b)
    c = float(a @ b)
    if np.linalg.norm(v) < 1e-9:
        return np.eye(3) if c > 0 else np.diag([1.0, -1.0, -1.0])
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    rotation: np.ndarray = np.eye(3) + k + k @ k * (1 / (1 + c))
    return rotation


def _candidate_normals(mesh: trimesh.Trimesh) -> list[tuple[str, np.ndarray]]:
    names = {
        (0, 0, -1): "as modelled (bottom down)",
        (0, 0, 1): "upside down (top down)",
        (0, -1, 0): "front face down",
        (0, 1, 0): "back face down",
        (-1, 0, 0): "left side down",
        (1, 0, 0): "right side down",
    }
    out = [(name, np.array(n, dtype=float)) for n, name in names.items()]
    # Large flat faces at other angles: group face normals and keep the biggest groups.
    rounded = np.round(mesh.face_normals, 2)
    groups, inverse = np.unique(rounded, axis=0, return_inverse=True)
    area = np.bincount(inverse.ravel(), weights=mesh.area_faces)
    for index in np.argsort(-area)[:6]:
        normal = groups[index] / np.linalg.norm(groups[index])
        if area[index] < 0.03 * mesh.area:
            continue
        if any(float(normal @ n) > 0.999 for _, n in out):
            continue
        tilt = ", ".join(f"{c:+.2f}" for c in normal)
        out.append((f"flat face ({tilt}) down", normal))
    return out


def score_poses(
    mesh: trimesh.Trimesh, stress_axes: Sequence[str], bed: tuple[float, float, float]
) -> list[Pose]:
    poses = []
    stressed = [AXES[a] for a in stress_axes if a in AXES]
    for name, normal in _candidate_normals(mesh):
        rotation = rotation_to_bed(normal)
        rotated = mesh.vertices @ rotation.T
        size = rotated.max(axis=0) - rotated.min(axis=0)
        over = overhang_faces(mesh, rotation)
        over_area = float(mesh.area_faces[over].sum())
        normals = mesh.face_normals @ rotation.T
        z = (mesh.triangles_center @ rotation.T)[:, 2]
        contact = (normals[:, 2] < -0.999) & (z <= rotated[:, 2].min() + BED_TOLERANCE_MM)
        contact_area = float(mesh.area_faces[contact].sum())
        # How far the most vertical stressed axis points up: 0 means every stress runs along the
        # layers (strong), 1 means one pulls straight across them (weak).
        across = max((abs(float((rotation @ axis)[2])) for axis in stressed), default=0.0)
        share = over_area / mesh.area
        footprint = max(size[0] * size[1], 1e-9)
        fits = _fits(size, bed)
        # Lower is better. Overhangs dominate; then strength; then a stable footprint and height.
        score = (
            100 * share
            + 30 * across
            + (10 if contact_area < 0.05 * footprint else 0)
            + 5 * size[2] / max(size.max(), 1e-9)
            + (0 if fits else NO_FIT)
        )
        poses.append(
            Pose(
                name=name,
                rotation=[[round(float(v), 6) for v in row] for row in rotation],
                overhang_mm2=round(over_area, 2),
                overhang_share=round(share, 4),
                bed_contact_mm2=round(contact_area, 2),
                height_mm=round(float(size[2]), 2),
                size_mm=[round(float(s), 2) for s in size],
                stress_across_layers=round(across, 3),
                score=round(float(score), 3),
            )
        )
    poses.sort(key=lambda p: p.score)
    return poses


def _fits(size: np.ndarray, bed: tuple[float, float, float]) -> bool:
    xy = sorted(size[:2])
    bed_xy = sorted(bed[:2])
    return bool(xy[0] <= bed_xy[0] and xy[1] <= bed_xy[1] and size[2] <= bed[2])


def _why_worse(other: Pose, best: Pose) -> str:
    """Name the score terms that made ``other`` lose to ``best`` (see ``score_poses``)."""
    reasons = []
    if other.score >= NO_FIT:
        reasons.append("it would not fit the bed")
    if other.stress_across_layers > best.stress_across_layers + 0.05:
        reasons.append("the stress would pull across the layers")

    def low_contact(pose: Pose) -> bool:
        return pose.bed_contact_mm2 < 0.05 * pose.size_mm[0] * pose.size_mm[1]

    if low_contact(other) and not low_contact(best):
        reasons.append("it would rest on too little flat face")
    if other.height_mm > best.height_mm + 1:
        reasons.append(f"it would stand {other.height_mm:.0f} mm tall")
    return " and ".join(reasons) or "it scores worse on bed contact and height"


def explain(best: Pose, poses: list[Pose], stress_axes: Sequence[str]) -> str:
    parts = [f"Print it {best.name}."]
    if best.overhang_mm2 < 1:
        parts.append("Nothing overhangs past 45 degrees, so it needs no supports.")
    else:
        parts.append(
            f"{best.overhang_mm2:.0f} mm2 ({best.overhang_share:.1%} of the surface) overhangs "
            "past 45 degrees and needs support, or a teardrop or chamfer in the model."
        )
        least = min(poses, key=lambda p: p.overhang_mm2)
        if least.overhang_mm2 < best.overhang_mm2 - 1 and best.score < NO_FIT:
            parts.append(
                f"Printed {least.name} it would overhang less ({least.overhang_mm2:.0f} mm2), "
                f"but {_why_worse(least, best)}."
            )
    parts.append(
        f"It sits on {best.bed_contact_mm2:.0f} mm2 of flat face "
        f"and stands {best.height_mm:.1f} mm tall."
    )
    axes = ", ".join(a.upper() for a in stress_axes if a in AXES)
    if axes:
        if best.stress_across_layers < 0.3:
            parts.append(
                f"In use the part is stretched or bent along its {axes} axis; in this pose that "
                "runs along the layers, where FDM parts are strongest."
            )
        else:
            parts.append(
                f"In use the part is stretched or bent along its {axes} axis, and no pose keeps "
                "all of that along the layers, where FDM parts are strongest. Use more perimeters "
                "or a tougher material."
            )
    return " ".join(parts)


def bigger_bed(best: Pose, poses: Sequence[Pose], stress_axes: Sequence[str]) -> str:
    """What a bigger printer would make possible, or "" when it wouldn't help much."""
    too_big = [p for p in poses if p.score >= NO_FIT]
    if not too_big:
        return ""
    pose = min(too_big, key=lambda p: p.score)
    fits = best.score < NO_FIT
    if fits and pose.score - NO_FIT > best.score - BIGGER_BED_GAIN:
        return ""
    short, long = sorted(math.ceil(s - 0.01) for s in pose.size_mm[:2])
    room = (
        f"a bed of at least {short} x {long} mm and {math.ceil(pose.height_mm - 0.01)} mm of height"
    )
    if not fits:
        return f"It doesn't fit this printer any way up. Printed {pose.name}, it needs {room}."
    support = (
        "with no supports"
        if pose.overhang_mm2 < 1
        else f"with {pose.overhang_mm2:.0f} mm2 to support"
    )
    along = pose.stress_across_layers < 0.3 <= best.stress_across_layers
    strength = ", and the stress would run along the layers" if along and stress_axes else ""
    return (
        f"A bigger printer would do this better: with {room}, print it {pose.name}. "
        f"It would stand {pose.height_mm:.0f} mm tall instead of {best.height_mm:.0f}, "
        f"{support}{strength}."
    )


def turned_for_printing(
    mesh: trimesh.Trimesh, pose: Pose, bed: tuple[float, float, float]
) -> trimesh.Trimesh:
    """A copy of the mesh in ``pose``: standing on Z = 0, centred on the origin, and turned a
    quarter on the bed when it only fits that way."""
    turn = np.eye(4)
    turn[:3, :3] = np.asarray(pose.rotation)
    x, y = pose.size_mm[:2]
    if (x > bed[0] or y > bed[1]) and y <= bed[0] and x <= bed[1]:
        turn = np.array([[0.0, -1, 0, 0], [1, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) @ turn
    out: trimesh.Trimesh = mesh.copy()
    out.apply_transform(turn)
    low, high = out.bounds
    out.apply_translation((-(low[0] + high[0]) / 2, -(low[1] + high[1]) / 2, -low[2]))
    return out


# --- estimates --------------------------------------------------------------------------------


def estimate(volume: float, area: float, height: float, material: Material) -> dict[str, float]:
    """Filament and time, with the formula in each key's name kept simple:

    shell = min(volume, surface area x 0.85 mm)
    printed volume = shell + 20% x (volume - shell)
    grams = printed volume x density
    time = printed volume / average flow + layers x 3 s, with 0.2 mm layers
    Supports, brims and purge are not included.
    """
    shell = min(volume, area * SHELL_MM)
    printed = shell + INFILL * max(0.0, volume - shell)
    grams = printed / 1000 * material.density_g_cm3
    layers = math.ceil(height / LAYER_MM)
    seconds = printed / material.flow_mm3_s + layers * LAYER_OVERHEAD_S
    filament_m = printed / (math.pi * (FILAMENT_D_MM / 2) ** 2) / 1000
    return {
        "printed_volume_mm3": round(printed, 1),
        "grams": round(grams, 1),
        "filament_m": round(filament_m, 2),
        "layers": layers,
        "minutes": round(seconds / 60, 1),
    }


# --- everything -------------------------------------------------------------------------------


def analyze(
    mesh: trimesh.Trimesh,
    material: Material,
    bed: tuple[float, float, float],
    stress_axes: Sequence[str] | None = None,
) -> Report:
    non_manifold, open_edges = edge_counts(mesh)
    watertight = bool(mesh.is_watertight)
    winding = bool(mesh.is_winding_consistent)
    bodies = count_bodies(mesh)
    volume = float(mesh.volume) if watertight else float(mesh.convex_hull.volume)
    area = float(mesh.area)

    thickness, points = wall_thickness(mesh)
    if len(thickness):
        p1 = float(np.percentile(thickness, 1))
        thin = thickness < material.min_wall_mm
        thin_share = float(thin.mean())
        thin_count = int(thin.sum())
        # Point at the thin region if there is one, else at the 1st-percentile sample.
        at = (
            points[thin][int(np.argmin(thickness[thin]))]
            if thin_count
            else points[int(np.argmin(np.abs(thickness - p1)))]
        )
    else:
        p1, at, thin_share, thin_count = 0.0, np.zeros(3), 1.0, 0
    wall_ok = p1 >= material.min_wall_mm and thin_share <= THIN_FAIL_SHARE
    wall_warn = wall_ok and thin_count >= THIN_WARN_SAMPLES

    stress_axes = stress_axes or []
    poses = score_poses(mesh, stress_axes, bed)
    best = poses[0]
    as_modelled = overhang_regions(mesh, overhang_faces(mesh, np.eye(3)))
    fits = bool(best.score < NO_FIT)
    numbers = estimate(volume, area, best.height_mm, material)

    def check(name: str, ok: bool, value: str, detail: str, warn: bool = False) -> dict[str, str]:
        status = "pass" if ok else ("warn" if warn else "fail")
        return {"name": name, "status": status, "value": value, "detail": detail}

    checks = [
        check(
            "Closed and manifold",
            watertight and winding and non_manifold == 0,
            f"{open_edges} open, {non_manifold} non-manifold edges",
            "Every edge joins exactly two faces with consistent winding.",
        ),
        check(
            "One body",
            bodies == 1,
            f"{bodies} body" if bodies == 1 else f"{bodies} bodies",
            "Separate pieces print as separate parts.",
            warn=True,
        ),
        check(
            "Thinnest wall",
            wall_ok and not wall_warn,
            f"{p1:.2f} mm (min {material.min_wall_mm:.1f})",
            f"1st percentile of {len(thickness)} inward rays; {thin_share:.1%} of samples "
            f"are thinner than the {material.name} minimum (fails above "
            f"{THIN_FAIL_SHARE:.1%}). Thinnest near ({at[0]:.1f}, {at[1]:.1f}, {at[2]:.1f}).",
            warn=wall_warn,
        ),
        check(
            "Overhangs",
            best.overhang_mm2 < 1,
            f"{best.overhang_mm2:.0f} mm2 in the best pose",
            "Faces more than 45 degrees past vertical, off the bed.",
            warn=True,
        ),
        check(
            "Fits the bed",
            fits,
            " x ".join(f"{s:.0f}" for s in best.size_mm) + " mm",
            "Bed "
            + " x ".join(f"{b:.0f}" for b in bed)
            + " mm, turning the part on the bed if needed.",
        ),
    ]
    return Report(
        watertight=watertight,
        winding_consistent=winding,
        non_manifold_edges=non_manifold,
        open_edges=open_edges,
        bodies=bodies,
        volume_mm3=round(volume, 2),
        area_mm2=round(area, 2),
        thinnest_wall_mm=round(p1, 3),
        thinnest_wall_at=[round(float(c), 2) for c in at],
        min_wall_mm=material.min_wall_mm,
        thin_share=round(thin_share, 4),
        overhangs_as_modelled=as_modelled,
        overhangs_best_pose=overhang_regions(mesh, overhang_faces(mesh, np.asarray(best.rotation))),
        best=best,
        poses=poses,
        orientation_reason=explain(best, poses, stress_axes),
        bigger_bed=bigger_bed(best, poses, stress_axes),
        fits_bed=fits,
        bed_mm=list(bed),
        estimate=numbers,
        checks=checks,
    )
