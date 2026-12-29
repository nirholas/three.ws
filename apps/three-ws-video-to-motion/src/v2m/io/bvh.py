"""BVH (Biovision Hierarchy) writing and reading.

Written files use centimetres, the hips as the root with
``Xposition Yposition Zposition Zrotation Xrotation Yrotation`` and every other
joint with ``Zrotation Xrotation Yrotation`` (intrinsic ZXY, the CMU/Blender
convention). Y is up and the character faces +Z in the rest pose (a T-pose).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..motion import quat as Q

CM = 100.0


@dataclass
class BvhSkeleton:
    names: list[str]
    parents: list[int]
    offsets: np.ndarray  # (J, 3) metres, rest local offset from parent
    end_sites: dict[int, np.ndarray]  # joint -> end-site offset (metres)


def write(sk: BvhSkeleton, local: np.ndarray, root_pos: np.ndarray, fps: float) -> str:
    """``local``: (T, J, 4) local rotations; ``root_pos``: (T, 3) metres for joint 0."""
    lines = ["HIERARCHY"]

    def emit(j: int, depth: int) -> None:
        pad = "  " * depth
        kind = "ROOT" if sk.parents[j] < 0 else "JOINT"
        lines.append(f"{pad}{kind} {sk.names[j]}")
        lines.append(f"{pad}{{")
        o = sk.offsets[j] * CM
        lines.append(f"{pad}  OFFSET {o[0]:.4f} {o[1]:.4f} {o[2]:.4f}")
        if sk.parents[j] < 0:
            lines.append(f"{pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation")
        else:
            lines.append(f"{pad}  CHANNELS 3 Zrotation Xrotation Yrotation")
        kids = [k for k, p in enumerate(sk.parents) if p == j]
        for k in kids:
            emit(k, depth + 1)
        if not kids:
            e = sk.end_sites.get(j, np.array([0.0, 0.05, 0.0])) * CM
            lines.append(f"{pad}  End Site")
            lines.append(f"{pad}  {{")
            lines.append(f"{pad}    OFFSET {e[0]:.4f} {e[1]:.4f} {e[2]:.4f}")
            lines.append(f"{pad}  }}")
        lines.append(f"{pad}}}")

    emit(0, 0)
    t_count = local.shape[0]
    lines += ["MOTION", f"Frames: {t_count}", f"Frame Time: {1.0 / fps:.6f}"]
    eul = Q.unwrap_degrees(Q.to_euler_zxy(Q.make_continuous(local)), axis=0)
    # emit in hierarchy (DFS) order to match the channel layout
    order: list[int] = []

    def dfs(j: int) -> None:
        order.append(j)
        for k, p in enumerate(sk.parents):
            if p == j:
                dfs(k)

    dfs(0)
    for t in range(t_count):
        vals = [f"{v:.4f}" for v in root_pos[t] * CM]
        for j in order:
            vals += [f"{v:.4f}" for v in eul[t, j]]
        lines.append(" ".join(vals))
    return "\n".join(lines) + "\n"


def read(text: str) -> tuple[BvhSkeleton, np.ndarray, np.ndarray, float]:
    """Parse a BVH file. Returns (skeleton, local rotations (T,J,4), root positions metres (T,3), fps)."""
    tok = text.split()
    i = 0
    names: list[str] = []
    parents: list[int] = []
    offsets: list[np.ndarray] = []
    channels: list[list[str]] = []
    ends: dict[int, np.ndarray] = {}
    stack: list[int] = []
    if tok[i] != "HIERARCHY":
        raise ValueError("not a BVH file")
    i += 1
    last = -1
    while tok[i] != "MOTION":
        t = tok[i]
        if t in ("ROOT", "JOINT"):
            names.append(tok[i + 1])
            parents.append(stack[-1] if stack else -1)
            offsets.append(np.zeros(3))
            channels.append([])
            last = len(names) - 1
            i += 2
        elif t == "End":
            i += 2  # End Site
            assert tok[i] == "{"
            assert tok[i + 1] == "OFFSET"
            ends[last if not stack else stack[-1]] = np.array([float(x) for x in tok[i + 2:i + 5]]) / CM
            i += 6  # { OFFSET x y z }
        elif t == "{":
            stack.append(last)
            i += 1
        elif t == "}":
            stack.pop()
            i += 1
        elif t == "OFFSET":
            offsets[stack[-1]] = np.array([float(x) for x in tok[i + 1:i + 4]]) / CM
            i += 4
        elif t == "CHANNELS":
            n = int(tok[i + 1])
            channels[stack[-1]] = tok[i + 2:i + 2 + n]
            i += 2 + n
        else:
            raise ValueError(f"unexpected token {t!r}")
    i += 1
    frames = int(tok[i + 1])
    ft = float(tok[i + 4])
    i += 5
    data = np.array([float(x) for x in tok[i:]]).reshape(frames, -1)
    j_count = len(names)
    local = np.zeros((frames, j_count, 4))
    root = np.zeros((frames, 3))
    col = 0
    for j in range(j_count):
        ch = channels[j]
        vals = data[:, col:col + len(ch)]
        col += len(ch)
        rot_ch = [c for c in ch if c.endswith("rotation")]
        order = "".join(c[0] for c in rot_ch)
        rot_vals = np.stack([vals[:, ch.index(c)] for c in rot_ch], axis=-1)
        local[:, j] = Q.from_euler(order, rot_vals)
        if "Xposition" in ch:
            root = np.stack([vals[:, ch.index(c)] for c in ("Xposition", "Yposition", "Zposition")], axis=-1) / CM
    return BvhSkeleton(names, parents, np.array(offsets), ends), local, root, 1.0 / ft
