"""patch_anigen.py against excerpts of AniGen's source at the pinned commit.
AniGen is MIT licensed, Copyright (c) 2026 Yi-Hua Huang and AniGen Contributors.
The full licence text is in NOTICE.

Set ANIGEN_SRC to an unpatched checkout to run the last test as well.
"""

import ast
import os
import shutil
from pathlib import Path

import numpy as np
import pytest
import trimesh

import patch_anigen as patch

POSTPROCESSING = '''from typing import *
import gc
import numpy as np
import torch
import utils3d
import nvdiffrast.torch as dr
from tqdm import tqdm
import trimesh
import trimesh.visual
import xatlas
import pyvista as pv
from pymeshfix import _meshfix
import igraph
import cv2
from PIL import Image
from .random_utils import sphere_hammersley_sequence
from .render_utils import render_multiview
from ..renderers import GaussianRenderer
from ..representations import Strivec, Gaussian, MeshExtractResult


@torch.no_grad()
def _fill_holes(verts, faces):
    g = igraph.Graph()
    mesh = _meshfix.PyTMesh()


def barycentric_transfer_attributes(
    src_mesh: trimesh.Trimesh,
    src_attrs: np.ndarray,
    dst_vertices: np.ndarray,
) -> np.ndarray:
    src_attrs = np.asarray(src_attrs, dtype=np.float64)
    dst_vertices = np.asarray(dst_vertices, dtype=np.float64)

    closest_points, _, triangle_ids = trimesh.proximity.closest_point(src_mesh, dst_vertices)

    face_indices = src_mesh.faces[triangle_ids]  # (N, 3)
    v0 = src_mesh.vertices[face_indices[:, 0]].astype(np.float64)
    v1 = src_mesh.vertices[face_indices[:, 1]].astype(np.float64)
    v2 = src_mesh.vertices[face_indices[:, 2]].astype(np.float64)

    # Barycentric coordinates via dot-product method
    e0 = v1 - v0
    e1 = v2 - v0
    w = closest_points.astype(np.float64) - v0

    d00 = np.sum(e0 * e0, axis=1)
    d01 = np.sum(e0 * e1, axis=1)
    d11 = np.sum(e1 * e1, axis=1)
    d20 = np.sum(w * e0, axis=1)
    d21 = np.sum(w * e1, axis=1)

    denom = d00 * d11 - d01 * d01
    denom = np.where(np.abs(denom) < 1e-12, 1e-12, denom)

    b1 = (d11 * d20 - d01 * d21) / denom
    b2 = (d00 * d21 - d01 * d20) / denom
    b0 = 1.0 - b1 - b2

    bary = np.stack([b0, b1, b2], axis=1)  # (N, 3)
    np.clip(bary, 0.0, None, out=bary)
    bary_sum = bary.sum(axis=1, keepdims=True)
    bary_sum = np.maximum(bary_sum, 1e-12)
    bary /= bary_sum

    a0 = src_attrs[face_indices[:, 0]]
    a1 = src_attrs[face_indices[:, 1]]
    a2 = src_attrs[face_indices[:, 2]]

    result = bary[:, 0:1] * a0 + bary[:, 1:2] * a1 + bary[:, 2:3] * a2
    return result.astype(np.float32)


@torch.no_grad()
def bake_vertex_colors_to_texture(dense_vertices, simp_uvs, texture_size=1024):
    """
    is computed via nvdiffrast interpolation, then the closest point on the
    """
    glctx = dr.RasterizeCudaContext()
    return glctx


def bake_texture(vertices, faces, uvs, texture_size=2048):
    render = dr.texture(texture, uv, uv_dr)[0]
    return render
'''

MESH_RENDERER = '''import torch
import nvdiffrast.torch as dr
from easydict import EasyDict as edict


class MeshRenderer:
    def __init__(self, rendering_options={}, device='cuda'):
        self.glctx = dr.RasterizeCudaContext(device=device)
        self.device=device
'''

PIPELINE = '''from ..utils.image_utils import load_dsine, preprocess_image, encode_image


class AnigenImageTo3DPipeline(Pipeline):
    @staticmethod
    def from_pretrained(device: str = 'cuda'):
        dinov2_model = torch.hub.load('./ckpts/dinov2', 'dinov2_vitl14_reg', pretrained=True, source='local')
        dinov2_model.to(device).eval()

        # DSINE Model
        print("Loading DSINE...")
        dsine_model = load_dsine(device)

    def run(self, orig_vertices, orig_faces, new_vertices, skin_weights, vertex_colors):
        # Transfer skin weights via barycentric interpolation
        if new_vertices.shape[0] != orig_vertices.shape[0]:
            orig_mesh = trimesh.Trimesh(vertices=orig_vertices, faces=orig_faces, process=False)
            skin_weights = barycentric_transfer_attributes(orig_mesh, skin_weights, new_vertices)

        return skin_weights, vertex_colors
'''

INRIA_HEADER = f"#\n# Copyright (C) 2023, Inria\n#\n# {patch.INRIA_MARKER} \n# under the terms of the LICENSE.md file.\n#\n"

FILES = {
    "utils/postprocessing_utils.py": POSTPROCESSING,
    "renderers/mesh_renderer.py": MESH_RENDERER,
    "pipelines/anigen_image_to_3d.py": PIPELINE,
    "renderers/gaussian_render.py": INRIA_HEADER + "class GaussianRenderer:\n    pass\n",
    "representations/gaussian/general_utils.py": INRIA_HEADER + "def inverse_sigmoid(x):\n    pass\n",
    "utils/image_utils.py": "def load_dsine(device='cuda'):\n    pass\n",
}


@pytest.fixture
def checkout(tmp_path):
    for name, text in FILES.items():
        path = tmp_path / "anigen" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return tmp_path


def edit(checkout, name, old, new):
    path = checkout / "anigen" / name
    assert old in path.read_text()
    path.write_text(path.read_text().replace(old, new))


def read(checkout, name):
    return (checkout / "anigen" / name).read_text()


def top_level_imports(source):
    return patch._imported_modules(ast.Module([n for n in ast.parse(source).body
                                               if isinstance(n, (ast.Import, ast.ImportFrom))], []))


def test_restricted_imports_are_gone(checkout):
    assert patch.main([str(checkout)]) == 0
    post = read(checkout, "utils/postprocessing_utils.py")
    assert not patch._imported_modules(ast.parse(post)) & set(patch.REMOVED_MODULES)
    assert "from .render_utils import render_multiview\n" in post and "def _fill_holes(" in post
    renderer = read(checkout, "renderers/mesh_renderer.py")
    assert "nvdiffrast" not in top_level_imports(renderer)
    assert "device='cuda'):\n        import nvdiffrast.torch as dr\n        self.glctx = dr." in renderer
    for path in checkout.rglob("*.py"):
        compile(path.read_text(), str(path), "exec")


def test_using_a_removed_package_says_what_to_do():
    scope = {}
    exec(patch.SENTINEL, scope)
    for name in ("dr", "_meshfix", "igraph"):
        with pytest.raises(RuntimeError, match="texture_size=0"):
            scope[name].anything


def test_dsine_is_replaced(checkout):
    patch.main([str(checkout)])
    source = read(checkout, "pipelines/anigen_image_to_3d.py")
    assert "dsine_model = load_normal_estimator(device)" in source and "load_dsine(device)" not in source
    assert "torch.hub.load('./ckpts/dinov2'" in source


def test_non_commercial_gaussian_code_is_replaced(checkout):
    patch.main([str(checkout)])
    for name in patch.GAUSSIAN_STUBS:
        assert "Inria" not in read(checkout, name)
    scope = {}
    exec(read(checkout, "representations/gaussian/general_utils.py"), scope)
    with pytest.raises(RuntimeError):
        scope["build_scaling_rotation"](1, 2)


def test_colours_follow_the_simplified_mesh(checkout):
    """Unpatched, AniGen returns one colour per vertex of the old mesh, and its
    exporter drops them."""
    dense = trimesh.creation.icosphere(subdivisions=3)
    small = trimesh.creation.icosphere(subdivisions=1)
    colours = (dense.vertices + 1) / 2
    skin = np.ones((len(dense.vertices), 2)) / 2

    def run():
        post = read(checkout, "utils/postprocessing_utils.py")
        functions = [n for n in ast.parse(post).body if getattr(n, "name", "") == "barycentric_transfer_attributes"]
        scope = {"np": np, "trimesh": trimesh, "Pipeline": object}
        exec(compile(ast.Module(functions, []), "post", "exec"), scope)
        source = read(checkout, "pipelines/anigen_image_to_3d.py").split("\n", 1)[1]
        exec(source, scope)
        return scope["AnigenImageTo3DPipeline"]().run(dense.vertices, dense.faces, small.vertices, skin, colours)

    assert len(run()[1]) == len(dense.vertices)
    patch.main([str(checkout)])
    new_skin, new_colours = run()
    assert len(new_skin) == len(new_colours) == len(small.vertices)
    np.testing.assert_allclose(new_colours, (small.vertices + 1) / 2, atol=0.02)


@pytest.mark.parametrize("name, old, new", [
    ("utils/postprocessing_utils.py", "import nvdiffrast.torch as dr\n", "import nvdiffrast as nvd\n"),
    ("utils/postprocessing_utils.py", "import igraph\n", ""),
    ("utils/postprocessing_utils.py", "    render = dr.texture", "    import nvdiffrast\n    render = dr.texture"),
    ("utils/postprocessing_utils.py", "    src_attrs = np.asarray(", "    dr.antialias(src_attrs)\n    src_attrs = np.asarray("),
    ("renderers/mesh_renderer.py", ", device='cuda'):", "):"),
    ("pipelines/anigen_image_to_3d.py", "load_dsine(device)", "load_dsine(device, fp16=True)"),
    ("pipelines/anigen_image_to_3d.py", "skin_weights, new_vertices)", "skin_weights, new_vertices, k=1)"),
    ("renderers/gaussian_render.py", "Copyright (C) 2023, Inria\n#\n# This software is free", "This is free"),
    ("utils/image_utils.py", "    pass\n", "    pass\n\n\npredictor = load_dsine('cuda')\n"),
    ("utils/image_utils.py", "    pass\n", "    pass  # for Non-Commercial use\n"),
])
def test_a_changed_anigen_stops_the_build(checkout, name, old, new):
    edit(checkout, name, old, new)
    with pytest.raises(AssertionError):
        patch.main([str(checkout)])


@pytest.mark.skipif("ANIGEN_SRC" not in os.environ, reason="set ANIGEN_SRC to an AniGen checkout")
def test_the_real_checkout(tmp_path):
    shutil.copytree(Path(os.environ["ANIGEN_SRC"]) / "anigen", tmp_path / "anigen")
    assert patch.main([str(tmp_path)]) == 0
    for path in (tmp_path / "anigen").rglob("*.py"):
        patch._parse(path)
