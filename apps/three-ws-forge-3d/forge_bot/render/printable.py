"""GLB -> printable STL: one watertight solid on a flat base, scaled to a height in millimetres.

Steps: merge all parts, voxel-remesh when the mesh is not watertight (image-to-3D output often
has holes or internal shells), smooth, add a round plinth, union with manifold3d, scale, check.
The result is a closed, consistently wound, positive-volume mesh, which slicers accept as is.
"""

from __future__ import annotations

import io
import logging
from dataclasses import dataclass

import numpy as np
import trimesh

from forge_bot.render.turntable import RenderError, load_scene, normalized

logger = logging.getLogger("forge.printable")


@dataclass
class Printable:
    stl: bytes
    height_mm: float
    width_mm: float
    depth_mm: float
    faces: int
    watertight: bool
    volume_ml: float


def _merge(glb: bytes) -> trimesh.Trimesh:
    scene = normalized(load_scene(glb))
    mesh = scene.to_geometry() if hasattr(scene, "to_geometry") else scene.dump(concatenate=True)
    if not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0:
        raise RenderError("no printable geometry")
    return trimesh.Trimesh(vertices=mesh.vertices, faces=mesh.faces, process=True)


def _solidify(mesh: trimesh.Trimesh, resolution: int = 112) -> trimesh.Trimesh:
    """Voxel remesh: fill the volume and take its surface. Always closed and manifold.

    112 cells across the longest side is ~0.7 mm at an 80 mm print, about one FDM nozzle width.
    """
    pitch = float(max(mesh.extents)) / resolution
    vox = mesh.voxelized(pitch).fill()
    solid = vox.marching_cubes
    solid.apply_transform(vox.transform)
    trimesh.smoothing.filter_taubin(solid, iterations=6)  # smoothing keeps topology: still manifold
    return solid


def _largest(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    parts = mesh.split(only_watertight=False)
    if len(parts) <= 1:
        return mesh
    return max(parts, key=lambda p: abs(p.volume) if p.is_watertight else len(p.faces))


def make_printable(glb: bytes, height_mm: float = 80.0, base: bool = True, target_faces: int = 200_000) -> Printable:
    import manifold3d  # noqa: F401  # trimesh's boolean engine

    mesh = _merge(glb)
    if not mesh.is_watertight or not mesh.is_winding_consistent or mesh.volume <= 0:
        mesh = _solidify(mesh)
    mesh = _largest(mesh)
    if mesh.volume < 0:
        mesh.invert()
    lo, hi = mesh.bounds
    if base:
        footprint = max(hi[0] - lo[0], hi[2] - lo[2]) / 2
        plinth_h = max(0.04 * (hi[1] - lo[1]), 1e-3)
        plinth = trimesh.creation.cylinder(radius=footprint * 1.08, height=plinth_h, sections=96)
        plinth.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
        center = [(lo[0] + hi[0]) / 2, lo[1] - plinth_h / 2 + plinth_h * 0.35, (lo[2] + hi[2]) / 2]
        plinth.apply_translation(center)  # overlaps the model's bottom so the union fuses them
        try:
            mesh = trimesh.boolean.union([mesh, plinth], engine="manifold")
        except Exception as err:  # noqa: BLE001
            raise RenderError(f"could not join the base ({type(err).__name__})") from None
        # A recessed foot (a mug's) leaves sealed air pockets between it and the plinth: separate
        # inner shells. Keep the outer solid only, which fills them.
        mesh = _largest(mesh)
    if len(mesh.faces) > target_faces:
        try:
            smaller = mesh.simplify_quadric_decimation(face_count=target_faces)
            if smaller.is_watertight and smaller.volume > 0:
                mesh = smaller  # keep the decimated mesh only if it is still a closed solid
        except Exception:  # noqa: BLE001 - decimation is optional
            logger.debug("decimation_skipped", exc_info=True)
    # glTF is y-up; slicers expect z-up. Rotate, rest on z=0, scale to the requested height.
    mesh.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
    lo, hi = mesh.bounds
    scale = height_mm / float(hi[2] - lo[2])
    mesh.apply_translation([-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]])
    mesh.apply_scale(scale)
    mesh.fix_normals()
    if not mesh.is_watertight:
        mesh = _solidify(mesh)
        lo, hi = mesh.bounds
        mesh.apply_translation([0, 0, -lo[2]])
    ext = mesh.extents
    buf = io.BytesIO()
    mesh.export(buf, file_type="stl")
    return Printable(
        stl=buf.getvalue(),
        height_mm=round(float(ext[2]), 1),
        width_mm=round(float(ext[0]), 1),
        depth_mm=round(float(ext[1]), 1),
        faces=int(len(mesh.faces)),
        watertight=bool(mesh.is_watertight),
        volume_ml=round(float(mesh.volume) / 1000.0, 1),
    )
