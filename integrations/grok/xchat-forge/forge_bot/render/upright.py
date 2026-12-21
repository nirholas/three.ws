"""Stand a model upright on the ground before it is rendered or made printable.

Single-image 3D models often come out tipped forward or back: TripoSR reconstructs as if the
reference photo were taken level, but the reference is a three-quarter view from slightly above,
so a mug came out leaning about 25 degrees in the turntable and the STL.

The fix looks for the base the object would rest on. Every face of the convex hull is a plane the
object could stand on; for each one within MAX_TILT_DEG of straight down, the base is the outline
of the hull points touching that plane (within a small tolerance), and its area says how well the
object would stand. A tipped mug touches the ground at one edge of its foot (a sliver of area)
while its tilted foot is a full disc, so the turn is taken.

Guards, so models that already stand well don't change:
* the new base must be at least MIN_GAIN times the current base area and at least MIN_BASE of the
  model's size squared (a sliver on a curved side is not a base), and must touch along most of its
  outline (MIN_TOUCHING), so three bumps that happen to span a plane don't count either;
* the turn must be at least MIN_TURN_DEG and at most MAX_TILT_DEG, so nothing is laid on its side;
* the turn is the smallest rotation that brings that plane level, so the front still faces front.

Shoes, animals and cars touch the ground in patches (a curved sole, four paws, four wheels), so they
fail the outline test. For them there is a second, narrow rule built on the cause of the lean: a
reference seen from above comes out tipped toward the camera (+Z) and nowhere else. A model that
rests on a sliver now (SLIVER: it could not stand like this), and that a turn straight back from the
camera puts on a wide base with its center of mass over it, is turned. Anything already standing on
feet, wheels or a plinth has more than a sliver under it and never gets that far.
"""

from __future__ import annotations

import hashlib
import json
import struct

import numpy as np
import trimesh

MAX_TILT_DEG = 40.0
MIN_TURN_DEG = 2.0
MIN_GAIN = 2.0
MIN_BASE = 0.05  # of the largest size squared; the real mug's foot was 0.41, a robot's two feet 0.08
CANDIDATES = 24  # candidate planes given the exact footprint test
CONTACT_TOL = 0.02  # of the model's largest size: points this close to the plane touch it
MIN_TOUCHING = 0.85  # share of a new base's outline that must touch the plane (a foot ring: 1.0)
SLIVER = 0.025  # of the largest size squared: measured 0.002-0.018 on leaning models, 0.05 and up on standing ones
WIDE_BASE = 0.12  # the second rule's base: 0.14-0.28 measured on a shoe, a car and a dog; a teapot's bevel was 0.09
MAX_SIDEWAYS_DEG = 20.0  # how far from straight back the second rule's turn may point
MIN_PATCHES = 0.25  # share of the outline that must touch for the second rule (four wheels: 0.3)
OUTLINE_SAMPLES = 96
OUTLINE_REACH = 0.03  # of the outline's length: how near a contact point must be to a sample
DOWN = np.array([0.0, -1.0, 0.0])


def footprint(points: np.ndarray, down: np.ndarray, tol: float) -> tuple[float, float]:
    """The footprint the points leave on a plane facing `down` (unit vector): its area, and how much
    of its outline is actually touching (0-1).

    A real base touches all round (a mug's foot ring, a box's bottom). Three bumps that happen to
    span a plane (a paw, a tail and an ear) give an area too, but their outline is mostly air.
    """
    from scipy.spatial import ConvexHull, QhullError, cKDTree

    depth = points @ down
    contact = points[depth >= depth.max() - tol]
    helper = np.array([1.0, 0.0, 0.0]) if abs(down[0]) < 0.9 else np.array([0.0, 0.0, 1.0])
    u = np.cross(down, helper)
    u /= np.linalg.norm(u)
    v = np.cross(down, u)
    flat = np.c_[contact @ u, contact @ v]
    if len(flat) < 3:
        return 0.0, 0.0
    try:
        hull = ConvexHull(flat)
    except (QhullError, ValueError):
        return 0.0, 0.0
    ring = flat[hull.vertices]
    edges = np.roll(ring, -1, axis=0) - ring
    lengths = np.linalg.norm(edges, axis=1)
    perimeter = float(lengths.sum())
    if perimeter <= 0:
        return 0.0, 0.0
    # Sample the outline evenly; a sample counts as touching when a contact point is near it.
    steps = np.linspace(0, perimeter, OUTLINE_SAMPLES, endpoint=False)
    starts = np.concatenate([[0.0], np.cumsum(lengths)[:-1]])
    idx = np.searchsorted(starts, steps, side="right") - 1
    along = (steps - starts[idx]) / np.maximum(lengths[idx], 1e-12)
    samples = ring[idx] + edges[idx] * along[:, None]
    near, _ = cKDTree(flat).query(samples)
    reach = OUTLINE_REACH * perimeter
    return float(hull.volume), float(np.mean(near <= reach))  # in 2D, qhull's "volume" is the area


def _balanced(points: np.ndarray, down: np.ndarray, tol: float, center: np.ndarray) -> bool:
    """Whether the center of mass is over the footprint, so the model would stand and not fall."""
    from scipy.spatial import Delaunay, QhullError

    depth = points @ down
    contact = points[depth >= depth.max() - tol]
    u = np.cross(down, [1.0, 0.0, 0.0])
    u /= np.linalg.norm(u)
    v = np.cross(down, u)
    try:
        return bool(Delaunay(np.c_[contact @ u, contact @ v]).find_simplex([center @ u, center @ v]) >= 0)
    except (QhullError, ValueError):
        return False


def _tipped_at_camera(n: np.ndarray) -> bool:
    """Whether standing on the plane facing `n` means turning the model straight back from the camera (+Z)."""
    return bool(n[2] < 0 and abs(n[0]) <= np.tan(np.radians(MAX_SIDEWAYS_DEG)) * -n[2])


def _rotation_onto(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """The smallest rotation (4x4) taking unit vector a onto unit vector b."""
    axis = np.cross(a, b)
    if np.linalg.norm(axis) < 1e-12:
        return np.eye(4)
    angle = float(np.arccos(np.clip(np.dot(a, b), -1.0, 1.0)))
    return trimesh.transformations.rotation_matrix(angle, axis / np.linalg.norm(axis))


def upright_transform(scene: trimesh.Scene) -> tuple[np.ndarray, float]:
    """A rotation (4x4) that stands the scene on its best base, and the turn in degrees (0: no change)."""
    try:
        hull = scene.convex_hull
    except Exception:  # noqa: BLE001 - flat or degenerate geometry: leave it as it is
        return np.eye(4), 0.0
    if not isinstance(hull, trimesh.Trimesh) or len(hull.faces) < 4:
        return np.eye(4), 0.0
    points = np.asarray(hull.vertices, dtype=np.float64)
    tol = CONTACT_TOL * float(max(hull.extents))
    current, _ = footprint(points, DOWN, tol)
    cos_max = np.cos(np.radians(MAX_TILT_DEG))
    normals = np.asarray(hull.face_normals, dtype=np.float64)
    keep = normals @ DOWN >= cos_max
    if not keep.any():
        return np.eye(4), 0.0
    # Hull faces lying in one plane tile that plane's footprint, so their summed area ranks the
    # candidate planes cheaply; only the best few get the exact footprint test.
    normals, areas = normals[keep], np.asarray(hull.area_faces, dtype=np.float64)[keep]
    _, group = np.unique(np.round(normals, 2), axis=0, return_inverse=True)
    group = group.reshape(-1)
    total = np.bincount(group, weights=areas)
    near = []
    for g in np.argsort(total)[::-1][:CANDIDATES]:
        n = (normals[group == g] * areas[group == g, None]).sum(axis=0)
        if np.linalg.norm(n) > 1e-12:
            near.append(n / np.linalg.norm(n))
    best_area, best = current, DOWN
    patchy_area, patchy = current, DOWN
    square = float(max(hull.extents)) ** 2
    sliver = current < SLIVER * square
    for n in near:
        area, touching = footprint(points, n, tol)
        if area > best_area and touching >= MIN_TOUCHING:
            best_area, best = area, n
        elif (sliver and area > max(patchy_area, WIDE_BASE * square) and touching >= MIN_PATCHES and _tipped_at_camera(n)
              and _balanced(points, n, tol, np.asarray(hull.center_mass))):
            patchy_area, patchy = area, n
    if patchy_area > MIN_GAIN * best_area:
        best_area, best = patchy_area, patchy
    turn = float(np.degrees(np.arccos(np.clip(np.dot(best, DOWN), -1.0, 1.0))))
    floor = max(MIN_GAIN * current, MIN_BASE * square)
    if turn < MIN_TURN_DEG or turn > MAX_TILT_DEG or best_area < floor:
        return np.eye(4), 0.0
    return _rotation_onto(best, DOWN), turn


_CACHE: dict[str, tuple[np.ndarray, float]] = {}


def _digest(scene: trimesh.Scene) -> str:
    h = hashlib.sha256()
    for name in sorted(scene.graph.nodes_geometry):
        transform, geometry = scene.graph[name]
        h.update(np.ascontiguousarray(transform, dtype=np.float64).tobytes())
        verts = getattr(scene.geometry[geometry], "vertices", None)
        if verts is not None:
            h.update(np.ascontiguousarray(verts, dtype=np.float64).tobytes())
    return h.hexdigest()


def stand_upright(scene: trimesh.Scene) -> tuple[trimesh.Scene, float]:
    """A copy of the scene turned onto its best base (see the module docstring), and the turn in degrees.

    The turntable renders in several processes, each building the scene again, so answers are cached
    by the geometry's digest."""
    key = _digest(scene)
    if key not in _CACHE:
        if len(_CACHE) >= 8:
            _CACHE.pop(next(iter(_CACHE)))
        _CACHE[key] = upright_transform(scene)
    rotation, turn = _CACHE[key]
    if turn == 0.0:
        return scene, 0.0
    scene = scene.copy()
    scene.apply_transform(rotation)
    return scene, turn


def upright_glb(glb: bytes) -> tuple[bytes, float]:
    """The GLB stood on its base, and the turn in degrees (0: returned unchanged).

    Lossless: the meshes, materials and textures are not touched. A new root node carrying the
    rotation is added above the scene's roots, so the file people get matches the turntable and the
    STL. Files it can't safely rewrite (several scenes, odd chunks) come back unchanged.
    """
    from forge_bot.render.turntable import load_scene

    rotation, turn = upright_transform(load_scene(glb))
    if turn == 0.0:
        return glb, 0.0
    try:
        return _with_root_transform(glb, rotation), turn
    except (ValueError, KeyError, IndexError, TypeError, struct.error):
        return glb, 0.0


def _with_root_transform(glb: bytes, matrix: np.ndarray) -> bytes:
    magic, version, length = struct.unpack_from("<4sII", glb, 0)
    if magic != b"glTF" or version != 2 or length != len(glb):
        raise ValueError("not a glTF 2.0 binary")
    json_len, json_type = struct.unpack_from("<I4s", glb, 12)
    if json_type != b"JSON":
        raise ValueError("first chunk is not JSON")
    doc = json.loads(glb[20 : 20 + json_len].decode("utf-8"))
    rest = glb[20 + json_len :]
    scenes = doc.get("scenes") or []
    if len(scenes) != 1:
        raise ValueError("expected one scene")
    nodes = doc.setdefault("nodes", [])
    roots = list(scenes[0].get("nodes") or [])
    if not roots:
        raise ValueError("empty scene")
    nodes.append({"name": "forge_upright", "matrix": [float(x) for x in np.asarray(matrix).T.reshape(-1)],
                  "children": roots})
    scenes[0]["nodes"] = [len(nodes) - 1]
    raw = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    raw += b" " * (-len(raw) % 4)
    body = struct.pack("<I4s", len(raw), b"JSON") + raw + rest
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body
