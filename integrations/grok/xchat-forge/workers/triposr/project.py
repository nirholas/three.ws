"""Put the reference image's own colors on the side of the mesh it shows (no torch; the bot's test suite checks it).

TripoSR colors a mesh by sampling its triplane, which is blurry: fur, fabric, stitching, eyes and trim
smear into each other, so the style of the reference image is lost and colors bleed across edges. But
the camera is known: TripoSR reconstructs what a camera at distance 1.9 with a 40 degree field of view
sees level from the front (tsr/system.py TSR.render), so the prepared image can be projected straight
back onto the surface it shows.

    1. Rasterize the mesh from that camera: depth, facing and the triplane colors per pixel.
    2. Fit the image to the mesh's outline (the mesh comes out a few percent small). If the outlines
       still disagree, the projection would paint the wrong places: keep TripoSR's colors.
    3. Blend per pixel: the image where the surface faces the camera, TripoSR's colors toward grazing
       angles, outlines and depth edges, so there is no seam and nothing bleeds onto what is behind.
    4. Faces the camera sees get that blended image as a texture; every other face keeps vertex colors.

What the picture doesn't show keeps TripoSR's colors, cleaned up (`calm_colors`): there the triplane is a guess,
and it comes back with blotches in colors the subject doesn't have.
"""

from __future__ import annotations

import numpy as np
import trimesh
from PIL import Image

CAMERA_DISTANCE = 1.9  # TSR.render's defaults: the view TripoSR takes the input image to be
FOV_DEG = 40.0
RASTER = 512  # pixels a side for depth and visibility
TEXTURE = 1024
MIN_OVERLAP = 0.85  # outline agreement (IoU) needed after the fit
FACING = (0.2, 0.5)  # cosine to the camera: below the first the image is not used, above the second it is all used
EDGE_PX = 8.0  # raster pixels over which the image fades in from an outline or a depth edge
DEPTH_STEP = 0.03  # a jump this large between neighboring pixels is a depth edge (the model is about 1 across)


CALM_STEPS = 12  # averaging steps over neighboring vertices (each about 1% of the model's size)
PALETTE = 10
PALETTE_SHARE = 0.005  # a color must cover this much of the subject to be one of its colors
PALETTE_SOFTNESS = 0.03  # sRGB distance over which equally near blends average, so gradients stay smooth
NORMAL_STEPS = 6
MAX_DRIFT = 0.15
SCALES = (0.7, 1.7)  # the picture's size over the mesh's: 1.0 to 1.45 seen
MAX_STRETCH = 1.2  # width scale against height scale
MAX_SHIFT = 0.15
GHOST_SOLID = 0.8  # alpha
GHOST_MIN_SOLID = 0.6  # a subject less solid than this is an open frame (0.44): its faint parts are its wires
GHOST_REACH = 0.008  # of the image's longer side: the soft rim fur and thin parts keep
GRAIN_BLUR_PX = 5.0  # raster pixels: about the same reach as CALM_STEPS
GRAIN = 0.6
GRAIN_LIMIT = 1.5


def _matte(texture: Image.Image | None = None) -> trimesh.visual.material.PBRMaterial:
    # glTF's default for a missing material (or factor) is bare metal, which viewers show dark and reflective.
    return trimesh.visual.material.PBRMaterial(baseColorTexture=texture, metallicFactor=0.0, roughnessFactor=0.8)


def _colored(colors: np.ndarray) -> trimesh.visual.TextureVisuals:
    """Vertex colors (exported as COLOR_0) with a material; trimesh's ColorVisuals export has none."""
    visual = trimesh.visual.TextureVisuals(material=_matte())
    visual.vertex_attributes["color"] = np.asarray(colors)
    return visual


def linear_to_srgb(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - 0.055)


def without_ghosts(cutout: Image.Image) -> Image.Image:
    """The cutout without the see-through leftovers of a shadow or plinth, which TripoSR builds as a loose slab:
    anything faint goes unless it is right next to something solid."""
    from scipy.ndimage import distance_transform_edt

    alpha = np.asarray(cutout.getchannel("A"))
    solid = alpha > GHOST_SOLID * 255
    if solid.sum() < max(1.0, GHOST_MIN_SOLID * (alpha > 12).sum()):
        return cutout
    near = distance_transform_edt(~solid) <= max(2.0, GHOST_REACH * max(cutout.size))
    out = cutout.copy()
    out.putalpha(Image.fromarray(np.where(near, alpha, 0).astype(np.uint8)))
    return out


def camera_uv(vertices: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Where glTF-frame points (front at +Z) land in the input image, as 0-1 from the top left, and their depth."""
    depth = CAMERA_DISTANCE - vertices[:, 2]
    k = 0.5 / np.tan(np.radians(FOV_DEG / 2))
    return np.c_[0.5 + k * vertices[:, 0] / depth, 0.5 - k * vertices[:, 1] / depth], depth


def _rasterize(uv: np.ndarray, depth: np.ndarray, faces: np.ndarray, attrs: np.ndarray, size: int):
    """Nearest depth and its attributes per pixel. Faces are a few pixels wide, so sampling each one is enough."""
    zbuf = np.full(size * size, np.inf)
    out = np.zeros((size * size, attrs.shape[1]), dtype=np.float32)
    px = uv[faces] * size
    span = np.abs(px - np.roll(px, 1, axis=1)).max(axis=(1, 2))
    steps = np.clip(np.ceil(span * 1.5).astype(int), 1, 48)
    for n in np.unique(steps):
        tri = faces[steps == n]
        i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1), indexing="ij")
        keep = i + j <= n
        bary = np.c_[i[keep], j[keep], n - i[keep] - j[keep]] / n
        for part in np.array_split(tri, max(1, len(tri) * len(bary) // 2_000_000)):
            xy = np.einsum("bk,fkd->fbd", bary, uv[part]).reshape(-1, 2) * size
            z = np.einsum("bk,fk->fb", bary, depth[part]).reshape(-1)
            col, row = xy[:, 0].astype(int), xy[:, 1].astype(int)
            ok = (col >= 0) & (col < size) & (row >= 0) & (row < size)
            idx = np.flatnonzero(ok)
            cell = row[idx] * size + col[idx]
            order = np.lexsort((z[idx], cell))
            cell, first = np.unique(cell[order], return_index=True)
            idx = idx[order][first]
            closer = z[idx] < zbuf[cell]
            cell, idx = cell[closer], idx[closer]
            zbuf[cell] = z[idx]
            f, b = np.divmod(idx, len(bary))
            out[cell] = np.einsum("nk,nkd->nd", bary[b], attrs[part[f]])
    return zbuf.reshape(size, size), out.reshape(size, size, -1)


def _iou(mask: np.ndarray, uv: np.ndarray, inside: np.ndarray, fit: np.ndarray) -> float:
    """Overlap of the image's mask, seen through `fit`, with the mesh outline (`inside` per sample point)."""
    n = mask.shape[0]
    xy = ((uv - 0.5) * fit[:2] + 0.5 + fit[2:]) * n
    ij = np.clip(xy.astype(int), 0, n - 1)
    hit = mask[ij[:, 1], ij[:, 0]] & (xy >= 0).all(axis=1) & (xy < n).all(axis=1)
    return float((hit & inside).sum() / max((hit | inside).sum(), 1))


def fit_outline(mask: np.ndarray, outline: np.ndarray) -> tuple[np.ndarray, float]:
    """(scale x, scale y, shift x, shift y) taking mesh image coordinates to the image, and the overlap."""
    n = outline.shape[0]
    yy, xx = np.mgrid[0:n:3, 0:n:3]
    uv = (np.c_[xx.ravel(), yy.ravel()] + 0.5) / n
    inside = outline[yy.ravel(), xx.ravel()]
    if not inside.any() or not mask.any():
        return np.array([1.0, 1.0, 0.0, 0.0]), 0.0
    # TripoSR gets the shape right but not always the size (up to a third too small), so start from the areas.
    size = float(np.clip(np.sqrt(mask.mean() / outline.mean()), *SCALES))
    middle = (np.argwhere(mask).mean(axis=0)[::-1] + 0.5) / n - 0.5
    own = (np.argwhere(outline).mean(axis=0)[::-1] + 0.5) / n - 0.5
    fit = np.array([size, size, *np.clip(middle - size * own, -MAX_SHIFT, MAX_SHIFT)])
    best = _iou(mask, uv, inside, fit)
    for step in (0.03, 0.015, 0.007, 0.003):
        for _ in range(12):
            moved = False
            for delta in ([1, 1, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]):
                for sign in (step, -step):
                    trial = fit + sign * np.array(delta, dtype=float)
                    if not (SCALES[0] <= trial[:2].min() and trial[:2].max() <= SCALES[1]
                            and trial[:2].max() <= MAX_STRETCH * trial[:2].min()
                            and np.abs(trial[2:]).max() <= MAX_SHIFT):
                        continue
                    score = _iou(mask, uv, inside, trial)
                    if score > best:
                        best, fit, moved = score, trial, True
            if not moved:
                break
    return fit, best


def spread(values: np.ndarray, edges: np.ndarray, steps: int) -> np.ndarray:
    """Average each vertex's values with its neighbors', `steps` times: noise goes, broad areas stay."""
    from scipy.sparse import coo_matrix, diags

    n = len(values)
    i, j = np.r_[edges[:, 0], edges[:, 1]], np.r_[edges[:, 1], edges[:, 0]]
    links = coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    degree = np.asarray(links.sum(axis=1)).ravel()
    mean = diags(1.0 / np.maximum(degree, 1.0)) @ links
    out = values.astype(np.float64)
    for _ in range(steps):
        out = np.where(degree[:, None] > 0, 0.5 * out + 0.5 * (mean @ out), out)
    return out


def palette(pixels: np.ndarray, k: int = PALETTE) -> np.ndarray:
    """The subject's main colors (k-means over sRGB 0-1 pixels, farthest-point start, so it is repeatable)."""
    if len(pixels) > 6000:
        pixels = pixels[np.linspace(0, len(pixels) - 1, 6000).astype(int)]
    centers = [pixels.mean(axis=0)]
    for _ in range(k - 1):
        gap = np.min([((pixels - c) ** 2).sum(axis=1) for c in centers], axis=0)
        centers.append(pixels[int(gap.argmax())])
    found = np.array(centers)
    owner = np.zeros(len(pixels), dtype=int)
    for _ in range(12):
        owner = ((pixels[:, None] - found[None]) ** 2).sum(axis=2).argmin(axis=1)
        found = np.array([pixels[owner == c].mean(axis=0) if (owner == c).any() else found[c] for c in range(k)])
    share = np.bincount(owner, minlength=k) / len(pixels)
    return found[share >= PALETTE_SHARE] if (share >= PALETTE_SHARE).any() else found[[int(share.argmax())]]


def calm_colors(srgb: np.ndarray, edges: np.ndarray, colors: np.ndarray) -> np.ndarray:
    """TripoSR's vertex colors with the blotches smoothed out, kept to colors the subject has: each moves to the
    nearest blend of two of them (so the gray between black fabric and white thread stays gray)."""
    calm = spread(srgb, edges, CALM_STEPS)
    if len(colors) == 1:
        return np.repeat(colors, len(calm), axis=0)
    i, j = np.triu_indices(len(colors), 1)
    start, along = colors[i], colors[j] - colors[i]
    length = np.maximum((along**2).sum(axis=1), 1e-12)
    out = np.empty_like(calm)
    for at in range(0, len(calm), 20_000):
        part = calm[at : at + 20_000, None]
        t = np.clip(((part - start) * along).sum(axis=2) / length, 0.0, 1.0)
        blend = start + t[..., None] * along
        gap = ((part - blend) ** 2).sum(axis=2)
        weight = np.exp(-(gap - gap.min(axis=1, keepdims=True)) / (2 * PALETTE_SOFTNESS**2))
        out[at : at + 20_000] = (weight[..., None] * blend).sum(axis=1) / weight.sum(axis=1, keepdims=True)
    return out


def grain(raw: np.ndarray, edges: np.ndarray, shown: np.ndarray, trusted: np.ndarray) -> np.ndarray:
    """TripoSR's fine light-and-dark variation, about half as strong as the picture's own at most:
    without it fur came out flat, and at full strength the blotches came back on smooth things."""
    from scipy.ndimage import gaussian_filter

    gray = shown.mean(axis=2)
    inside = gaussian_filter(trusted.astype(float), GRAIN_BLUR_PX)
    level = gaussian_filter(np.where(trusted, gray, 0.0), GRAIN_BLUR_PX) / np.maximum(inside, 1e-6)
    wanted = float(np.median(np.abs(gray - level)[trusted]))  # the median: outlines between colors don't count
    fine = raw.mean(axis=1) - spread(raw.mean(axis=1)[:, None], edges, CALM_STEPS)[:, 0]
    strength = min(GRAIN, GRAIN * wanted / max(float(np.median(np.abs(fine))), 1e-6))
    return np.clip(fine * strength, -GRAIN_LIMIT * wanted, GRAIN_LIMIT * wanted)[:, None]


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0) + 0.055) / 1.055) ** 2.4)


def _smoothstep(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    t = np.clip((x - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _filled(image: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Invalid pixels take their nearest valid neighbor's value, so texture filtering never reaches background."""
    from scipy.ndimage import distance_transform_edt

    if valid.all() or not valid.any():
        return image
    rows, cols = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    return image[rows, cols]


def _resize(channel: np.ndarray, size: int) -> np.ndarray:
    im = Image.fromarray(channel.astype(np.float32), mode="F").resize((size, size), Image.Resampling.BILINEAR)
    return np.asarray(im)


def _linear_u8(srgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    return np.c_[np.clip(srgb_to_linear(srgb) * 255 + 0.5, 0, 255), alpha].astype(np.uint8)


def project_reference(mesh: trimesh.Trimesh, reference: Image.Image) -> tuple[trimesh.Scene, dict]:
    """The mesh with `reference` (the RGBA cutout TripoSR was given) on the surfaces it shows.

    `mesh` is in glTF orientation (orient.py) with linear vertex colors. Returns the scene to export and
    {"projected": share of the faces textured, "overlap": IoU}. "projected" is 0 when the image does not
    fit the mesh; the scene then holds the mesh with its own colors, calmed."""
    from scipy.ndimage import distance_transform_edt, maximum_filter, minimum_filter

    if mesh.visual.kind != "vertex":
        return trimesh.Scene(mesh), {"projected": 0.0, "overlap": 0.0}
    plain = trimesh.Scene(trimesh.Trimesh(vertices=mesh.vertices, faces=mesh.faces, vertex_normals=mesh.vertex_normals,
                                          visual=_colored(mesh.visual.vertex_colors), process=False))
    if reference.mode != "RGBA" or len(mesh.faces) == 0:
        return plain, {"projected": 0.0, "overlap": 0.0}
    vertices, faces = np.asarray(mesh.vertices, dtype=np.float64), np.asarray(mesh.faces)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    own = np.asarray(mesh.visual.vertex_colors)
    pixels = np.asarray(reference.resize((128, 128), Image.Resampling.BOX)).reshape(-1, 4)
    pixels = pixels[pixels[:, 3] > 250][:, :3] / 255.0
    if len(pixels) < 50:
        return plain, {"projected": 0.0, "overlap": 0.0}
    subject_colors = palette(pixels)
    raw = linear_to_srgb(own[:, :3] / 255.0)
    calm = calm_colors(raw, mesh.edges_unique, subject_colors)
    # When the picture does not fit, TripoSR's colors are all there is: at least without the blotches.
    plain = trimesh.Scene(trimesh.Trimesh(vertices=vertices, faces=faces, vertex_normals=normals,
                                          visual=_colored(_linear_u8(calm, own[:, 3])), process=False))
    uv, depth = camera_uv(vertices)
    to_camera = np.array([0.0, 0.0, CAMERA_DISTANCE]) - vertices
    to_camera /= np.linalg.norm(to_camera, axis=1, keepdims=True)
    broad = spread(normals, mesh.edges_unique, NORMAL_STEPS)  # so ripples don't make the edge of the texture ragged
    broad /= np.maximum(np.linalg.norm(broad, axis=1, keepdims=True), 1e-9)
    facing = (broad * to_camera).sum(axis=1)
    zbuf, seen = _rasterize(uv, depth, faces, np.c_[calm, facing], RASTER)
    outline = np.isfinite(zbuf)

    size = max(reference.size)
    if reference.size != (size, size):
        return plain, {"projected": 0.0, "overlap": 0.0}
    alpha = np.asarray(reference.getchannel("A").resize((RASTER, RASTER), Image.Resampling.BOX)) > 127
    fit, overlap = fit_outline(alpha, outline)
    if overlap < MIN_OVERLAP:
        return plain, {"projected": 0.0, "overlap": round(overlap, 3)}

    # The image resampled into the mesh's own view, so the texture coordinates are just camera_uv.
    sx, sy, tx, ty = fit
    a, e = sx * size / TEXTURE, sy * size / TEXTURE
    c, f = (0.5 - 0.5 * sx + tx) * size, (0.5 - 0.5 * sy + ty) * size
    warped = reference.convert("RGBa").transform((TEXTURE, TEXTURE), Image.Transform.AFFINE, (a, 0, c, 0, e, f),
                                                 resample=Image.Resampling.BILINEAR).convert("RGBA")
    image = np.asarray(warped).astype(np.float32) / 255.0
    solid = np.asarray(warped.getchannel("A").resize((RASTER, RASTER), Image.Resampling.BOX)) > 250

    # How far each pixel is from anything the image must not be trusted near.
    z = np.where(outline, zbuf, zbuf[outline].max() + 1.0)
    edge = (maximum_filter(z, 3) - minimum_filter(z, 3)) > DEPTH_STEP
    room = distance_transform_edt(np.pad(outline & solid & ~edge, 1))[1:-1, 1:-1]
    weight = _smoothstep(room, 1.0, EDGE_PX) * _smoothstep(seen[..., 3], *FACING)

    # TripoSR's overall tone drifts from the picture's: move it by the average difference where both are seen.
    trusted = weight > 0.9
    if trusted.sum() > 200:
        shown = np.stack([_resize(image[..., i], RASTER) for i in range(3)], axis=-1)
        drift = np.clip((shown[trusted] - seen[trusted][:, :3]).mean(axis=0), -MAX_DRIFT, MAX_DRIFT)
        calm = np.clip(calm + drift + grain(raw, mesh.edges_unique, shown, trusted), 0.0, 1.0)
        _, seen = _rasterize(uv, depth, faces, np.c_[calm, facing], RASTER)

    base = _filled(seen[..., :3], outline)
    w = _resize(np.where(outline, weight, 0.0), TEXTURE)[..., None]
    under = np.stack([_resize(base[..., i], TEXTURE) for i in range(3)], axis=-1)
    texture = np.clip((image[..., :3] * w + under * (1 - w)) * 255 + 0.5, 0, 255).astype(np.uint8)

    # A face takes the texture when the camera sees all of it.
    ij = np.clip((uv * RASTER).astype(int), 0, RASTER - 1)
    near = minimum_filter(np.where(outline, zbuf, np.inf), 3)[ij[:, 1], ij[:, 0]]
    visible = (depth <= near + DEPTH_STEP) & (facing > 0.15)
    front = visible[faces].all(axis=1)
    if not front.any():
        return plain, {"projected": 0.0, "overlap": round(overlap, 3)}

    rest_colors = _linear_u8(calm, own[:, 3])

    def part(pick: np.ndarray, textured: bool) -> trimesh.Trimesh:
        used, inverse = np.unique(faces[pick], return_inverse=True)
        if textured:
            visual = trimesh.visual.TextureVisuals(uv=np.c_[uv[used, 0], 1.0 - uv[used, 1]],
                                                   material=_matte(Image.fromarray(texture)))
        else:
            visual = _colored(rest_colors[used])
        # The whole mesh's normals, so the two parts shade as one surface.
        return trimesh.Trimesh(vertices=vertices[used], faces=inverse.reshape(-1, 3), vertex_normals=normals[used],
                               visual=visual, process=False)

    scene = trimesh.Scene()
    scene.add_geometry(part(front, True), node_name="front", geom_name="front")
    if not front.all():
        scene.add_geometry(part(~front, False), node_name="rest", geom_name="rest")
    return scene, {"projected": round(float(front.mean()), 3), "overlap": round(overlap, 3)}
