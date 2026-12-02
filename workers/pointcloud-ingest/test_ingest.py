"""Build-gate tests for the PDAL ingest: pipeline shape, format policy, a real COPC round trip."""

import json
import os
import subprocess
import tempfile

import numpy as np

import ingest
from fixtures import box_room


def test_reader_selection():
    assert ingest.reader_for("room.LAZ") == "readers.las"
    assert ingest.reader_for("room.las") == "readers.las"
    assert ingest.reader_for("scan.e57") == "readers.e57"
    assert ingest.reader_for("cloud.ply") == "readers.ply"
    assert ingest.reader_for("tile.copc.laz") == "readers.copc"
    for bad in ("model.obj", "scan.xyz", "archive.zip", "noext"):
        try:
            ingest.reader_for(bad)
        except ingest.IngestError as exc:
            assert exc.code == "unsupported_format" and exc.status == 400
        else:
            raise AssertionError(bad)


def test_pipeline_shape():
    p = ingest.build_pipeline("a.las", "b.copc.laz", reader="readers.las", in_srs="EPSG:2994", out_srs="EPSG:3857", voxel=0.01)
    types = [s["type"] for s in p]
    assert types == ["readers.las", "filters.reprojection", "filters.outlier", "filters.range", "filters.voxeldownsize", "writers.copc"]
    assert p[0]["override_srs"] == "EPSG:2994" and p[1]["out_srs"] == "EPSG:3857"
    bare = ingest.build_pipeline("a.ply", "b.copc.laz", reader="readers.ply", denoise=False)
    assert [s["type"] for s in bare] == ["readers.ply", "writers.copc"]


def _write_ply(path, pts):
    with open(path, "wb") as f:
        f.write(
            (
                "ply\nformat binary_little_endian 1.0\n"
                f"element vertex {len(pts)}\nproperty double x\nproperty double y\nproperty double z\nend_header\n"
            ).encode()
        )
        f.write(pts.astype("<f8").tobytes())


def test_ply_stages_are_valid_for_the_writer():
    # PDAL rejects `precision` on a binary writers.ply; extract returned 422 in production.
    stages = ingest.ply_stages("a.laz", "a.laz", "o.ply", 0.01)
    writer = stages[-1]
    assert writer["type"] == "writers.ply"
    assert "precision" not in writer or writer["storage_mode"] == "ascii", writer


def test_ply_to_denoised_copc():
    pts = box_room()
    # Ten ghost points far outside the room must be removed by the outlier filter.
    ghosts = np.random.default_rng(1).uniform(40, 60, (10, 3))
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "room.ply")
        dst = os.path.join(d, "room.copc.laz")
        _write_ply(src, np.vstack([pts, ghosts]))
        info = ingest.ingest(src, dst, "room.ply")
        assert info["num_points"] <= len(pts) + 2, info
        assert info["num_points"] > 0.97 * len(pts), info
        assert info["bounds"]["max"][0] < 10, "ghost points survived denoising"
        with open(dst, "rb") as f:
            head = f.read(4)
        assert head == b"LASF"
        out = subprocess.run(["pdal", "info", "--metadata", dst], capture_output=True, text=True, check=True)
        meta = json.loads(out.stdout)["metadata"]
        assert "copc_info" in json.dumps(meta), "output is not COPC"


if __name__ == "__main__":
    test_reader_selection()
    test_pipeline_shape()
    test_ply_stages_are_valid_for_the_writer()
    test_ply_to_denoised_copc()
    print("ingest ok")
