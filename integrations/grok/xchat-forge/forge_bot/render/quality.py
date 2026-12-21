"""Is a generated mesh worth delivering? The same bar the eval grades against (eval/README.md).

Image-to-3D can come back in pieces: thin structures (wire, stems, cables) often rebuild as a few
loose fragments with most of the object missing. Delivering that as "your model" would be a fake
success, so the pipeline checks first and falls back to the design image (and refunds the quota).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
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
    # A textured model stores a vertex once per material and texture seam, so one closed surface can be
    # several index-disconnected pieces. Weld by position first: pieces are what is apart in space.
    meshes = [g for g in scene.dump() if isinstance(g, trimesh.Trimesh)]
    total = sum(len(m.faces) for m in meshes)
    if not total:
        return MeshQuality(0, 0, 0.0)
    vertices = np.vstack([m.vertices for m in meshes])
    starts = np.cumsum([0] + [len(m.vertices) for m in meshes])
    faces = np.vstack([m.faces + start for m, start in zip(meshes, starts, strict=False)])
    whole = trimesh.Trimesh(vertices, faces, process=False)
    whole.merge_vertices()
    labels = trimesh.graph.connected_component_labels(whole.edges_unique, node_count=len(whole.vertices))
    sizes = np.bincount(labels[whole.faces[:, 0]])
    return MeshQuality(total, int((sizes > 0).sum()), round(float(np.max(sizes)) / total, 3))
