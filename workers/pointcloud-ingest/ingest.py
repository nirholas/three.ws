"""PDAL ingest: LAS, LAZ, E57, PLY or COPC in, a denoised COPC out.

COPC (Cloud Optimized Point Cloud) is a LAZ 1.4 file whose points are stored in
an octree, so a browser can range-request just the nodes it needs for the view.
PDAL does the work; this module builds its pipeline and reads back the result.
"""

from __future__ import annotations

import json
import os
import re
import struct
import subprocess
from typing import Optional

from no_network import forbid_network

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

# PDAL also takes file names and web addresses here, and would open them.
SRS = re.compile(r"EPSG:\d{4,6}(\+\d{4,6})?", re.IGNORECASE)

MAX_E57_XML_BYTES = 64 * 1024 * 1024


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


def check_srs(value: Optional[str]) -> Optional[str]:
    if value and not SRS.fullmatch(value):
        raise IngestError("bad_srs", "Give the coordinate system as an EPSG code, such as EPSG:32631.", 400)
    return value or None


def check_e57(path: str) -> None:
    """Refuse an E57 file whose XML has a document type.

    A document type can make the XML parser open local files and web addresses.
    Scanners never write one. The checks on the first bytes and the encoding
    make sure the parser reads the same text as this function.
    """
    bad = IngestError("unsafe_e57", "This E57 file is damaged or has XML that no scanner writes.", 400)
    with open(path, "rb") as f:
        header = f.read(48)
        if len(header) < 48 or header[:8] != b"ASTM-E57":
            raise bad
        start, length, page = struct.unpack("<QQQ", header[24:48])
        if page != 1024 or not 0 < length <= MAX_E57_XML_BYTES or start + length > 2**62:
            raise bad
        # Every 1024-byte page ends with a 4-byte checksum that is not part of the XML.
        first = start - start % page
        f.seek(first)
        raw = f.read(start % page + length + (length // (page - 4) + 2) * 4)
    skip = start % page
    xml = b"".join(raw[i:i + page - 4] for i in range(0, len(raw), page))[skip:skip + length]
    text = xml.removeprefix(b"\xef\xbb\xbf")
    declaration = re.match(rb"<\?xml[^>]*\?>", text)
    encoding = re.search(rb"encoding\s*=\s*[\"']([^\"']*)", declaration[0]) if declaration else None
    if (skip >= page - 4 or not declaration or (encoding and encoding[1].lower() != b"utf-8")
            or re.search(rb"<!(?!\[CDATA\[|--)", text)):
        raise bad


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
    in_srs, out_srs = check_srs(in_srs), check_srs(out_srs)
    if in_srs:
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
    # PDAL sees no setting of this service, least of all its key.
    env = {k: v for k, v in os.environ.items() if k.startswith(("PATH", "HOME", "LANG", "LC_", "TMPDIR", "PROJ_", "GDAL_"))}
    proc = subprocess.run(["pdal", *args], capture_output=True, text=True, timeout=timeout, env=env, preexec_fn=forbid_network)
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
        raise IngestError("pdal_failed", "PDAL could not read this scan: " + " ".join(tail)[:300])
    return proc


def run_pipeline(stages: list, path: str, *, timeout: int) -> None:
    """Writes the pipeline to `path` and runs it."""
    if stages[0]["type"] == "readers.e57":
        check_e57(stages[0]["filename"])
    with open(path, "w") as f:
        json.dump({"pipeline": stages}, f)
    run_pdal(["pipeline", path], timeout=timeout)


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


def ingest(src: str, dst: str, filename: str, *, timeout: int = 3600, **opts) -> dict:
    reader = reader_for(filename)
    pipeline = build_pipeline(src, dst, reader=reader, **opts)
    run_pipeline(pipeline, dst + ".pipeline.json", timeout=timeout)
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
