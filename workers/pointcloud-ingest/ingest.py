"""PDAL ingest: LAS, LAZ, E57, PLY or COPC in, a denoised COPC out.

COPC (Cloud Optimized Point Cloud) is a LAZ 1.4 file whose points are stored in
an octree, so a browser can range-request just the nodes it needs for the view.
PDAL (BSD-3-Clause) does the reading, reprojection, outlier removal and the COPC
writing; this module only builds the pipeline and reads back what it produced.
"""

from __future__ import annotations

import json
import os
import subprocess
from typing import Optional

READERS = {
    ".las": "readers.las",
    ".laz": "readers.las",
    ".e57": "readers.e57",
    ".ply": "readers.ply",
    ".copc.laz": "readers.copc",
}

# Statistical outlier removal: a point whose mean distance to its 8 nearest
# neighbours is more than 3 standard deviations above the cloud mean is noise
# (birds, specular glints, multipath ghosts).
OUTLIER_MEAN_K = 8
OUTLIER_MULTIPLIER = 3.0


class IngestError(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def reader_for(filename: str) -> str:
    name = filename.lower()
    if name.endswith(".copc.laz"):
        return READERS[".copc.laz"]
    ext = os.path.splitext(name)[1]
    if ext not in READERS or ext == ".copc.laz":
        raise IngestError(
            "unsupported_format",
            "Supported scan formats are LAS, LAZ, E57, PLY and COPC.",
            400,
        )
    return READERS[ext]


def build_pipeline(
    src: str,
    dst: str,
    *,
    reader: str,
    in_srs: Optional[str] = None,
    out_srs: Optional[str] = None,
    denoise: bool = True,
    voxel: Optional[float] = None,
) -> list:
    """The PDAL pipeline as a list of stages (json.dumps it for `pdal pipeline`)."""
    read: dict = {"type": reader, "filename": src}
    if in_srs and reader != "readers.copc":
        read["override_srs"] = in_srs
    stages: list = [read]
    if out_srs:
        stages.append({"type": "filters.reprojection", "out_srs": out_srs})
    if denoise:
        stages.append({"type": "filters.outlier", "method": "statistical", "mean_k": OUTLIER_MEAN_K, "multiplier": OUTLIER_MULTIPLIER})
        stages.append({"type": "filters.range", "limits": "Classification![7:7]"})
    if voxel:
        stages.append({"type": "filters.voxeldownsize", "cell": voxel, "mode": "center"})
    stages.append({"type": "writers.copc", "filename": dst, "forward": "all"})
    return stages


def run_pdal(args: list[str], *, timeout: int) -> subprocess.CompletedProcess:
    proc = subprocess.run(["pdal", *args], capture_output=True, text=True, timeout=timeout)
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
        raise IngestError("pdal_failed", "PDAL could not read this scan: " + " ".join(tail)[:300])
    return proc


def pdal_info(path: str, *, timeout: int = 300) -> dict:
    """Header summary (point count, bounds, SRS) without decoding every point."""
    proc = run_pdal(["info", "--summary", path], timeout=timeout)
    summary = json.loads(proc.stdout).get("summary", {})
    bounds = summary.get("bounds", {})
    return {
        "num_points": int(summary.get("num_points", 0)),
        "bounds": {
            "min": [bounds.get("minx"), bounds.get("miny"), bounds.get("minz")],
            "max": [bounds.get("maxx"), bounds.get("maxy"), bounds.get("maxz")],
        },
        "srs": (summary.get("srs") or {}).get("horizontal") or "",
        "dimensions": [d.strip() for d in str(summary.get("dimensions", "")).split(",") if d.strip()],
    }


def ingest(src: str, dst: str, filename: str, **opts) -> dict:
    reader = reader_for(filename)
    pipeline = build_pipeline(src, dst, reader=reader, **opts)
    pipe_path = dst + ".pipeline.json"
    with open(pipe_path, "w") as f:
        json.dump({"pipeline": pipeline}, f)
    run_pdal(["pipeline", pipe_path], timeout=3300)
    info = pdal_info(dst)
    if info["num_points"] <= 0:
        raise IngestError("empty_cloud", "No points were left after denoising. Try denoise=false.")
    info["bytes"] = os.path.getsize(dst)
    info["reader"] = reader
    return info


def ply_stages(src: str, name: str, dst: str, cell: float) -> list:
    """PDAL stages that voxel-thin a scan to a binary XYZ PLY for structure extraction."""
    return [
        {"type": reader_for(name), "filename": src},
        {"type": "filters.voxeldownsize", "cell": cell, "mode": "center"},
        {"type": "writers.ply", "filename": dst, "storage_mode": "little endian", "dims": "X,Y,Z"},
    ]
