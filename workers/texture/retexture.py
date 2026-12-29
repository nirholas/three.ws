"""Painting a whole model from a prompt.

    load_mesh -> depth image per view -> paint_view -> project onto the atlas -> GLB

`paint_view` is the image model (sdxl_engine.py). The rest runs on the CPU;
pyrender draws the depth images and needs EGL, which can be Mesa's software one.
"""

from __future__ import annotations

import io
import logging
import os
import re
import threading
from typing import Callable

import numpy as np
from PIL import Image

import texture_projection as tp
from glb_region import MAX_JSON_BYTES, malformed_is_input_error, read_glb, write_glb
from gltf_meshopt import self_contained, transcode_meshopt
from inputs import InputError
from materials import Material
from unwrap import unwrap

os.environ.setdefault("PYOPENGL_PLATFORM", "egl")

log = logging.getLogger("texture.retexture")

VIEWPOINTS_8 = [(0, 0), (45, 15), (90, 0), (135, 15), (180, 0), (225, 15), (270, 0), (315, 15)]  # azimuth, elevation
VIEWPOINTS_4 = [(0, 0), (90, 0), (180, 0), (270, 0)]

# A few bytes of JSON can declare a huge array, or place one mesh many times.
MAX_NODES = 20_000
MAX_VERTICES = 3 * tp.MAX_MESH_FACES
MAX_ARRAY_VALUES = 32_000_000
MAX_VIEW_BYTES = 512 * 1024 * 1024
_WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
# trimesh reads none of these. gltfpack turns them into plain arrays.
_NEEDS_GLTFPACK = {"EXT_meshopt_compression", "KHR_meshopt_compression", "KHR_mesh_quantization"}
# UV triangles may cover this much more than the area they occupy together.
MAX_UV_OVERLAP = 1.05
_OVERLAP_CHECK_SIZE = 512
_USED_ATTRIBUTES = ("POSITION", "NORMAL", "TEXCOORD_0")
_UNREADABLE = {"KHR_draco_mesh_compression", "EXT_mesh_gpu_instancing"}

PaintView = Callable[[Image.Image, int, int], Image.Image]

# pyrender fails when two threads draw at once, each with a context of its own.
_drawing = threading.Lock()


def _count(value) -> int:
    if type(value) is not int or value < 0:
        raise InputError("the model has a count or index that is not a whole number")
    return value


def _check(gltf: dict) -> None:
    """Refuse what this cannot keep, cannot read, or would expand too far."""
    unreadable = _UNREADABLE & (set(gltf.get("extensionsRequired", [])) | set(gltf.get("extensionsUsed", [])))
    if unreadable:
        raise InputError(f"the model uses {sorted(unreadable)[0]}; export it without that extension")
    primitives = [p for mesh in gltf.get("meshes", []) for p in mesh.get("primitives", [])]
    if gltf.get("skins") or gltf.get("animations") or any(p.get("targets") for p in primitives):
        raise InputError("the model has a skeleton, animations or morph targets, which a full retexture would "
                         "lose; repaint regions of it instead")

    accessors, nodes = gltf.get("accessors", []), gltf.get("nodes", [])
    if len(nodes) > MAX_NODES:
        raise InputError(f"the model has more than {MAX_NODES} nodes")
    if (sum(_count(a.get("count", 0)) * _WIDTH.get(a.get("type"), 16) for a in accessors) > MAX_ARRAY_VALUES
            or sum(_count(v.get("byteLength", 0)) for v in gltf.get("bufferViews", [])) > MAX_VIEW_BYTES):
        raise InputError("the model expands to too much data")

    children = [_count(child) for node in nodes for child in node.get("children", [])]
    roots = [root for scene in gltf.get("scenes", []) for root in scene.get("nodes", [])]
    if len(set(children)) != len(children) or set(children) & set(roots):
        raise InputError("the model's nodes are not a tree")

    faces = vertices = 0
    for node in nodes:
        if "mesh" not in node:
            continue
        for prim in gltf["meshes"][_count(node["mesh"])].get("primitives", []):
            count = _count(accessors[_count(prim["attributes"]["POSITION"])].get("count", 0))
            vertices += count
            if "indices" in prim:
                count = _count(accessors[_count(prim["indices"])].get("count", 0))
            faces += count // 3 if prim.get("mode", 4) == 4 else max(0, count - 2)
    tp.assert_face_budget(faces)
    if vertices > MAX_VERTICES:
        raise InputError(f"the model has {vertices} vertices, over the limit of {MAX_VERTICES}")


def _has_one_atlas(gltf: dict) -> bool:
    """Whether the model's parts can be expected to share one UV layout. With
    several materials, or a mesh placed twice, they would paint over each other."""
    placed = [node["mesh"] for node in gltf.get("nodes", []) if "mesh" in node]
    materials = {p.get("material") for mesh in placed for p in gltf["meshes"][mesh]["primitives"]}
    return len(materials) == 1 and len(set(placed)) == len(placed)


def load_mesh(data: bytes):
    """The model as one trimesh with UVs inside the unit square."""
    import trimesh

    if int.from_bytes(data[12:16], "little") > MAX_JSON_BYTES:
        raise InputError("the JSON part of the model is too large")
    with malformed_is_input_error():
        gltf, _ = read_glb(data)
        _check(gltf)
    if _NEEDS_GLTFPACK & set(gltf.get("extensionsUsed", [])):
        try:
            data = transcode_meshopt(data)
        except ValueError as exc:  # written for the caller
            # gltfpack names the temporary file it was given.
            raise InputError(re.sub(r"\S*/input\.glb", "the model", str(exc))) from exc
        with malformed_is_input_error():
            _check(read_glb(data)[0])
    with malformed_is_input_error():
        try:
            data = self_contained(data)
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        gltf, binchunk = read_glb(data)
        one_atlas = _has_one_atlas(gltf)
        # The old look is replaced, so its images need not be decoded. trimesh
        # keeps UVs only for a primitive that has a material.
        for key in ("textures", "images", "samplers"):
            gltf.pop(key, None)
        gltf["materials"] = [{}]
        # trimesh would also load the parts _check does not count: meshes that
        # are never placed, and extra attributes.
        placed = {node["mesh"] for node in gltf.get("nodes", []) if "mesh" in node}
        for i, mesh in enumerate(gltf.get("meshes", [])):
            if i not in placed:
                mesh["primitives"] = []
            for prim in mesh["primitives"]:
                prim["material"] = 0
                prim["attributes"] = {k: v for k, v in prim["attributes"].items() if k in _USED_ATTRIBUTES}
        plain = write_glb(gltf, binchunk)

    try:
        mesh = trimesh.load(io.BytesIO(plain), file_type="glb", force="mesh")
        points, faces = np.asarray(mesh.vertices), np.asarray(mesh.faces)
        # As 32-bit numbers, which is how a GLB stores them.
        with np.errstate(over="ignore"):
            finite = np.isfinite(points.astype(np.float32)).all()
        usable = len(faces) and faces.min() >= 0 and faces.max() < len(points) and finite
    except Exception as exc:  # noqa: BLE001 - trimesh raises many types for a damaged file
        log.warning("the model could not be loaded: %s", type(exc).__name__)
        raise InputError("the model could not be read as a triangle mesh") from exc
    if not usable or not _framing(mesh)[1] > 0:
        raise InputError("the model has no usable triangles")

    uv = getattr(mesh.visual, "uv", None)
    if (one_atlas and uv is not None and len(uv) == len(points) and uv.min() >= -1e-3 and uv.max() <= 1 + 1e-3
            and not _overlaps(uv, faces)):
        return mesh
    return _unwrap(mesh)


def _overlaps(uv: np.ndarray, faces: np.ndarray) -> bool:
    """Whether triangles share texels, as mirrored halves and repeated parts do.
    Only one of them could get its own picture."""
    a, b, c = (np.asarray(uv, dtype=np.float64)[faces[:, i]] for i in range(3))
    ab, ac = b - a, c - a
    area = float(np.abs(ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]).sum()) / 2
    if not 0 < area <= MAX_UV_OVERLAP:  # more than the whole square
        return True
    try:
        covered = tp.uv_barycentric_map(uv, faces, _OVERLAP_CHECK_SIZE)[2].mean()
    except InputError:
        return True
    return area > MAX_UV_OVERLAP * covered


def _framing(mesh) -> tuple[np.ndarray, float]:
    """A centre and the radius around it that holds every vertex. trimesh's own
    bounding sphere fails on a flat model."""
    points = np.asarray(mesh.vertices, dtype=np.float64)
    center = (points.min(axis=0) + points.max(axis=0)) / 2
    return center, float(np.linalg.norm(points - center, axis=1).max())


def _unit_points(mesh) -> np.ndarray:
    """The vertices moved and scaled into a sphere of radius 1."""
    center, radius = _framing(mesh)
    return (np.asarray(mesh.vertices, dtype=np.float64) - center) / radius


def _unwrap(mesh):
    import trimesh

    vertex_map, faces, uv = unwrap(_unit_points(mesh), mesh.faces)
    return trimesh.Trimesh(
        vertices=mesh.vertices[vertex_map], faces=faces, vertex_normals=mesh.vertex_normals[vertex_map],
        visual=trimesh.visual.TextureVisuals(uv=uv), process=False,
    )


def render_depth(mesh, view: tp.OrthographicView) -> Image.Image:
    """The image that tells the ControlNet the shape: near is bright, background black.

    Only the order of the values is right. pyrender converts its depth buffer
    with the perspective formula whatever camera drew it, so it is no use for
    geometry; texture_projection builds its own buffer for that.
    """
    import pyrender
    import trimesh

    bare = trimesh.Trimesh(vertices=mesh.vertices, faces=mesh.faces, process=False)
    scene = pyrender.Scene()
    scene.add(pyrender.Mesh.from_trimesh(bare, smooth=False))
    camera = pyrender.OrthographicCamera(xmag=view.xmag, ymag=view.ymag, znear=view.znear, zfar=view.zfar)
    scene.add(camera, pose=view.pose_matrix())
    with _drawing:
        renderer = pyrender.OffscreenRenderer(view.size, view.size)
        try:
            _, depth = renderer.render(scene)
        finally:
            renderer.delete()
    return Image.fromarray(tp.depth_to_control_image(np.asarray(depth, dtype=np.float32)))


def retexture(data: bytes, num_views: int, texture_size: int, material: Material, paint_view: PaintView) -> bytes:
    """Paint the model and return it as a GLB with one mesh and one material.
    `paint_view(depth_image, size, seed)` returns the painted view."""
    import trimesh

    mesh = load_mesh(data)
    # Painted at a common size: OpenGL shows nothing of a very small or large model.
    unit = trimesh.Trimesh(vertices=_unit_points(mesh), faces=mesh.faces, process=False)
    views = tp.canonical_views((0, 0, 0), 1.0, VIEWPOINTS_8 if num_views == 8 else VIEWPOINTS_4, texture_size)
    # trimesh also makes no normals for a very small triangle.
    normals = np.where(mesh.vertex_normals.any(axis=1, keepdims=True), mesh.vertex_normals, unit.vertex_normals)
    images = [paint_view(render_depth(unit, view), texture_size, i * 42) for i, view in enumerate(views)]

    atlas, weight, covered = tp.project_views_to_uv(
        np.asarray(unit.vertices, dtype=np.float32),
        np.asarray(normals, dtype=np.float32),
        np.asarray(mesh.visual.uv, dtype=np.float32),
        np.asarray(mesh.faces, dtype=np.int64),
        views,
        [np.asarray(image.convert("RGB")) for image in images],
        texture_size,
    )
    log.info("%.1f%% of the surface painted from the views, the rest filled in",
             100.0 * (weight > 0).sum() / covered.sum())

    mesh.visual = trimesh.visual.TextureVisuals(uv=mesh.visual.uv, material=trimesh.visual.material.PBRMaterial(
        baseColorTexture=Image.fromarray(atlas),
        metallicFactor=material.metallic,
        roughnessFactor=material.roughness,
    ))
    return trimesh.Scene(geometry={"mesh": mesh}).export(file_type="glb")
