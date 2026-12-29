"""Draw a mesh from any angle with numpy and Pillow, with no GPU or OpenGL.

Why a software rasterizer: the renders must work headless on Linux and macOS
from ``pip install`` alone. VTK and pyrender need an OpenGL library (OSMesa or
EGL) that pip does not reliably provide on both systems, and matplotlib's 3D
axes sort whole triangles, which draws hidden faces in front on concave parts.
A z-buffer in numpy is about 200 lines, needs nothing else, and draws a few
hundred thousand triangles in well under a second.

Coordinates follow the prompt the model gets: millimetres, Z up, the part's
front faces -Y. A view is an azimuth (0 = from the front, 90 = from the right)
and an elevation (0 = level, 90 = from straight above).
"""

from __future__ import annotations

import itertools
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFilter

# The four engineering views, plus photo-matched views made on demand.
STANDARD_VIEWS: dict[str, tuple[float, float]] = {
    "front": (0.0, 0.0),
    "right": (90.0, 0.0),
    "top": (0.0, 90.0),
    "iso": (45.0, 35.264),
}

BACKGROUND = (244, 245, 247)
EDGE_COLOR = np.array([28, 33, 41], dtype=np.float32)
CAD_COLOR = np.array([150, 172, 196], dtype=np.float32)
SUPERSAMPLE = 2
MARGIN = 0.08  # empty share of the frame on each side of the part
FEATURE_ANGLE_DEG = 25.0


@dataclass(frozen=True)
class Camera:
    azimuth: float
    elevation: float
    perspective: bool = False
    fov_deg: float = 40.0


def load_mesh(path: Path) -> trimesh.Trimesh:
    mesh = trimesh.load_mesh(str(path), file_type=path.suffix.lstrip(".") or "stl")
    if not isinstance(mesh, trimesh.Trimesh):  # a Scene of several bodies
        mesh = trimesh.util.concatenate(list(mesh.geometry.values()))
    mesh.merge_vertices()
    return mesh


def camera_basis(azimuth: float, elevation: float) -> np.ndarray:
    """Rows are the camera's right, up and back (toward the viewer) axes in world space."""
    az, el = math.radians(azimuth), math.radians(elevation)
    back = np.array([math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)])
    world_up = np.array([0.0, 0.0, 1.0])
    if abs(back[2]) > 0.999:  # looking straight down or up: screen-up is the part's back (+Y)
        world_up = np.array([-math.sin(az), math.cos(az), 0.0])
    forward = -back
    right = np.cross(forward, world_up)
    right /= np.linalg.norm(right)
    up = np.cross(right, forward)
    return np.stack([right, up, back])


def _project(
    vertices: np.ndarray, camera: Camera, size: int, margin: float, fit: int | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Screen x, y in pixels and depth (larger is nearer) for each vertex.

    The view is framed on the first ``fit`` vertices (all of them by default).
    """
    framed = vertices[:fit] if fit else vertices
    center = (framed.max(axis=0) + framed.min(axis=0)) / 2
    radius = float(np.linalg.norm(framed - center, axis=1).max()) or 1.0
    local = (vertices - center) @ camera_basis(camera.azimuth, camera.elevation).T
    if camera.perspective:
        distance = radius / math.tan(math.radians(camera.fov_deg) / 2) * 1.1
        scale = distance / np.maximum(distance - local[:, 2], 1e-6)
        xy = local[:, :2] * scale[:, None]
    else:
        xy = local[:, :2]
    lo, hi = xy[: len(framed)].min(axis=0), xy[: len(framed)].max(axis=0)
    span = float(max(hi[0] - lo[0], hi[1] - lo[1])) or 1.0
    pixels = size * (1 - 2 * margin) / span
    mid = (lo + hi) / 2
    screen = np.empty_like(xy)
    screen[:, 0] = (xy[:, 0] - mid[0]) * pixels + size / 2
    screen[:, 1] = size / 2 - (xy[:, 1] - mid[1]) * pixels
    return screen, local[:, 2]


def _rasterize(
    screen: np.ndarray, depth: np.ndarray, faces: np.ndarray, size: int
) -> tuple[np.ndarray, np.ndarray]:
    """Z-buffer: for each pixel, the depth and index of the nearest face (-1 for none).

    Each triangle is cut into one horizontal span per pixel row, and all spans of
    all triangles are filled at once with numpy, so the work grows with the
    number of pixels covered rather than with the number of triangles.
    """
    zbuf = np.full(size * size, -np.inf)
    face_id = np.full(size * size, -1, dtype=np.int64)
    tri = screen[faces]  # (F, 3, 2)
    tri_depth = depth[faces]  # (F, 3)

    # Depth as a plane over the screen: z = gx * x + gy * y + z0 for each triangle.
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
    area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    keep = np.abs(area) > 1e-9
    tri, tri_depth, area, index = tri[keep], tri_depth[keep], area[keep], np.nonzero(keep)[0]
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
    za, zb, zc = tri_depth[:, 0], tri_depth[:, 1], tri_depth[:, 2]
    gx = ((zb - za) * (c[:, 1] - a[:, 1]) - (zc - za) * (b[:, 1] - a[:, 1])) / area
    gy = ((zc - za) * (b[:, 0] - a[:, 0]) - (zb - za) * (c[:, 0] - a[:, 0])) / area
    z0 = za - gx * a[:, 0] - gy * a[:, 1]

    row0 = np.clip(np.ceil(tri[:, :, 1].min(axis=1) - 0.5), 0, size).astype(np.int64)
    row1 = np.clip(np.floor(tri[:, :, 1].max(axis=1) - 0.5), -1, size - 1).astype(np.int64)
    rows_per = np.maximum(row1 - row0 + 1, 0)

    # Work in chunks of triangles so memory stays bounded on dense meshes.
    budget = 2_000_000
    starts = [0]
    running = np.cumsum(rows_per)
    while starts[-1] < len(rows_per):
        base = running[starts[-1] - 1] if starts[-1] else 0
        nxt = int(np.searchsorted(running, base + budget, side="right"))
        starts.append(max(nxt, starts[-1] + 1))
    for lo, hi in itertools.pairwise(starts):
        counts = rows_per[lo:hi]
        if counts.sum() == 0:
            continue
        t = np.repeat(np.arange(lo, hi), counts)
        first = np.repeat(np.cumsum(counts) - counts, counts)
        y = (row0[t] + np.arange(len(t)) - first).astype(np.int64)
        cy = y + 0.5
        xmin = np.full(len(t), np.inf)
        xmax = np.full(len(t), -np.inf)
        for i, j in ((0, 1), (1, 2), (2, 0)):
            ya, yb = tri[t, i, 1], tri[t, j, 1]
            xa, xb = tri[t, i, 0], tri[t, j, 0]
            crosses = ((ya <= cy) & (yb >= cy)) | ((yb <= cy) & (ya >= cy))
            crosses &= ya != yb
            x = xa + (cy - ya) * (xb - xa) / np.where(ya == yb, 1, yb - ya)
            xmin = np.where(crosses, np.minimum(xmin, x), xmin)
            xmax = np.where(crosses, np.maximum(xmax, x), xmax)
        c0 = np.clip(np.ceil(xmin - 0.5), 0, size).astype(np.int64)
        c1 = np.clip(np.floor(xmax - 0.5), -1, size - 1).astype(np.int64)
        widths = np.where(np.isfinite(xmin), np.maximum(c1 - c0 + 1, 0), 0)
        if widths.sum() == 0:
            continue
        span = np.repeat(np.arange(len(t)), widths)
        offset = np.arange(len(span)) - np.repeat(np.cumsum(widths) - widths, widths)
        px = c0[span] + offset
        py = y[span]
        ft = t[span]
        zs = gx[ft] * (px + 0.5) + gy[ft] * (py + 0.5) + z0[ft]
        pix = py * size + px
        order = np.lexsort((zs, pix))  # by pixel, then depth ascending
        pix, zs, ft = pix[order], zs[order], ft[order]
        last = np.r_[pix[1:] != pix[:-1], True]  # the nearest sample for each pixel
        pix, zs, ft = pix[last], zs[last], ft[last]
        nearer = zs > zbuf[pix]
        zbuf[pix[nearer]] = zs[nearer]
        face_id[pix[nearer]] = index[ft[nearer]]
    return zbuf.reshape(size, size), face_id.reshape(size, size)


def _edges_to_draw(mesh: trimesh.Trimesh, back: np.ndarray) -> np.ndarray:
    """Sharp edges (the outlines a CAD drawing shows) and silhouette edges, as vertex pairs."""
    adjacency = mesh.face_adjacency
    normals = mesh.face_normals
    angles = mesh.face_adjacency_angles
    sharp = angles > math.radians(FEATURE_ANGLE_DEG)
    facing = normals @ back
    silhouette = np.sign(facing[adjacency[:, 0]]) != np.sign(facing[adjacency[:, 1]])
    pairs = mesh.face_adjacency_edges[sharp | silhouette]
    # Edges with only one face (open boundaries) are always drawn.
    edges_sorted = mesh.edges_sorted
    unique, counts = np.unique(edges_sorted, axis=0, return_counts=True)
    boundary = unique[counts == 1]
    return np.vstack([pairs, boundary]) if len(boundary) else pairs


def render(
    mesh: trimesh.Trimesh,
    camera: Camera,
    size: int = 640,
    *,
    color: tuple[int, int, int] | None = None,
    face_colors: np.ndarray | None = None,
    edges: bool = True,
    background: tuple[int, int, int] = BACKGROUND,
    margin: float = MARGIN,
) -> Image.Image:
    """Shade the mesh with two lights and draw its edges. Returns an RGB image ``size`` square."""
    ss = size * SUPERSAMPLE
    vertices = np.asarray(mesh.vertices, dtype=np.float64)
    faces = np.asarray(mesh.faces, dtype=np.int64)
    screen, depth = _project(vertices, camera, ss, margin)
    zbuf, face_id = _rasterize(screen, depth, faces, ss)

    basis = camera_basis(camera.azimuth, camera.elevation)
    normals_cam = np.asarray(mesh.face_normals) @ basis.T
    key = np.array([-0.45, 0.6, 0.66])
    key /= np.linalg.norm(key)
    fill = np.array([0.6, -0.2, 0.77])
    fill /= np.linalg.norm(fill)
    lit = (
        0.35
        + 0.55 * np.clip(normals_cam @ key, 0, 1)
        + 0.2 * np.clip(normals_cam @ fill, 0, 1)
        + 0.15 * np.clip(normals_cam[:, 2], 0, 1) ** 8  # a soft highlight on faces toward us
    )
    if face_colors is not None:  # one RGB row per face, e.g. a part on a print bed
        base = np.asarray(face_colors, dtype=np.float32)
    else:
        base = (np.array(color, dtype=np.float32) if color else CAD_COLOR)[None, :]
    face_rgb = np.clip(base * lit[:, None], 0, 255)

    image = np.empty((ss, ss, 3), dtype=np.float32)
    image[:] = np.array(background, dtype=np.float32)
    covered = face_id >= 0
    image[covered] = face_rgb[face_id[covered]]

    if edges:
        _draw_edges(image, mesh, screen, depth, zbuf, basis[2], ss)

    picture = Image.fromarray(image.astype(np.uint8), "RGB")
    return picture.resize((size, size), Image.Resampling.LANCZOS)


def _draw_edges(
    image: np.ndarray,
    mesh: trimesh.Trimesh,
    screen: np.ndarray,
    depth: np.ndarray,
    zbuf: np.ndarray,
    back: np.ndarray,
    ss: int,
) -> None:
    pairs = _edges_to_draw(mesh, back)
    if len(pairs) == 0:
        return
    finite = zbuf[np.isfinite(zbuf)]
    tolerance = 0.01 * float(finite.max() - finite.min()) + 1e-6 if finite.size else 1e-3
    p0, p1 = screen[pairs[:, 0]], screen[pairs[:, 1]]
    d0, d1 = depth[pairs[:, 0]], depth[pairs[:, 1]]
    lengths = np.linalg.norm(p1 - p0, axis=1)
    steps = np.maximum(2, np.ceil(lengths * 1.5).astype(np.int64))
    total = int(steps.sum())
    edge_index = np.repeat(np.arange(len(pairs)), steps)
    offsets = np.arange(total) - np.repeat(np.cumsum(steps) - steps, steps)
    t = offsets / np.repeat(steps - 1, steps)
    points = p0[edge_index] + (p1 - p0)[edge_index] * t[:, None]
    z = d0[edge_index] + (d1 - d0)[edge_index] * t
    px = np.clip(points[:, 0].astype(np.int64), 0, ss - 1)
    py = np.clip(points[:, 1].astype(np.int64), 0, ss - 1)
    # Visible if nothing nearer covers it. Check the 3 x 3 neighbourhood so an edge on the far
    # side of a sharp corner is not hidden by its own face's depth at the next pixel.
    visible = np.zeros(total, dtype=bool)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            qx, qy = np.clip(px + dx, 0, ss - 1), np.clip(py + dy, 0, ss - 1)
            visible |= z >= zbuf[qy, qx] - tolerance
    mask = np.zeros((ss, ss), dtype=bool)
    mask[py[visible], px[visible]] = True
    # Thicken to about 1.5 px at the final size.
    thick = mask.copy()
    thick[1:, :] |= mask[:-1, :]
    thick[:, 1:] |= mask[:, :-1]
    thick[1:, 1:] |= mask[:-1, :-1]
    image[thick] = image[thick] * 0.15 + EDGE_COLOR * 0.85


def label(image: Image.Image, text: str) -> Image.Image:
    """Write a small caption in the top-left corner."""
    out = image.copy()
    draw = ImageDraw.Draw(out)
    draw.rectangle((0, 0, 8 + 7 * len(text), 20), fill=(255, 255, 255))
    draw.text((5, 4), text, fill=(40, 44, 52))
    return out


def contact_sheet(mesh: trimesh.Trimesh, size: int = 480) -> Image.Image:
    """Front, right, top and iso views on one 2 x 2 sheet, each captioned."""
    tiles = [
        label(render(mesh, Camera(*STANDARD_VIEWS[name]), size), name.upper())
        for name in ("front", "right", "top", "iso")
    ]
    gap = 6
    sheet = Image.new("RGB", (size * 2 + gap, size * 2 + gap), (255, 255, 255))
    for i, tile in enumerate(tiles):
        sheet.paste(tile, ((i % 2) * (size + gap), (i // 2) * (size + gap)))
    return sheet


def render_views(mesh: trimesh.Trimesh, out_dir: Path, size: int = 640) -> dict[str, Path]:
    """Write the four standard views as PNGs. Returns their paths by view name."""
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = {}
    for name, (az, el) in STANDARD_VIEWS.items():
        path = out_dir / f"{name}.png"
        render(mesh, Camera(az, el), size).save(path)
        paths[name] = path
    return paths


def render_photo_views(
    mesh: trimesh.Trimesh,
    views: list[dict[str, float]],
    photo_count: int,
    out_dir: Path,
    size: int = 640,
) -> dict[str, Path]:
    """One perspective render per photo, from the camera angle Grok estimated for it.

    ``views`` are ``PhotoView`` dicts (``photo``, ``azimuth_deg``, ``elevation_deg``); entries
    that name a photo that doesn't exist are skipped. Returns paths keyed ``photo-<n>``.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = {}
    for view in views:
        number = int(view["photo"])
        if not 1 <= number <= photo_count:
            continue
        path = out_dir / f"view-photo-{number}.png"
        camera = Camera(float(view["azimuth_deg"]), float(view["elevation_deg"]), perspective=True)
        render(mesh, camera, size).save(path)
        paths[f"photo-{number}"] = path
    return paths


def outline_box(mesh: trimesh.Trimesh, azimuth: float, elevation: float) -> tuple[float, float]:
    """Width and height of the part's outline in a photo-matched view, in arbitrary units."""
    vertices = np.asarray(mesh.vertices, dtype=np.float64)
    screen, _ = _project(vertices, Camera(azimuth, elevation, perspective=True), 1000, 0.0)
    width, height = np.ptp(screen, axis=0)
    return float(width), float(height)


def crop_like_render(
    image: Image.Image, box: tuple[float, float, float, float], size: int = 640
) -> Image.Image | None:
    """The part cut out of a photo in the framing ``render`` uses: centred in a square, its
    longer side filling the same share of the width. None if the box isn't usable."""
    left, top, right, bottom = box
    left, right = max(0.0, left), min(float(image.width), right)
    top, bottom = max(0.0, top), min(float(image.height), bottom)
    if right - left < 16 or bottom - top < 16:
        return None
    half = max(right - left, bottom - top) / (1 - 2 * MARGIN) / 2
    cx, cy = (left + right) / 2, (top + bottom) / 2
    # Pillow fills what falls outside the photo with black.
    cut = image.convert("RGB").crop(
        (round(cx - half), round(cy - half), round(cx + half), round(cy + half))
    )
    return cut.resize((size, size), Image.Resampling.LANCZOS)


def photo_like(
    mesh: trimesh.Trimesh,
    camera: Camera,
    size: int = 1024,
    *,
    color: tuple[int, int, int] = (190, 192, 196),
    seed: int = 0,
) -> Image.Image:
    """A synthetic 'photo': perspective, no outlines, a soft shadow on a textured surface.

    The test set uses this for objects without a freely licensed photo. Every
    such image is labelled synthetic in its ``truth.json`` and in NOTICE.
    """
    rng = np.random.default_rng(seed)
    ss = size * SUPERSAMPLE
    vertices = np.asarray(mesh.vertices, dtype=np.float64)
    faces = np.asarray(mesh.faces, dtype=np.int64)

    # A ground plane under the part, so the shadow has somewhere to fall.
    z0 = float(vertices[:, 2].min())
    light = np.array([-0.5, -0.35, 1.0])
    light /= np.linalg.norm(light)
    shadow = vertices - light[None, :] * ((vertices[:, 2] - z0) / light[2])[:, None]
    shadow[:, 2] = z0 - 1e-3
    extent = float(np.ptp(vertices[:, :2], axis=0).max()) * 1.6 + 1.0
    cx, cy = vertices[:, 0].mean(), vertices[:, 1].mean()
    ground = np.array(
        [[cx - extent, cy - extent, z0 - 2e-3], [cx + extent, cy - extent, z0 - 2e-3],
         [cx + extent, cy + extent, z0 - 2e-3], [cx - extent, cy + extent, z0 - 2e-3]]
    )  # fmt: skip
    every = np.vstack([vertices, shadow, ground])
    n = len(vertices)
    screen, depth = _project(every, camera, ss, 0.22, fit=n)
    part_screen, part_depth = screen[:n], depth[:n]
    shadow_screen = screen[n : 2 * n]

    # Surface: a smooth random pattern like a desk mat, with a falloff toward the frame edges.
    yy, xx = np.mgrid[0:ss, 0:ss].astype(np.float32) / ss
    coarse = Image.fromarray((rng.random((12, 12)) * 255).astype(np.uint8), "L")
    pattern = np.asarray(coarse.resize((ss, ss), Image.Resampling.BICUBIC), dtype=np.float32) / 255
    base_rgb = np.array([172, 160, 146], dtype=np.float32)
    surface = base_rgb[None, None, :] * (0.9 + 0.1 * pattern[..., None])
    surface += rng.normal(0, 3.0, size=(ss, ss, 1)).astype(np.float32)
    vignette = 1 - 0.3 * (((xx - 0.5) ** 2 + (yy - 0.5) ** 2) * 2)
    surface *= vignette[..., None]

    shadow_mask = Image.new("L", (ss, ss), 0)
    draw = ImageDraw.Draw(shadow_mask)
    for face in faces:
        draw.polygon([tuple(shadow_screen[i]) for i in face], fill=255)
    blurred = shadow_mask.filter(ImageFilter.GaussianBlur(ss / 120))
    shade = 1 - 0.45 * (np.asarray(blurred, dtype=np.float32) / 255)
    surface *= shade[..., None]

    _zbuf, face_id = _rasterize(part_screen, part_depth, faces, ss)
    basis = camera_basis(camera.azimuth, camera.elevation)
    normals_cam = np.asarray(mesh.face_normals) @ basis.T
    light_cam = light @ basis.T
    view_half = light_cam + np.array([0, 0, 1.0])
    view_half /= np.linalg.norm(view_half)
    diffuse = np.clip(normals_cam @ light_cam, 0, 1)
    specular = np.clip(normals_cam @ view_half, 0, 1) ** 24
    lit = 0.32 + 0.62 * diffuse
    face_rgb = np.clip(np.array(color)[None, :] * lit[:, None] + 120 * specular[:, None], 0, 255)
    covered = face_id >= 0
    surface[covered] = face_rgb[face_id[covered]]
    surface += rng.normal(0, 2.0, size=(ss, ss, 1)).astype(np.float32)  # sensor noise

    picture = Image.fromarray(np.clip(surface, 0, 255).astype(np.uint8), "RGB")
    return picture.resize((size, size), Image.Resampling.LANCZOS).filter(
        ImageFilter.GaussianBlur(0.6)
    )
