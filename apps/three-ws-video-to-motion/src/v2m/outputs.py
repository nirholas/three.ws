"""Turn a canonical Motion into the files people download."""

from __future__ import annotations

import io
from functools import lru_cache

import numpy as np

from .io import bvh
from .io.gltf import GLB
from .motion import quat as Q
from .motion.clip import Motion
from .motion.skeleton import STANDARD, TIPS, forward_kinematics, world_to_local
from .rigs.build import CHARACTERS, SKELETON, character_glb
from .rigs.retarget import Posed, Rig, retarget, write_animation

RIG_INFO = {
    "mannequin": {"title": "Mannequin", "description": "Neutral grey mannequin, standard proportions, T-pose bind, VRM bone names.",
                  "license": "CC0-1.0", "author": "three.ws (generated)"},
    "blocky": {"title": "Blocky", "description": "Blue blocky robot with long arms and short legs, A-pose bind, Mixamo-style bone names.",
               "license": "CC0-1.0", "author": "three.ws (generated)"},
}


@lru_cache(maxsize=8)
def bundled_glb_bytes(key: str) -> bytes:
    if key == "skeleton":
        return character_glb(SKELETON).to_bytes()
    if key not in CHARACTERS:
        raise KeyError(key)
    return character_glb(CHARACTERS[key]).to_bytes()


def bundled_rig(key: str) -> tuple[GLB, Rig]:
    g = GLB.parse(bundled_glb_bytes(key))
    return g, Rig.from_glb(g)


def animated_glb(motion: Motion, glb: GLB, rig: Rig, name: str = "capture", *, root_motion: bool = True) -> tuple[bytes, Posed]:
    posed = retarget(motion, rig, root_motion=root_motion)
    return write_animation(posed, glb, name).to_bytes(), posed


def standard_posed(motion: Motion, root_motion: bool = True) -> Posed:
    _, rig = bundled_rig("skeleton")
    return retarget(motion, rig, root_motion=root_motion)


LOOP_FILES = ("loop.glb", "loop_animation.glb", "loop.bvh")


def loop_files(loop: Motion, rig_key: str) -> dict[str, bytes]:
    """The in-place loop as extra downloads next to a full capture: the character, the bare skeleton and BVH.

    Written by a capture asked for ``loop``; the capture's own files keep the whole performance."""
    g, rig = bundled_rig(rig_key)
    char_bytes, _ = animated_glb(loop, g, rig, "loop", root_motion=False)
    std = standard_posed(loop, root_motion=False)
    sg, _ = bundled_rig("skeleton")
    return {"loop.glb": char_bytes, "loop_animation.glb": write_animation(std, sg, "loop").to_bytes(),
            "loop.bvh": bvh_text(std).encode()}


def bvh_text(posed: Posed) -> str:
    """BVH of the standard skeleton (hips as root) from a motion posed on the standard rig."""
    rig = posed.rig
    names = [n for n in STANDARD.names if n != "root"]
    parents = [names.index(STANDARD.names[STANDARD.parents[STANDARD.index(n)]]) if STANDARD.names[STANDARD.parents[STANDARD.index(n)]] in names else -1
               for n in names]
    offsets = np.array([STANDARD.rest_offset[STANDARD.index(n)] if n != "hips" else np.zeros(3) for n in names])
    ends = {}
    for i, n in enumerate(names):
        if n in TIPS and not any(p == i for p in parents):
            ends[i] = np.array(TIPS[n]) - STANDARD.rest_world[STANDARD.index(n)]
    t_count = posed.hips_t.shape[0]
    local = np.tile(Q.IDENTITY, (t_count, len(names), 1))
    for i, n in enumerate(names):
        node = rig.mapping.get(n)
        if node is not None and node in posed.local:
            local[:, i] = posed.local[node]
    # The standard skeleton's root node is identity at the origin, so the hips local
    # translation is the hips world position.
    return bvh.write(bvh.BvhSkeleton(names, parents, offsets, ends), local, posed.hips_t, posed.fps)


def thumbnail_png(motion: Motion, width: int = 960, height: int = 360, poses: int = 5) -> bytes:
    """A strip of stick-figure key poses (front view) — no imagery of the person."""
    from PIL import Image, ImageDraw

    t_count = motion.frames
    frames = np.linspace(0, t_count - 1, poses).round().astype(int)
    local = world_to_local(STANDARD, motion.rot[frames])
    _, wp = forward_kinematics(STANDARD, local, np.zeros((len(frames), 3)))
    img = Image.new("RGB", (width, height), (24, 27, 33))
    d = ImageDraw.Draw(img)
    cell = width / poses
    scale = height / 2.1
    left = {i for i, n in enumerate(STANDARD.names) if n.startswith("left")}
    for k in range(len(frames)):
        cx = cell * (k + 0.5)
        base = height * 0.95
        d.line([(cell * k + 8, base), (cell * (k + 1) - 8, base)], fill=(60, 66, 78), width=2)
        p = wp[k] - np.array([wp[k][1][0], 0.0, wp[k][1][2]])
        lowest = min(p[:, 1].min(), 0.0)
        for j, par in enumerate(STANDARD.parents):
            if par <= 0:
                continue
            a, b = p[par], p[j]
            col = (255, 140, 60) if j in left else (90, 170, 255)
            if j not in left and not STANDARD.names[j].startswith("right"):
                col = (230, 232, 236)
            d.line([(cx + a[0] * scale, base - (a[1] - lowest) * scale), (cx + b[0] * scale, base - (b[1] - lowest) * scale)],
                   fill=col, width=5)
        h = p[STANDARD.index("head")]
        r = 0.1 * scale
        d.ellipse([cx + h[0] * scale - r, base - (h[1] - lowest + 0.1) * scale - r, cx + h[0] * scale + r,
                   base - (h[1] - lowest + 0.1) * scale + r], outline=(230, 232, 236), width=4)
        d.text((cell * k + 10, 8), f"{frames[k] / motion.fps:.1f}s", fill=(160, 168, 180))
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()
