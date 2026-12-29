"""Fit the built model to the photos' own edges, with no model call.

A vision model judges proportions by eye and undoes foreshortening in its head, and both go
wrong: on live runs a pin read as 14 mm long was 8 mm, and a washer's 1.6 mm rim was read as 3.
The photos hold the answer to within a pixel or two. Once Grok has written the part as a
parametric program, this module draws that part's visible edges into each photo, slides them
onto the edges in the photo, and solves for the camera (angle, distance, focal length) and the
named sizes together. It is the classic edge-based model tracking, with sizes as unknowns.

- The person's known measurements are held fixed. They are what gives the photo a scale.
- A size's effect is found by building the part again with that size a little larger; between
  builds the mesh is morphed along those differences.
- A size that moves no visible edge can't be seen, whatever anyone says about it: it keeps
  its value and is reported as not settled, so the pipeline marks it ``assumed``.
- The fit is used only when most of the drawn edges end up on edges in the photo.
"""

from __future__ import annotations

import math
import tempfile
from dataclasses import dataclass, field, replace
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image, ImageFilter

from .params import find_parameters, format_number, set_parameters
from .render import FEATURE_ANGLE_DEG, _rasterize
from .sandbox import SandboxError, run_program
from .spec import PartSpec, PhotoView, PixelBox

Array = np.ndarray
Values = dict[str, float]

SIDE = 1024  # photos are fitted at this long side
# How much larger a size is built to see what it moves. Corners can lie a few hundredths of a mm
# apart, and each must stay nearer to where it was than to its neighbour.
STEP = 0.0015
WINDOWS = (0.05, 0.04, 0.03, 0.02, 0.013, 0.01)  # how far to look for an edge, round by round
ON_EDGE = 0.005  # an edge this close (share of the long side) to one in the photo is on it
EDGE_SIGMA = 0.002  # how well a photo's edge is placed, as a share of the long side
READINGS = 40  # neighbouring points share their errors: a photo counts as this many
MIN_ON_EDGE = 0.7
ALL_ON_EDGE = 0.95  # a fit this good needs no other start
SIZE_SIGMA = 0.5  # how loosely the first reading holds a size, in log units
SETTLED = 0.05  # a size known to better than this share of itself was measured
FOCAL = (0.95, 0.35)  # usual focal length over the photo's long side, and its spread (log)
ANGLE_SIGMA = math.radians(15)  # how far off the angle Grok names usually is
CAMERA = 7  # azimuth, elevation, roll, log distance, log focal length, aim right, aim up
MAX_SIZES = 24
BOX_REACH = 0.2  # how far from Grok's box to look for the part's outermost edges, likewise
BOX_OFF = 0.08  # how far off a side of Grok's box may be, as a share of its longer side
MARKS = 400  # points on the photo's own edges, to see which the part leaves unexplained
UNSEEN = 0.25  # a size whose edges leave it less certain than this share of itself is not visible
STARTS = 5  # cameras to start from
REBUILDS = 2
DOUBTED = 1.5  # a reading this many sigmas from what the edges say is in doubt
DOUBT = 0.35  # how far off a size may be when none of its edges are on one in the photo
RIVAL = 0.02  # a fit this close to the best one is as good


@dataclass
class Fit:
    values: Values = field(default_factory=dict)
    sigma: Values = field(default_factory=dict)  # uncertainty, as a share of the size
    unseen: set[str] = field(default_factory=set)  # sizes that move next to no visible edge
    views: list[PhotoView] = field(default_factory=list)
    on_edge: float = 0.0  # share of the drawn edges that lie on an edge in the photo
    off: list[int] = field(default_factory=list)  # photos the model could not be matched to
    note: str = ""  # why the fit was not used; empty when it was

    def doubted(self, read: Values) -> set[str]:
        """Sizes not settled whose reading is well outside what the edges allow: neither number
        is to be trusted, so the person has to measure."""
        return {
            n
            for n, s in self.sigma.items()
            if not self.note
            and n not in self.settled()
            and read[n] > 0
            and self.values[n] > 0
            and abs(math.log(self.values[n] / read[n])) > max(DOUBTED * s, SETTLED)
        }

    def settled(self) -> set[str]:
        return {n for n, s in self.sigma.items() if s <= SETTLED} if not self.note else set()


@dataclass
class _Edges:
    """Visible edge points of the part in one photo."""

    ends: Array  # (n, 2), the corners of the mesh each point lies between
    share: Array  # (n, 1), how far along it is
    solid: Array  # (n, 3)
    pixel: Array  # (n, 2)
    across: Array  # (n, 2), unit vectors across the edge


@dataclass
class _Photo:
    number: int
    size: tuple[int, int]  # at the working scale
    gradient: tuple[Array, Array]
    floor: float  # slopes weaker than this are texture
    box: Array  # left, top, right, bottom of the part
    marks: Array  # (n, 2), points on the clearest edges inside that box
    tight: Array  # the same box, its sides moved to the outermost clear edges nearby
    grok: Array  # the box as Grok gave it, whichever one ``box`` is

    def off_box(self, sides: Array) -> Array:
        """How far each side is from lying between the two boxes; 0 anywhere between them."""
        low, high = np.minimum(self.grok, self.tight), np.maximum(self.grok, self.tight)
        between: Array = np.clip(sides, low, high) - sides
        return between


# --- building ---------------------------------------------------------------------------------


@dataclass
class _Model:
    """The built part, and where each of its corners goes as each size grows (per unit)."""

    mesh: trimesh.Trimesh
    grow: dict[str, Array]
    factors: set[str]  # the sizes that change by a factor; the others are positions
    given: dict[str, Array]  # the same as ``grow`` for the known measurements, which stay fixed

    def amount(self, name: str, change: float) -> float:
        """How many times ``grow`` a change is: corners move in proportion to a size."""
        return math.exp(change) - 1 if name in self.factors else change

    def near(self, change: Values) -> bool:
        """Whether moving the corners is as good as building again: every change is small."""
        return all(abs(v) < 0.03 for v in change.values())

    def at(self, change: Values) -> trimesh.Trimesh:
        vertices = np.asarray(self.mesh.vertices)
        for name, each in change.items():
            if each:
                vertices = vertices + self.grow[name] * self.amount(name, each)
        return trimesh.Trimesh(vertices, self.mesh.faces, process=False)


def _build(source: str, body_at: int, variants: list[Values], whole: float) -> list[Array] | None:
    """The triangles of the part, once per variant, all from one sandbox run: starting build123d
    costs more than building. The variants stand apart in one file and are split by place, no
    further than needed, since an STL's coordinates lose precision away from the origin."""
    apart = 4 * whole
    header, body = source[:body_at], source[body_at:]
    pieces = [header]
    for i, values in enumerate(variants):
        pieces.append(set_parameters(body, values))
        pieces.append(f"\nvariant_{i} = Pos({i * apart}, 0, 0) * result\n")
    names = ", ".join(f"variant_{i}" for i in range(len(variants)))
    pieces.append(f"result = Compound(children=[{names}])\n")
    with tempfile.TemporaryDirectory(prefix="photo-to-part-fit-") as tmp:
        try:
            built = run_program("".join(pieces), Path(tmp), outputs=("stl",), stl_tolerance=0.03)
        except SandboxError:
            return None
        if not built.ok:
            return None
        triangles = np.asarray(
            trimesh.load_mesh(str(Path(tmp) / "part.stl"), process=False).triangles
        )
    owner = np.rint(triangles[:, :, 0].mean(axis=1) / apart).astype(int)
    out = []
    for i in range(len(variants)):
        own = triangles[owner == i].copy()
        if not len(own):
            return None
        own[:, :, 0] -= i * apart
        out.append(own)
    return out


def _stepped(old: float, new: float) -> float:
    """The step really taken: the program's numbers are written to four decimals."""
    if old <= 0:
        return STEP
    return float(format_number(new)) / float(format_number(old)) - 1


def _corners(triangles: Array) -> tuple[Array, Array]:
    flat = triangles.reshape(-1, 3)
    _, first, index = np.unique(np.round(flat, 3), axis=0, return_index=True, return_inverse=True)
    return flat[first], index.reshape(-1, 3)


def _model(base: Array, larger: dict[str, Array], steps: Values, factors: set[str]) -> _Model:
    """Join the base's corners, and find where each went in every variant: to the nearest corner
    there, since the step is small. (The kernel may cut a flat face into other triangles for a
    slightly different size, so corners can't be matched by their order.)"""
    points, faces = _corners(base)
    grow = {}
    for name, triangles in larger.items():
        others, _ = _corners(triangles)
        nearest = np.empty(len(points), dtype=np.int64)
        for at in range(0, len(points), 500):
            chunk = points[at : at + 500]
            apart = ((chunk[:, None] - others[None]) ** 2).sum(axis=2)
            nearest[at : at + 500] = apart.argmin(axis=1)
        grow[name] = (others[nearest] - points) / steps[name]
    return _Model(trimesh.Trimesh(points, faces, process=False), grow, factors, {})


# --- drawing ----------------------------------------------------------------------------------


def _basis(azimuth: float, elevation: float) -> Array:
    """``render.camera_basis`` for angles in radians: the camera's right, up and back."""
    sa, ca = math.sin(azimuth), math.cos(azimuth)
    se, ce = math.sin(elevation), math.cos(elevation)
    return np.array([[ca, sa, 0.0], [-sa * se, ca * se, ce], [sa * ce, -ca * ce, se]])


def _project(camera: Array, points: Array, size: tuple[int, int], whole: float) -> Array:
    """Pixel x and y, and nearness (1 / depth), of points in the part's coordinates."""
    azimuth, elevation, roll, log_distance, log_focal, right, up = (float(c) for c in camera)
    distance = whole * math.exp(min(max(log_distance, -1.0), 4.0))
    focal = max(size) * math.exp(min(max(log_focal, -1.5), 2.0))
    local = points @ _basis(azimuth, elevation).T
    near = 1 / np.maximum(distance - local[:, 2], 0.05 * whole)
    x = (local[:, 0] - right * whole) * near * focal
    y = (local[:, 1] - up * whole) * near * focal
    cos, sin = math.cos(roll), math.sin(roll)
    return np.stack([size[0] / 2 + x * cos - y * sin, size[1] / 2 - x * sin - y * cos, near], 1)


def _edges(mesh: trimesh.Trimesh, camera: Array, size: tuple[int, int], whole: float) -> _Edges:
    """The sharp and outline edges a viewer would see, as points about 5 pixels apart."""
    vertices = np.asarray(mesh.vertices, dtype=np.float64)
    seen = _project(camera, vertices, size, whole)
    basis = _basis(float(camera[0]), float(camera[1]))
    distance = whole * math.exp(min(max(float(camera[3]), -1.0), 4.0))
    eye = np.array([camera[5] * whole, camera[6] * whole, distance]) @ basis
    facing = np.einsum("ij,ij->i", mesh.face_normals, eye - mesh.triangles_center) > 0
    pairs = mesh.face_adjacency
    sharp = mesh.face_adjacency_angles > math.radians(FEATURE_ANGLE_DEG)
    one_side = facing[pairs[:, 0]] != facing[pairs[:, 1]]
    ends = mesh.face_adjacency_edges[(sharp & facing[pairs].any(axis=1)) | one_side]
    if not len(ends):
        return _Edges(ends, *(np.empty((0, k)) for k in (1, 3, 2, 2)))

    a, b = seen[ends[:, 0], :2], seen[ends[:, 1], :2]
    length = np.linalg.norm(b - a, axis=1)
    # Long edges get many points and the short chords of a circle get one now and then.
    marks = np.concatenate([[0.0], np.cumsum(length)])
    at = np.arange(2.5, marks[-1], max(5.0, marks[-1] / 900))
    owner = np.clip(np.searchsorted(marks, at, side="right") - 1, 0, len(ends) - 1)
    share = ((at - marks[owner]) / np.maximum(length[owner], 1e-9))[:, None]
    solid = vertices[ends[owner, 0]] * (1 - share) + vertices[ends[owner, 1]] * share
    along = (b - a)[owner] / np.maximum(length[owner], 1e-9)[:, None]
    spot = _project(camera, solid, size, whole)

    # Hidden points: compare with a small z-buffer of the part.
    low, high = seen[:, :2].min(axis=0), seen[:, :2].max(axis=0)
    cells = 200
    zoom = (cells - 8) / max(float((high - low).max()), 1e-6)
    buffer, _ = _rasterize((seen[:, :2] - low) * zoom + 4, seen[:, 2], mesh.faces[facing], cells)
    col, row = np.floor((spot[:, :2] - low) * zoom + 4).astype(int).T
    margin = 0.01 * float(np.ptp(seen[:, 2])) + 1e-9
    clear = np.zeros(len(spot), dtype=bool)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            r, c = np.clip(row + dy, 0, cells - 1), np.clip(col + dx, 0, cells - 1)
            clear |= spot[:, 2] >= buffer[r, c] - margin
    across = np.stack([-along[:, 1], along[:, 0]], axis=1)
    return _Edges(ends[owner][clear], share[clear], solid[clear], spot[clear, :2], across[clear])


# --- the photo --------------------------------------------------------------------------------


def _prepare(number: int, image: Image.Image, box: PixelBox) -> _Photo:
    scale = SIDE / max(image.size)
    size = (round(image.width * scale), round(image.height * scale))
    gray = image.convert("L").resize(size, Image.Resampling.LANCZOS)
    pixels = np.asarray(gray.filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float64)
    down, right = np.gradient(pixels, axis=0), np.gradient(pixels, axis=1)
    corners = np.array([box.left, box.top, box.right, box.bottom]) * scale
    left, top, r, b = np.clip(corners.astype(int), 0, SIDE)
    inside = np.hypot(right, down)[top : max(b, top + 1), left : max(r, left + 1)]
    floor = max(1.5, 2.5 * float(np.median(inside)))
    pad = BOX_REACH * max(b - left, r - left) * np.array([-1, -1, 1, 1])
    around = _marks(right, down, floor, corners + pad)
    keep = ((around >= corners[:2]) & (around <= corners[2:])).all(axis=1)
    marks = around[keep][:: max(1, math.ceil(keep.sum() / MARKS))]
    tight = _tighten(corners, pad, around)
    return _Photo(number, size, (right, down), floor, corners, marks, tight, corners)


def _tighten(box: Array, pad: Array, marks: Array) -> Array:
    """Grok's box is a few percent off. Take each side to the outermost clear edge near it."""
    tight = box.copy()
    for side in range(4):
        along = marks[:, side % 2]
        near = np.sort(along[np.abs(along - box[side]) <= abs(pad[side])])
        need = max(4, len(marks) // 150)  # a few stray points are not a side
        if len(near) > need:
            tight[side] = near[need] if side < 2 else near[-1 - need]
    return tight


def _marks(right: Array, down: Array, floor: float, box: Array) -> Array:
    """Points on the clear edges of the photo inside a box."""
    slope = np.hypot(right, down)
    height, width = slope.shape
    left, top, r, b = np.rint(box).astype(int)
    row, col = np.mgrid[max(top, 1) : min(b, height - 1), max(left, 1) : min(r, width - 1)]
    row, col = row.ravel(), col.ravel()
    here = slope[row, col]
    clear = here >= 2 * floor
    row, col, here = row[clear], col[clear], here[clear]
    x, y = np.rint(right[row, col] / here).astype(int), np.rint(down[row, col] / here).astype(int)
    ridge = (here >= slope[row + y, col + x]) & (here > slope[row - y, col - x])
    return np.stack([col[ridge], row[ridge]], axis=1).astype(np.float64)


def _missed(photo: _Photo, edges: _Edges, window: float) -> float:
    """How far the photo's clear edges are from any drawn one, from 0 (all drawn) to 1."""
    if not len(photo.marks) or not len(edges.pixel):
        return 0.0
    apart = np.square(photo.marks[:, None] - edges.pixel[None]).sum(axis=2).min(axis=1)
    return float(np.minimum(np.sqrt(apart) / (window * SIDE), 1.0).mean())


def _snap(photo: _Photo, edges: _Edges, window: float) -> Array:
    """How far each point is from the best edge near it, across the edge; NaN if there is none."""
    reach = math.ceil(window * SIDE)
    offsets = np.arange(-reach, reach + 1)
    spots = edges.pixel[:, None] + edges.across[:, None] * offsets[None, :, None]
    width, height = photo.size
    col, row = np.rint(spots[..., 0]).astype(int), np.rint(spots[..., 1]).astype(int)
    inside = (col >= 0) & (col < width) & (row >= 0) & (row < height)
    col, row = np.clip(col, 0, width - 1), np.clip(row, 0, height - 1)
    right, down = photo.gradient
    slope = np.abs(
        right[row, col] * edges.across[:, 0, None] + down[row, col] * edges.across[:, 1, None]
    )
    slope = np.where(inside, slope, 0.0)
    peak = np.zeros_like(slope, dtype=bool)
    peak[:, 1:-1] = (slope[:, 1:-1] >= slope[:, :-2]) & (slope[:, 1:-1] > slope[:, 2:])
    peak &= slope >= photo.floor
    # A clear edge beats a faint one, and a near one beats a far one.
    pull = np.where(peak, np.sqrt(slope), 0.0) * np.exp(-0.5 * (offsets / (0.5 * reach)) ** 2)
    pick = pull.argmax(axis=1)
    found: Array = offsets[pick].astype(float)
    found[pull[np.arange(len(pull)), pick] <= 0] = math.nan
    return found


def _on_edge(photo: _Photo, edges: _Edges) -> float:
    if len(edges.pixel) < 10:
        return 0.0
    off = _snap(photo, edges, WINDOWS[-1])
    return float((np.abs(off) <= ON_EDGE * SIDE).mean())


# --- solving ----------------------------------------------------------------------------------


def _aim(camera: Array, mesh: trimesh.Trimesh, photo: _Photo, whole: float) -> Array:
    """The camera moved so the part fills the box it has in the photo."""
    camera = camera.copy()
    target = photo.box
    corners = np.asarray(mesh.vertices)
    for _ in range(5):
        seen = _project(camera, corners, photo.size, whole)
        low, high = seen[:, :2].min(axis=0), seen[:, :2].max(axis=0)
        grow = max(target[2] - target[0], target[3] - target[1]) / max(float((high - low).max()), 1)
        camera[3] -= math.log(max(grow, 1e-3))
        per_mm = float(np.median(seen[:, 2])) * grow * max(photo.size) * math.exp(camera[4])
        shift = ((target[:2] + target[2:]) - (low + high)) / 2
        camera[5] -= shift[0] / per_mm / whole
        camera[6] += shift[1] / per_mm / whole
    return camera


def _box_miss(camera: Array, mesh: trimesh.Trimesh, photo: _Photo, whole: float) -> float:
    seen = _project(camera, np.asarray(mesh.vertices), photo.size, whole)[:, :2]
    corners = np.concatenate([seen.min(axis=0), seen.max(axis=0)])
    side = max(photo.box[2] - photo.box[0], photo.box[3] - photo.box[1])
    return max(0.0, float(np.abs(photo.off_box(corners)).mean() / side) - 0.04)  # it is that rough


def _find_cameras(
    mesh: trimesh.Trimesh, photo: _Photo, view: PhotoView, whole: float
) -> list[Array]:
    """Likely cameras, best first: near the angle Grok named, or a quarter or half turn away."""
    az, el = view.azimuth_deg, view.elevation_deg
    guesses = {(az + a, el + e) for a in (0, -20, 20) for e in (0, -12, 12, 25)}
    guesses |= {(az + a, el) for a in (45, 90, 135, 180, 225, 270, 315)}
    ranked = []
    for a, e in sorted(guesses):
        start = [math.radians(a), math.radians(min(max(e, -90), 90)), 0, 0.7, math.log(FOCAL[0])]
        camera = _aim(np.array([*start, 0.0, 0.0]), mesh, photo, whole)
        edges = _edges(mesh, camera, photo.size, whole)
        if len(edges.pixel) < 10:
            continue
        off = np.abs(_snap(photo, edges, WINDOWS[0])) / (WINDOWS[0] * SIDE)
        apart = abs((a - az + 180) % 360 - 180) + abs(e - el)
        cost = float(np.nan_to_num(off, nan=1.0).mean()) + 2 * _box_miss(camera, mesh, photo, whole)
        ranked.append((cost + 0.1 * apart / 90, camera))
    ranked.sort(key=lambda r: r[0])
    named = _aim(
        np.array([math.radians(az), math.radians(el), 0, 0.7, math.log(FOCAL[0]), 0, 0]),
        mesh, photo, whole,
    )  # fmt: skip
    return [named, *(camera for _, camera in ranked[: STARTS - 1])]


@dataclass
class _State:
    change: Values  # of each size since its mesh was built
    cameras: list[Array]
    covariance: Array
    named: list[tuple[float, float]]  # the azimuth and elevation to stay near, in radians


def _step(
    photos: list[_Photo], model: _Model, state: _State, drift: Values, window: float, whole: float
) -> _State:
    """Match every drawn edge to the photos, and move the sizes and cameras together.

    ``drift`` is how far each size's mesh already is from its first reading.
    """
    names = list(model.grow)
    n = len(names) + CAMERA * len(photos)
    mesh = model.at(state.change)
    rows, goals, scales, held = [], [], [], []
    for i, (photo, camera) in enumerate(zip(photos, state.cameras, strict=True)):
        edges = _edges(mesh, camera, photo.size, whole)
        off = _snap(photo, edges, window)
        ok = ~np.isnan(off)
        a, b, share = edges.ends[ok, 0], edges.ends[ok, 1], edges.share[ok]
        solid, pixel, across = edges.solid[ok], edges.pixel[ok], edges.across[ok]
        block = np.zeros((len(solid), n))
        for k, name in enumerate(names):
            grow = model.grow[name] * (
                math.exp(state.change[name]) if name in model.factors else 1.0
            )
            push = grow[a] * (1 - share) + grow[b] * share
            moved = _project(camera, solid + push * 0.01, photo.size, whole)[:, :2] - pixel
            block[:, k] = np.einsum("ij,ij->i", moved, across) / 0.01
        for j in range(CAMERA):
            ahead = camera.copy()
            ahead[j] += 1e-4
            moved = _project(ahead, solid, photo.size, whole)[:, :2] - pixel
            block[:, len(names) + CAMERA * i + j] = np.einsum("ij,ij->i", moved, across) / 1e-4
        rows.append(block)
        goals.append(off[ok])
        held.append(_hold_in_box(photo, camera, mesh, model, state, names, i, n, whole))
        # Neighbouring points share their errors, so many of them count as READINGS.
        scales.append(np.full(len(solid), min(1.0, READINGS / max(len(solid), 1))))
    a, goal, scale = np.concatenate(rows), np.concatenate(goals), np.concatenate(scales)

    prior, pull = np.zeros(n), np.zeros(n)
    for k, name in enumerate(names):
        prior[k] = SIZE_SIGMA**-2
        pull[k] = -(drift[name] + state.change[name]) * prior[k]
    for i, camera in enumerate(state.cameras):
        at = len(names) + CAMERA * i
        prior[at : at + CAMERA] = [30, 30, 30, 30, FOCAL[1] ** -2, 30, 30]
        prior[at + 1] += ANGLE_SIGMA**-2
        pull[at + 1] = -(float(camera[1]) - state.named[i][1]) * ANGLE_SIGMA**-2
        around = float(camera[0]) - state.named[i][0]
        prior[at] += ANGLE_SIGMA**-2
        pull[at] = -math.remainder(around, 2 * math.pi) * ANGLE_SIGMA**-2
        pull[at + 2] = -float(camera[2]) * 30
        pull[at + 4] = -(float(camera[4]) - math.log(FOCAL[0])) * FOCAL[1] ** -2

    box_pull, box_goal = np.zeros((n, n)), np.zeros(n)
    for block, miss, weigh in held:
        box_pull += (block * weigh[:, None]).T @ block
        box_goal += (block * weigh[:, None]).T @ miss
    prior_and_box = np.diag(prior) + box_pull

    sigma = EDGE_SIGMA * SIDE
    loose = max(sigma, window * SIDE / 4)
    x = np.zeros(n)
    for _ in range(6):  # reweighted least squares: points far from any agreement count less
        weight = scale / (1 + ((goal - a @ x) / loose) ** 2) / loose**2
        normal = (a * weight[:, None]).T @ a + prior_and_box
        x = np.linalg.solve(normal, (a * weight[:, None]).T @ goal + pull + box_goal)
    # How well the sizes are known, at the scatter the edges really have.
    left = np.abs(goal - a @ x)
    close = left < 3 * loose
    scatter = max(sigma, 1.5 * float(np.median(left[close]))) if close.any() else loose
    weight = scale / (1 + (left / loose) ** 2) / scatter**2
    covariance = np.linalg.inv((a * weight[:, None]).T @ a + np.diag(prior))
    k = len(names)
    change = {
        name: state.change[name] + min(max(float(v), -0.25), 0.25)
        for name, v in zip(names, x, strict=False)
    }
    cameras = [
        camera + np.clip(x[k + CAMERA * i : k + CAMERA * (i + 1)], -0.3, 0.3)
        for i, camera in enumerate(state.cameras)
    ]
    return _State(change, cameras, covariance[:k, :k], state.named)


def _hold_in_box(
    photo: _Photo,
    camera: Array,
    mesh: trimesh.Trimesh,
    model: _Model,
    state: _State,
    names: list[str],
    i: int,
    n: int,
    whole: float,
) -> tuple[Array, Array, Array]:
    """The four sides of the part's outline against the box Grok gave: a loose pull that keeps the
    part from sliding off it to chase stray edges. Sides already within the box's own error are
    let be."""
    vertices = np.asarray(mesh.vertices)
    seen = _project(camera, vertices, photo.size, whole)[:, :2]
    pick = [seen[:, 0].argmin(), seen[:, 1].argmin(), seen[:, 0].argmax(), seen[:, 1].argmax()]
    axis = np.array([0, 1, 0, 1])
    four = np.arange(4)
    now = seen[pick, axis]
    block = np.zeros((4, n))
    for k, name in enumerate(names):
        push = model.grow[name][pick] * (
            math.exp(state.change[name]) if name in model.factors else 1.0
        )
        moved = _project(camera, vertices[pick] + push * 0.01, photo.size, whole)[four, axis]
        block[:, k] = (moved - now) / 0.01
    for j in range(CAMERA):
        ahead = camera.copy()
        ahead[j] += 1e-4
        moved = _project(ahead, vertices[pick], photo.size, whole)[four, axis]
        block[:, len(names) + CAMERA * i + j] = (moved - now) / 1e-4
    sigma = BOX_OFF * max(photo.box[2] - photo.box[0], photo.box[3] - photo.box[1])
    miss = photo.off_box(now)
    outside = np.where(np.abs(miss) > sigma, 1.0, 0.0)
    return block, miss - np.sign(miss) * sigma, outside / (0.25 * sigma) ** 2


def _cost(
    photos: list[_Photo], mesh: trimesh.Trimesh, cameras: list[Array], whole: float, window: float
) -> float:
    """How badly the drawn part fits: edges far from any in the photo, and the wrong outline."""
    total = 0.0
    for photo, camera in zip(photos, cameras, strict=True):
        edges = _edges(mesh, camera, photo.size, whole)
        if len(edges.pixel) < 10:
            return math.inf
        off = np.abs(_snap(photo, edges, window)) / (window * SIDE)
        total += float(np.minimum(np.nan_to_num(off, nan=1.0), 1.0).mean())
        total += 0.5 * _missed(photo, edges, 0.4 * window)
        total += 4 * _box_miss(camera, mesh, photo, whole)
    return total / len(photos)


def _search(
    photos: list[_Photo], model: _Model, change: Values, cameras: list[Array], whole: float
) -> tuple[Values, list[Array]]:
    """Try each size, all of them together, and each camera angle well off in turn, the part
    always filling its box, and keep what fits better: a first reading can be too far off for
    its edges to find the right ones."""

    def tried(change: Values, cameras: list[Array]) -> tuple[float, list[Array]]:
        mesh = model.at(change)
        aimed = [_aim(c, mesh, p, whole) for c, p in zip(cameras, photos, strict=True)]
        far = 0.01 * sum((v / SIZE_SIGMA) ** 2 for v in change.values())
        return _cost(photos, mesh, aimed, whole, 0.03) + far, aimed

    sizes = [n for n in change if n in model.factors]
    together = [sizes] if len(sizes) > 1 else []
    cost, aimed = tried(change, cameras)
    for steps in ((-0.6, -0.3, 0.3, 0.6), (-0.3, -0.15, 0.15, 0.3), (-0.1, 0.1), (-0.05, 0.05)):
        for names in [*together, *([n] for n in sizes)]:
            for step in steps:
                other = change | {n: change[n] + step for n in names}
                other_cost, other_aimed = tried(other, aimed)
                if other_cost < cost - 0.004:
                    change, cost, aimed = other, other_cost, other_aimed
        for i, angle in ((i, angle) for i in range(len(photos)) for angle in (0, 1)):
            for turn in (-0.35, -0.12, 0.12, 0.35):
                turned = [c.copy() for c in aimed]
                turned[i][angle] += turn
                other_cost, other_aimed = tried(change, turned)
                if other_cost < cost - 0.004:
                    cost, aimed = other_cost, other_aimed
    return change, aimed


def _own_edges(
    photos: list[_Photo], model: _Model, state: _State, whole: float
) -> dict[str, tuple[float, float]]:
    """For the edges each size moves: the share that lie on edges in the photos, and the share
    that run into an edge the size does not move."""
    mesh = model.at(state.change)
    each = model.grow | model.given
    on: dict[str, list[Array]] = {name: [] for name in each}
    into: dict[str, list[Array]] = {name: [] for name in each}
    for photo, camera in zip(photos, state.cameras, strict=True):
        edges = _edges(mesh, camera, photo.size, whole)
        if not len(edges.pixel):
            continue
        good = np.abs(_snap(photo, edges, WINDOWS[-1])) <= ON_EDGE * SIDE
        a, b = edges.ends.T
        for name, grow in each.items():
            push = grow[a] * (1 - edges.share) + grow[b] * edges.share
            moved = _project(camera, edges.solid + push * 0.01, photo.size, whole)[:, :2]
            far = np.abs(np.einsum("ij,ij->i", moved - edges.pixel, edges.across))
            if far.max() <= 1e-6:
                continue
            its, still = far > 0.3 * far.max(), far < 0.05 * far.max()
            on[name].append(good[its])
            if still.any():
                apart = np.square(edges.pixel[its][:, None] - edges.pixel[still][None]).sum(axis=2)
                into[name].append(apart.min(axis=1) < (2 * ON_EDGE * SIDE) ** 2)
    return {n: (_mean(on[n]), _mean(into[n])) for n in each}


def _mean(parts: list[Array]) -> float:
    return float(np.concatenate(parts).mean()) if parts else 0.0


def _share(
    photos: list[_Photo], mesh: trimesh.Trimesh, cameras: list[Array], whole: float
) -> float:
    pairs = zip(photos, cameras, strict=True)
    return float(np.mean([_on_edge(p, _edges(mesh, c, p.size, whole)) for p, c in pairs]))


def fit(source: str, body_at: int, spec: PartSpec, images: list[Image.Image]) -> Fit:
    """Fit the program ``source`` (its body starts at ``body_at``) to the photos."""
    result = Fit()
    views = {v.photo: v for v in spec.photo_views if 1 <= v.photo <= len(images)}
    photos = []
    for number, view in sorted(views.items()):
        box = view.part_box
        if box is not None and min(box.right - box.left, box.bottom - box.top) > 8:
            photos.append(_prepare(number, images[number - 1], box))
    if not photos:
        result.note = "no photo has the whole part in view"
        return result
    header, body = source[:body_at], source[body_at:]
    # Clearances are for printing. The photo shows the part itself.
    zero = {p.name: 0.0 for p in find_parameters(header) if p.name.endswith("_CLEARANCE")}
    source = set_parameters(header, zero) + body
    body_at = len(source) - len(body)
    written = {p.name: p.value for p in find_parameters(body)}
    given = {d.name for d in spec.dimensions() if d.source == "measured"}
    if not given & set(written):
        result.note = "the program has no parameter for the known measurement"
        return result
    names = [d.name for d in spec.dimensions() if d.name in written and d.name not in given]
    first = {n: written[n] for n in list(dict.fromkeys(names))[:MAX_SIZES]}
    whole = max(spec.overall_mm.x, spec.overall_mm.y, spec.overall_mm.z)
    known = sorted(given & set(written))
    drift = dict.fromkeys(first, 0.0)
    sizes = {n for n, v in first.items() if v > 0}

    def value(name: str, change: float) -> float:
        """A size grows by a factor; a position at or below zero moves by a share of the part."""
        old = first[name]
        return old * math.exp(change) if old > 0 else old + change * whole

    def build() -> _Model | None:
        now = {n: value(n, d) for n, d in drift.items()}
        bigger = {n: now | {n: value(n, drift[n] + STEP)} for n in drift}
        bigger |= {n: now | {n: written[n] * math.exp(STEP)} for n in known}
        steps = {n: _stepped(written[n] if n in known else now[n], v[n]) for n, v in bigger.items()}
        got = _build(source, body_at, [now, *bigger.values()], whole)
        if got is not None:
            return split(_model(got[0], dict(zip(bigger, got[1:], strict=True)), steps, sizes))
        # One of the sizes can't be larger there: find out which, and leave it alone.
        base = _build(source, body_at, [now], whole)
        if base is None:
            return None
        each = {n: _build(source, body_at, [v], whole) for n, v in bigger.items()}
        larger = {n: g[0] for n, g in each.items() if g is not None}
        return split(_model(base[0], larger, steps, sizes))

    def split(model: _Model) -> _Model:
        model.given = {n: model.grow.pop(n) for n in known if n in model.grow}
        return model

    model = build()
    if model is None:
        result.note = "the part could not be rebuilt"
        return result

    # From a few likely cameras, let the sizes and the cameras go together, and keep the best.
    likely = [_find_cameras(model.mesh, p, views[p.number], whole) for p in photos]
    tries: list[tuple[float, _State]] = []
    first_aim = _State(dict.fromkeys(model.grow, 0.0), [c[0] for c in likely], np.eye(1), [])
    apart_at_first = _own_edges(photos, model, first_aim, whole)
    named = [
        (math.radians(views[p.number].azimuth_deg), math.radians(views[p.number].elevation_deg))
        for p in photos
    ]
    for k in range(STARTS):
        cameras = [c[min(k // 2, len(c) - 1)] for c in likely]
        change = dict.fromkeys(model.grow, 0.0)
        # Even starts search first. After a search the edges are close, and a wide look could take
        # a neighbouring edge instead, such as the top rim of a thin washer for its bottom one.
        framed = [replace(p, box=p.tight) for p in photos] if k % 4 == 0 else photos
        state = _State(change, cameras, np.eye(len(change)), named)
        for _ in range(2 if k % 2 == 0 else 1):
            looks = list(WINDOWS)
            if k % 2 == 0:
                change, cameras = _search(framed, model, state.change, state.cameras, whole)
                state = _State(change, cameras, state.covariance, named)
                looks = looks[3:]
            for window in looks:
                state = _step(photos, model, state, drift, window, whole)
        turned = [
            abs(math.remainder(float(c[0]) - a, 2 * math.pi)) + abs(float(c[1]) - e)
            for c, (a, e) in zip(state.cameras, named, strict=True)
        ]
        total = _cost(photos, model.at(state.change), state.cameras, whole, 0.015)
        total += 0.1 * float(np.mean(turned))
        # A size far from its first reading needs clearly better edges to be believed.
        total += 0.01 * sum((v / SIZE_SIGMA) ** 2 for v in state.change.values())
        tries.append((total, state))
        if _share(photos, model.at(state.change), state.cameras, whole) > ALL_ON_EDGE:
            break
    best_cost, best = min(tries, key=lambda t: t[0])

    # A part has many edges, and a size can settle on the wrong one: a bearing's bore on the ring
    # around it. So where a size moved far, see if its first reading fits the photo as well.
    def shares(state: _State, model: _Model = model) -> dict[str, float]:
        return {n: on for n, (on, _) in _own_edges(photos, model, state, whole).items()}

    for name in [n for n, v in best.change.items() if abs(v) > 0.15]:
        back = _State(best.change | {name: 0.0}, best.cameras, best.covariance, named)
        for window in WINDOWS[3:]:
            back = _step(photos, model, back, drift, window, whole)
        if abs(back.change[name]) < 0.1 and shares(back)[name] > shares(best)[name] - 0.1:
            best = back
    # Another answer that fits about as well means the photos don't settle that size.
    rival = {
        n: max(abs(s.change[n] - best.change[n]) for c, s in tries if c <= best_cost + RIVAL)
        for n in best.change
    }

    # A morphed mesh is only near enough close by: build at the new sizes and settle again.
    for _ in range(REBUILDS):
        if model.near(best.change):
            break
        for name, by in best.change.items():
            drift[name] += by
        model = build()
        if model is None:
            result.note = "a fitted size did not build"
            return result
        kept = dict.fromkeys(model.grow, 0.0)
        best = _State(kept, best.cameras, np.eye(len(kept)), named)
        for window in WINDOWS[2:]:
            best = _step(photos, model, best, drift, window, whole)

    # Every photo has to match for itself: a close match in one can hide a wrong one in another.
    matched = [
        _share([p], model.at(best.change), [c], whole)
        for p, c in zip(photos, best.cameras, strict=True)
    ]
    good = [i for i, share in enumerate(matched) if share >= MIN_ON_EDGE]
    result.off = [p.number for i, p in enumerate(photos) if i not in good]
    result.on_edge = float(np.mean([matched[i] for i in good])) if good else max(matched)
    if good and result.off:
        photos = [photos[i] for i in good]
        named = [named[i] for i in good]
        best = _State(best.change, [best.cameras[i] for i in good], best.covariance, named)
        for window in WINDOWS[3:]:
            best = _step(photos, model, best, drift, window, whole)
        result.on_edge = _share(photos, model.at(best.change), best.cameras, whole)
    if result.on_edge < MIN_ON_EDGE:
        result.note = f"only {result.on_edge:.0%} of the model's edges lie on edges in the photos"
        return result
    spread = np.sqrt(np.diag(best.covariance))
    # Edges that match nothing in the photo mean the shape is not quite right there, and then
    # the sizes behind them are worth less than their scatter says.
    # The same goes for a size whose edges slid onto the edge of another feature.
    own = _own_edges(photos, model, best, whole)
    doubt = {
        n: DOUBT * (1 - on * (1 - max(0.0, into - apart_at_first.get(n, (0.0, 0.0))[1])))
        for n, (on, into) in own.items()
    }
    # The known measurement gives everything its scale, so its own edges must be right too, and
    # a poor fit elsewhere can shift the whole.
    overall = max(0.2 * (1 - result.on_edge), min((doubt[n] for n in model.given), default=DOUBT))
    for name, s in zip(best.change, spread, strict=True):
        now = value(name, drift[name] + best.change[name])
        result.values[name] = now
        relative = 1.0 if first[name] > 0 else whole / max(abs(now), 0.05 * whole)
        if float(s) * relative > UNSEEN:
            result.unseen.add(name)
        result.sigma[name] = math.hypot(
            max(float(s) * relative, overall), doubt[name], rival.get(name, 0.0) * relative / 2
        )
    for photo, camera in zip(photos, best.cameras, strict=True):
        angles = {
            "azimuth_deg": round(math.degrees(camera[0]) % 360, 1),
            "elevation_deg": round(math.degrees(camera[1]), 1),
        }
        result.views.append(views[photo.number].model_copy(update=angles))
    return result
