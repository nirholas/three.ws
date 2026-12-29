"""Makes a short 360 degree video of a room that does not exist, to try the pipeline with.

    python sample_video.py room.mp4 [--width 1024] [--seconds 8]

The room is 6 x 5 x 3 m with random patches on every surface. The camera walks an
arc through it at head height. Needs NumPy and ffmpeg.
"""

import argparse
import math
import subprocess
from pathlib import Path

import numpy as np

HALF = np.array([3.0, 1.5, 2.5])  # half the room, in metres: x right, y down, z forward
CELLS_PER_M = (4, 11)  # coarse and fine patches, so there is detail near and far


def camera_position(t: float) -> np.ndarray:
    """Where the camera is, for t from 0 to 1."""
    angle = math.pi * (0.15 + 0.7 * t)
    return np.array([1.1 * math.cos(angle), -0.1 + 0.15 * math.sin(6 * t), 0.9 * math.sin(angle) - 0.4])


def _rays(width: int) -> np.ndarray:
    lon = ((np.arange(width) + 0.5) / width * 2 - 1) * np.pi
    lat = (0.5 - (np.arange(width // 2) + 0.5) / (width // 2)) * np.pi
    lon, lat = np.meshgrid(lon, lat)
    return np.stack([np.cos(lat) * np.sin(lon), -np.sin(lat), np.cos(lat) * np.cos(lon)], -1).astype(np.float32)


def _frame(rays: np.ndarray, position: np.ndarray, textures: list) -> np.ndarray:
    """Where each ray leaves the room decides its colour."""
    with np.errstate(divide="ignore"):
        distance = (np.sign(rays) * HALF - position) / rays
    axis = np.argmin(distance, axis=-1)
    hit = position + rays * np.take_along_axis(distance, axis[..., None], -1)
    side = axis * 2 + (np.take_along_axis(rays, axis[..., None], -1)[..., 0] > 0)
    u = np.where(axis == 0, hit[..., 1], hit[..., 0]) + 3.5
    v = np.where(axis == 2, hit[..., 1], hit[..., 2]) + 3.5
    out = np.zeros(rays.shape, np.float32)
    for cells, texture in zip(CELLS_PER_M, textures):
        out += texture[side, (u * cells).astype(int), (v * cells).astype(int)]
    return (out / len(textures)).astype(np.uint8)


def write(path, width: int = 1024, seconds: float = 8, fps: int = 10) -> None:
    rng = np.random.default_rng(7)
    textures = [rng.integers(20, 236, (6, 7 * c, 7 * c, 3)).astype(np.float32) for c in CELLS_PER_M]
    rays = _rays(width)
    count = round(seconds * fps)
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{width // 2}",
           "-r", str(fps), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", str(path)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i in range(count):
            encoder.stdin.write(_frame(rays, camera_position(i / count), textures).tobytes())
    if encoder.returncode:
        raise RuntimeError("ffmpeg could not write the video")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Make a sample 360 degree video.")
    p.add_argument("out", type=Path)
    p.add_argument("--width", type=int, default=1024)
    p.add_argument("--seconds", type=float, default=8)
    args = p.parse_args()
    write(args.out, args.width, args.seconds)
