"""Is a generated mesh worth delivering? The same bar the eval grades against (eval/README.md).

Image-to-3D can come back in pieces: thin structures (wire, stems, cables) often rebuild as a few
loose fragments with most of the object missing. Delivering that as "your model" would be a fake
success, so the pipeline checks first and falls back to the design image (and refunds the quota).
"""

from __future__ import annotations

from dataclasses import dataclass

import trimesh

from forge_bot.render.turntable import load_scene

MIN_FACES = 2000
MIN_LARGEST_SHARE = 0.8


@dataclass(frozen=True)
class MeshQuality:
    faces: int
    parts: int
    largest_share: float

    @property
    def ok(self) -> bool:
        return self.faces >= MIN_FACES and self.largest_share >= MIN_LARGEST_SHARE


def mesh_quality(glb: bytes) -> MeshQuality:
    scene = load_scene(glb)
    meshes = [g for g in scene.geometry.values() if isinstance(g, trimesh.Trimesh)]
    total = sum(len(m.faces) for m in meshes)
    parts = [p for m in meshes for p in m.split(only_watertight=False)]
    largest = max((len(p.faces) for p in parts), default=0)
    return MeshQuality(total, len(parts), round(largest / max(total, 1), 3))
