"""Turn caller GLBs into render and physics inputs for Kubric.

Per asset: decode meshopt, write a plain GLB, measure it in Blender axes (glTF
is Y-up, Blender imports it Z-up: (x, y, z) -> (x, -z, y)), and write a convex
collision hull plus a URDF whose origin is the hull centroid. render_job.py
moves the imported mesh by the same centroid so the render and the physics body
share one origin.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import trimesh

from gltf_meshopt import decode_if_meshopt
from worker_security import fetch_remote_bytes

MAX_GLB_BYTES = 96 * 1024 * 1024
MIN_SIZE_M = 0.05
MAX_SIZE_M = 6.0
DENSITY_KG_M3 = 250.0


def blender_vertices(scene_or_mesh) -> np.ndarray:
    """All world-space vertices of a trimesh scene, in Blender (Z-up) axes."""
    if isinstance(scene_or_mesh, trimesh.Scene):
        meshes = scene_or_mesh.dump(concatenate=False)
    else:
        meshes = [scene_or_mesh]
    verts = [np.asarray(m.vertices, dtype=np.float64) for m in meshes if len(m.vertices)]
    if not verts:
        raise ValueError("the GLB holds no mesh geometry")
    v = np.concatenate(verts)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], axis=1)


def urdf_text(name: str, hull_file: str, mass: float, size: np.ndarray) -> str:
    sx, sy, sz = (float(s) for s in size)
    ixx = mass / 12.0 * (sy * sy + sz * sz)
    iyy = mass / 12.0 * (sx * sx + sz * sz)
    izz = mass / 12.0 * (sx * sx + sy * sy)
    return (
        f'<?xml version="1.0"?>\n<robot name="{name}"><link name="base">'
        f'<inertial><origin xyz="0 0 0" rpy="0 0 0"/><mass value="{mass:.6f}"/>'
        f'<inertia ixx="{ixx:.8f}" ixy="0" ixz="0" iyy="{iyy:.8f}" iyz="0" izz="{izz:.8f}"/></inertial>'
        f'<collision><origin xyz="0 0 0" rpy="0 0 0"/><geometry><mesh filename="{hull_file}" scale="1 1 1"/></geometry></collision>'
        "</link></robot>\n"
    )


def prepare_asset(class_name: str, url: str, out_dir: Path) -> dict:
    """Fetch and prepare one class asset. Returns the paths and measurements."""
    out_dir.mkdir(parents=True, exist_ok=True)
    raw = fetch_remote_bytes(url, timeout=90.0, max_bytes=MAX_GLB_BYTES)
    glb, _ = decode_if_meshopt(raw, ".glb")
    glb_path = out_dir / f"{class_name}.glb"
    glb_path.write_bytes(glb)

    scene = trimesh.load(str(glb_path), file_type="glb", force="scene")
    verts = blender_vertices(scene)
    size = verts.max(axis=0) - verts.min(axis=0)
    longest = float(size.max())
    if longest <= 0:
        raise ValueError(f"asset for class '{class_name}' has no extent")
    rescale = 1.0
    if longest > MAX_SIZE_M:
        rescale = MAX_SIZE_M / longest
    elif longest < MIN_SIZE_M:
        rescale = MIN_SIZE_M / longest
    hull = trimesh.convex.convex_hull(trimesh.Trimesh(vertices=verts, process=False))
    centroid = np.asarray(hull.centroid, dtype=np.float64)
    hull_vertices = np.asarray(hull.vertices) - centroid  # raw units; the object scale applies rescale
    centered = trimesh.Trimesh(vertices=hull_vertices, faces=hull.faces, process=False)
    hull_path = out_dir / f"{class_name}_hull.obj"
    centered.export(str(hull_path))
    mass = float(np.clip(abs(centered.volume) * rescale**3 * DENSITY_KG_M3, 0.2, 400.0))
    lo = (verts.min(axis=0) - centroid) * rescale
    hi = (verts.max(axis=0) - centroid) * rescale
    urdf_path = out_dir / f"{class_name}.urdf"
    urdf_path.write_text(urdf_text(class_name, hull_path.name, mass, hi - lo))
    return {
        "glb": str(glb_path),
        "urdf": str(urdf_path),
        "hull": str(hull_path),
        "centroid": centroid.tolist(),
        "rescale": rescale,
        "bounds": [lo.tolist(), hi.tolist()],
        "size_m": (hi - lo).tolist(),
        "mass_kg": mass,
        "source": url,
    }


def prepare_all(assets: dict[str, str], out_dir: Path) -> dict[str, dict]:
    prepared = {name: prepare_asset(name, url, out_dir / name) for name, url in assets.items()}
    (out_dir / "assets.json").write_text(json.dumps(prepared, indent=2))
    return prepared
