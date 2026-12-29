"""Side-by-side check: video frames next to the solved standard skeleton, seen from the camera.

Usage: python scripts/debug_sheet.py VIDEO MOTION.npz OUT.jpg [--cols 6]
The motion's trim window (meta.trim) is used to pick the matching video frames.
"""

import argparse
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
from v2m.motion.clip import Motion  # noqa: E402
from v2m.motion.skeleton import STANDARD, forward_kinematics, world_to_local  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("video")
ap.add_argument("motion")
ap.add_argument("out")
ap.add_argument("--cols", type=int, default=6)
a = ap.parse_args()
m = Motion.from_bytes(open(a.motion, "rb").read())
start = m.meta["trim"][0]
frames = np.linspace(0, m.frames - 1, a.cols).round().astype(int)
_, wp = forward_kinematics(STANDARD, world_to_local(STANDARD, m.rot[frames]), np.zeros((len(frames), 3)))
H = 300
tiles = []
for k, f in enumerate(frames):
    t = start + f / m.fps
    jpg = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", a.video, "-frames:v", "1",
                          "-vf", f"scale=-2:{H}", "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True).stdout
    import io
    vid = Image.open(io.BytesIO(jpg)).convert("RGB")
    fig = Image.new("RGB", (H, H), (24, 27, 33))
    d = ImageDraw.Draw(fig)
    p = wp[k] - wp[k][1] * np.array([1, 0, 1])
    s = H / 2.2
    left = {i for i, n in enumerate(STANDARD.names) if n.startswith("left")}
    for j, par in enumerate(STANDARD.parents):
        if par <= 0:
            continue
        col = (255, 140, 60) if j in left else ((90, 170, 255) if STANDARD.names[j].startswith("right") else (230, 230, 230))
        A, B = p[par], p[j]
        d.line([(H / 2 + A[0] * s, H * 0.95 - A[1] * s), (H / 2 + B[0] * s, H * 0.95 - B[1] * s)], fill=col, width=4)
    d.text((5, 5), f"{t:.2f}s", fill=(200, 200, 200))
    tile = Image.new("RGB", (vid.width + H, H))
    tile.paste(vid, (0, 0))
    tile.paste(fig, (vid.width, 0))
    tiles.append(tile)
rows = [tiles[i:i + 3] for i in range(0, len(tiles), 3)]
W = max(sum(t.width for t in r) for r in rows)
sheet = Image.new("RGB", (W, H * len(rows)), (0, 0, 0))
for r, row in enumerate(rows):
    x = 0
    for t in row:
        sheet.paste(t, (x, r * H))
        x += t.width
sheet.save(a.out, quality=85)
