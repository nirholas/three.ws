"""The PDAL ingest: pipeline shape, format policy and real conversions. Needs pdal."""

import json
import os
import http.server
import struct
import subprocess
import tempfile
import threading

import numpy as np

import ingest
from fixtures import box_room, write_ply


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


def test_ply_stages_are_valid_for_the_writer():
    # PDAL rejects `precision` on a binary writers.ply.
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
        write_ply(src, np.vstack([pts, ghosts]))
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


def _convert(src, dst, **writer):
    pipeline = [src, {"type": writer.pop("type"), "filename": dst, **writer}]
    subprocess.run(["pdal", "pipeline", "--stdin"], input=json.dumps(pipeline), text=True, check=True, capture_output=True)
    return dst


def test_every_format_is_read():
    pts = box_room(spacing=0.06)
    with tempfile.TemporaryDirectory() as d:
        ply = write_ply(os.path.join(d, "room.ply"), pts)
        fine = {"scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001}
        sources = [
            _convert(ply, os.path.join(d, "room.las"), type="writers.las", **fine),
            _convert(ply, os.path.join(d, "room.laz"), type="writers.las", **fine),
            _convert(ply, os.path.join(d, "room.e57"), type="writers.e57"),
            _convert(ply, os.path.join(d, "room.copc.laz"), type="writers.copc", **fine),
        ]
        for src in sources:
            info = ingest.ingest(src, os.path.join(d, "out.copc.laz"), os.path.basename(src), denoise=False)
            assert info["num_points"] == len(pts), (src, info)
            assert abs(info["bounds"]["max"][0] - 4.0) < 0.05, (src, info)


def test_in_srs_and_out_srs_reproject_every_reader():
    # A room placed at 500000 E, 4649776 N in UTM zone 31N is on longitude 3.
    pts = box_room(spacing=0.1) + [500000.0, 4649776.0, 0.0]
    with tempfile.TemporaryDirectory() as d:
        ply = write_ply(os.path.join(d, "room.ply"), pts)
        copc = _convert(ply, os.path.join(d, "room.copc.laz"), type="writers.copc")
        for src in (ply, copc):
            info = ingest.ingest(src, os.path.join(d, "out.copc.laz"), os.path.basename(src), denoise=False,
                                 in_srs="EPSG:32631", out_srs="EPSG:3857")
            assert "Pseudo-Mercator" in info["srs"], (src, info["srs"])
            assert abs(info["bounds"]["min"][0] - 333958.5) < 1, (src, info["bounds"])  # 3 degrees in EPSG:3857


def _refused(code, fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except ingest.IngestError as exc:
        assert exc.code == code, (exc.code, exc.message)
        return
    raise AssertionError(f"{code} was not raised")


def _with_xml(e57: str, out: str, edit) -> str:
    """A copy of an E57 file with its XML changed and every page checksum left for the parser to judge."""
    raw = open(e57, "rb").read()
    start, length, page = struct.unpack("<QQQ", raw[24:48])
    pages = [raw[i:i + page - 4] for i in range(0, len(raw), page)]
    at = start // page * (page - 4) + start % page
    logical = b"".join(pages)
    xml = edit(logical[at:at + length])
    logical = logical[:at] + xml
    logical += b"\0" * (-len(logical) % (page - 4))
    body = b"".join(logical[i:i + page - 4] + b"\0\0\0\0" for i in range(0, len(logical), page - 4))
    open(out, "wb").write(body[:16] + struct.pack("<QQQQ", len(body), start, len(xml), page) + body[48:])
    return out


def test_an_e57_that_could_open_other_files_is_refused():
    with tempfile.TemporaryDirectory() as d:
        ply = write_ply(os.path.join(d, "room.ply"), box_room())
        good = _convert(ply, os.path.join(d, "room.e57"), type="writers.e57")
        ingest.check_e57(good)
        bad = os.path.join(d, "bad.e57")
        entity = b'<!DOCTYPE e57Root [<!ENTITY x SYSTEM "file:///etc/passwd">]>'
        for edit in (
            lambda x: x.replace(b"<e57Root", entity + b"<e57Root", 1),
            lambda x: b" " + x,
            lambda x: x.decode().replace("UTF-8", "UTF-16").encode("utf-16"),
            lambda x: x.replace(b"UTF-8", b"UTF-7", 1),
        ):
            _refused("unsafe_e57", ingest.check_e57, _with_xml(good, bad, edit))
        ingest.check_e57(_with_xml(good, bad, lambda x: x))
        _refused("unsafe_e57", ingest.ingest, _with_xml(good, bad, lambda x: x.replace(b"<e57Root", entity + b"<e57Root", 1)),
                 os.path.join(d, "o.copc.laz"), "bad.e57")


def test_only_epsg_codes_are_coordinate_systems():
    for good in ("EPSG:4326", "epsg:32631", "EPSG:4326+5773"):
        assert ingest.check_srs(good) == good
    assert ingest.check_srs("") is None
    for bad in ("http://127.0.0.1/x", "/etc/passwd", "/vsicurl/http://127.0.0.1/x", "EPSG:4326\n", "GEOGCS[]"):
        _refused("bad_srs", ingest.check_srs, bad)


def test_pdal_has_no_network_and_no_settings():
    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_error(404)

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/srs"
    with tempfile.TemporaryDirectory() as d:
        ply = write_ply(os.path.join(d, "room.ply"), box_room())
        # Past check_srs on purpose: this is the second wall.
        stages = [{"type": "readers.ply", "filename": ply, "override_srs": url}, {"type": "writers.las", "filename": os.path.join(d, "o.las")}]
        pipeline = os.path.join(d, "p.json")
        open(pipeline, "w").write(json.dumps({"pipeline": stages}))
        subprocess.run(["pdal", "pipeline", pipeline], capture_output=True)
        assert hits, "PDAL no longer fetches this, so the next check would prove nothing"
        hits.clear()
        try:
            ingest.run_pdal(["pipeline", pipeline], timeout=60)
        except ingest.IngestError:
            pass
        assert not hits
        os.environ["API_KEY"], before = "secret-value", os.environ.get("API_KEY")
        fake = os.path.join(d, "pdal")
        open(fake, "w").write("#!/bin/sh\nenv\n")
        os.chmod(fake, 0o755)
        path = os.environ["PATH"]
        os.environ["PATH"] = d + ":" + path
        try:
            seen = ingest.run_pdal([], timeout=60).stdout
        finally:
            os.environ["PATH"] = path
            os.environ.pop("API_KEY") if before is None else os.environ.update(API_KEY=before)
        assert "PATH=" in seen and "secret-value" not in seen
    server.shutdown()


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("ingest ok")
