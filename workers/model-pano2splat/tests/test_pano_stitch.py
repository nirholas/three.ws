"""pano_stitch: trailer parsing, lens math, pairing, levelling, exit codes, stitch.json."""

import json
import math
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from pano_stitch import calibration as cal_mod
from pano_stitch import imu as imu_mod
from pano_stitch import layout, photo, report, stitch, video
from pano_stitch import trailer as T
from pano_stitch.cli import run
from pano_stitch.errors import CorruptInput, UnsupportedInput

FIX = Path(__file__).parent / "fixtures" / "insta360"
X3 = FIX / "x3_trailer_only.insv"
X5 = FIX / "x5_indexed.insv"
ONE_R = FIX / "onerr_sample.insv"
needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg is not installed")


def make_trailer(records, indexed=False):
    """Build a trailer from {record id: bytes}, in the walked or the indexed layout."""
    payload = b""
    entries = []
    for rid, data in records.items():
        entries.append((rid, len(data), len(payload)))
        payload += bytes(data) + (struct.pack("<BBI", 0, rid, len(data)) if not indexed else b"")
    if indexed:
        directory = b"".join(struct.pack("<BBII", rid, 0, ln, off) for rid, ln, off in entries)
        payload += directory + struct.pack("<BBI", 0, 0, len(directory))
    size = len(payload) + 72
    return payload + b"\0" * 32 + struct.pack("<II", size, 3) + T.MAGIC


def pb_string(num, text):
    raw = text.encode()
    return bytes([(num << 3) | 2, len(raw)]) + raw


# ---- trailer parsing on committed fixtures -------------------------------------------------


def test_x3_trailer_walked_layout():
    t = T.read_trailer(X3)
    md = t.metadata
    assert md.model == "Insta360 X3"
    assert md.calibration_v3 and not md.calibration_v6
    assert md.imu_packed and md.accel_range_g == 32.0 and md.gyro_range_dps == 2000.0
    assert set(t.records) >= {1, 3, 4}


def test_x5_trailer_indexed_layout():
    t = T.read_trailer(X5)
    md = t.metadata
    assert md.model == "Insta360 X5"
    assert md.calibration_v6 and md.calibration_v3
    assert {1, 3, 4} <= set(t.records)


def test_one_r_trailer_has_only_the_first_generation_calibration():
    md = T.read_trailer(ONE_R).metadata
    assert md.model.lower().replace(" ", "") == "insta360oner"
    assert md.calibration_v1 and not md.calibration_v3 and not md.calibration_v6


def test_walked_and_indexed_layouts_give_the_same_records(tmp_path):
    t = T.read_trailer(X3)
    records = {rid: t.record(rid) for rid in (1, 3, 4)}
    for indexed in (False, True):
        p = tmp_path / f"x{indexed}.insv"
        p.write_bytes(b"\0" * 100 + make_trailer(records, indexed))
        back = T.read_trailer(p)
        assert {rid: back.record(rid) for rid in records} == records


def test_file_without_trailer_reads_as_none(tmp_path):
    p = tmp_path / "plain.mp4"
    p.write_bytes(b"\0" * 4096)
    assert T.read_trailer(p) is None
    assert not T.has_trailer(p)


def test_impossible_trailer_size_is_corrupt(tmp_path):
    p = tmp_path / "bad.insv"
    p.write_bytes(b"\0" * 200 + b"\0" * 32 + struct.pack("<II", 10**9, 3) + T.MAGIC)
    with pytest.raises(CorruptInput):
        T.read_trailer(p)


def test_imu_and_exposure_decoding_on_x3():
    t = T.read_trailer(X3)
    ts, accel, gyro = T.decode_imu(t.record(3), t.metadata)
    assert len(ts) == 3000 and accel.shape == (3000, 3) and gyro.shape == (3000, 3)
    assert np.allclose(np.diff(ts), 0.001, atol=1e-4)
    assert 0.9 < np.linalg.norm(accel, axis=1).mean() < 1.1  # a camera at rest reads one g
    et, _ = T.decode_exposure(t.record(4))
    assert len(et) == 200 and np.all(np.diff(et) > 0)


# ---- lens model math ----------------------------------------------------------------------


def test_equidistant_axis_and_edge():
    lens = cal_mod.Lens(cal_mod.MODEL_EQUIDISTANT, cx=1000.0, cy=900.0, yaw=0, pitch=0, roll=0, radius=1000.0)
    u, v, th = cal_mod.project(lens, np.array([[0.0, 0.0, 1.0]]))
    assert (u[0], v[0], th[0]) == (1000.0, 900.0, 0.0)
    t = math.radians(50.0)  # half of the 100 degree full angle: half the radius
    u, v, _ = cal_mod.project(lens, np.array([[math.sin(t), 0.0, math.cos(t)]]))
    assert u[0] == pytest.approx(1500.0) and v[0] == pytest.approx(900.0)


def test_mei_without_distortion_matches_the_unified_model():
    lens = cal_mod.Lens(cal_mod.MODEL_MEI, cx=500.0, cy=400.0, yaw=0, pitch=0, roll=0, fx=300.0, fy=310.0, xi=0.0)
    t = math.radians(30.0)
    u, v, _ = cal_mod.project(lens, np.array([[0.0, math.sin(t), math.cos(t)]]))
    assert u[0] == pytest.approx(500.0) and v[0] == pytest.approx(400.0 + 310.0 * math.tan(t))
    lens.xi = 0.9  # the unified model: m = d_xy / (d_z + xi)
    u, v, _ = cal_mod.project(lens, np.array([[math.sin(t), 0.0, math.cos(t)]]))
    assert u[0] == pytest.approx(500.0 + 300.0 * math.sin(t) / (math.cos(t) + 0.9))


def test_radial_and_thin_prism_terms():
    lens = cal_mod.Lens(cal_mod.MODEL_MEI_R5, cx=0.0, cy=0.0, yaw=0, pitch=0, roll=0, fx=1.0, fy=1.0, xi=0.0,
                        k=(0.1, 0.02, 0, 0, 0), s=(0.01, 0, 0, 0))
    d = np.array([[0.3, 0.0, 1.0]])
    u, _, _ = cal_mod.project(lens, d)
    mx = 0.3
    r2 = mx * mx
    assert u[0] == pytest.approx(mx * (1 + 0.1 * r2 + 0.02 * r2 * r2) + 0.01 * r2)


def test_calibration_strings_parse_on_every_generation():
    for path, model in ((X3, cal_mod.MODEL_MEI), (X5, cal_mod.MODEL_MEI_R5), (ONE_R, cal_mod.MODEL_EQUIDISTANT)):
        cal = cal_mod.calibration_from_metadata(T.read_trailer(path).metadata)
        assert cal.model == model and len(cal.lenses) == 2 and cal.canvas_w > 0
    # the lens on the axis of a real calibration lands near the middle of its square
    cal = cal_mod.calibration_from_metadata(T.read_trailer(X5).metadata)
    for i, lens in enumerate(cal.lenses):
        axis = cal_mod.lens_pose(lens, i).T @ np.array([0.0, 0.0, 1.0])
        u, v, th = cal_mod.project(lens, (cal_mod.lens_pose(lens, i) @ axis)[None])
        assert th[0] == pytest.approx(0.0, abs=1e-9)
        assert abs(u[0] - cal.square * i - cal.square / 2) < 0.1 * cal.square


def test_to_frame_scales_the_calibration_square_to_the_decoded_frame():
    cal = cal_mod.Calibration("mei", [], canvas_w=4000, canvas_h=2000)
    u, v = cal_mod.to_frame(cal, 1, np.array([3000.0]), np.array([1000.0]), 1000, 1000, photo=True)
    assert (u[0], v[0]) == (500.0, 500.0)


def test_mirrored_roll():
    assert cal_mod.mirrored_roll(0.0) == 0.0
    assert cal_mod.mirrored_roll(90.5) == pytest.approx(89.5)
    assert cal_mod.mirrored_roll(-179.0) == pytest.approx(-181.0)


# ---- split pair logic --------------------------------------------------------------------


def test_pairing_orders_lens_zero_first():
    a, b = "/c/VID_20231218_150323_10_022.insv", "/c/VID_20231218_150323_00_022.insv"
    assert layout.pair_split_files([a, b]) == [b, a]


@pytest.mark.parametrize("paths", [
    ["/c/VID_20231218_150323_00_022.insv", "/c/VID_20231218_150324_10_022.insv"],
    ["/c/VID_20231218_150323_00_022.insv", "/c/VID_20231218_150323_00_023.insv"],
    ["/c/VID_20231218_150323_00_022.insv", "/c/clip.insv"],
    ["/c/VID_20231218_150323_00_022.insv"],
])
def test_pairing_rejects_files_that_are_not_one_recording(paths):
    with pytest.raises(UnsupportedInput) as exc:
        layout.pair_split_files(paths)
    assert exc.value.code == "bad_pair"


def test_sibling_is_found_next_to_the_lens_zero_file(tmp_path):
    a = tmp_path / "VID_20240101_101010_00_001.insv"
    b = tmp_path / "VID_20240101_101010_10_001.insv"
    a.write_bytes(b"x")
    assert layout.find_sibling(str(a)) is None
    b.write_bytes(b"x")
    assert layout.find_sibling(str(a)) == str(b)
    assert layout.find_sibling(str(b)) is None


def test_pair_by_trailer_when_names_were_lost(tmp_path):
    with_trailer = tmp_path / "source-0.insv"
    without = tmp_path / "source-1.insv"
    with_trailer.write_bytes(b"\0" * 64 + X3.read_bytes())
    without.write_bytes(b"\0" * 64)
    assert layout.pair_by_trailer([str(without), str(with_trailer)]) == [str(with_trailer), str(without)]
    with pytest.raises(UnsupportedInput):
        layout.pair_by_trailer([str(without), str(without)])


def test_supported_camera_names():
    for name in ("Insta360 X5", "Insta360 X3", "Insta360 X4", "Insta360 ONE X2", "Insta360 OneR", "Insta360 ONE RS"):
        layout.check_camera(name)
    for name in ("Insta360 GO 3", "Insta360 Ace Pro", ""):
        with pytest.raises(UnsupportedInput):
            layout.check_camera(name)


# ---- horizon levelling --------------------------------------------------------------------


def test_levelling_a_camera_at_rest_puts_down_at_down():
    n = 2000
    t = np.arange(n) * 0.001
    # IMU x reads minus one g when the camera is upright: down is body +x
    accel = np.tile([-0.8, 0.5, 0.33], (n, 1)) / np.linalg.norm([-0.8, 0.5, 0.33])
    gyro = np.zeros((n, 3))
    downs, quats = imu_mod.track_orientation(t, accel, gyro)
    mats = imu_mod.frame_rotations(np.array([0.5, 1.0, 1.5]), t, quats)
    expected_down = -(imu_mod.IMU_TO_BODY @ accel[0])
    for m in mats:
        assert m @ np.array([0.0, 1.0, 0.0]) == pytest.approx(expected_down, abs=1e-6)
        assert np.linalg.det(m) == pytest.approx(1.0)


def test_gyro_integration_tracks_a_rotation_about_gravity_free_axis():
    n = 3000
    t = np.arange(n) * 0.001
    gyro = np.zeros((n, 3))
    gyro[:, 0] = 30.0  # IMU x is body x: down is body x, so this is a spin about gravity
    accel = np.tile([-1.0, 0.0, 0.0], (n, 1))
    _, quats = imu_mod.track_orientation(t, accel, gyro)
    heading = imu_mod.heading_angles(quats)
    assert abs(abs(heading[-1] - heading[0]) - math.radians(30.0 * 2.999)) < 0.05


def test_heading_smoothing_removes_shake_but_keeps_the_walk():
    t = np.arange(4000) * 0.001
    walk = 0.2 * t
    shake = 0.05 * np.sin(2 * math.pi * 8 * t)
    smooth = imu_mod.gaussian_smooth(walk + shake, 200)
    assert np.abs(smooth[1000:3000] - walk[1000:3000]).max() < 0.01


def test_static_rotations_without_imu():
    mats = imu_mod.static_rotations(3)
    assert mats.shape == (3, 3, 3)
    assert mats[0] @ np.array([0.0, 1.0, 0.0]) == pytest.approx([1.0, 0.0, 0.0])


# ---- command line -------------------------------------------------------------------------


def stderr_json(capsys):
    lines = [ln for ln in capsys.readouterr().err.strip().splitlines() if ln]
    return json.loads(lines[-1])


def test_missing_file_exits_3_with_json_on_stderr(tmp_path, capsys):
    assert run(["--input", str(tmp_path / "nope.insv"), "--out", str(tmp_path / "o")]) == 3
    err = stderr_json(capsys)
    assert err["error"] == "unreadable_input" and "nope.insv" in err["message"]


def test_file_without_trailer_exits_2(tmp_path, capsys):
    p = tmp_path / "plain.insv"
    p.write_bytes(b"\0" * 4096)
    assert run(["--input", str(p), "--out", str(tmp_path / "o")]) == 2
    assert stderr_json(capsys)["error"] == "no_insta360_trailer"


def test_unrecognised_camera_exits_2_and_names_the_model(tmp_path, capsys):
    p = tmp_path / "go.insv"
    p.write_bytes(b"\0" * 128 + make_trailer({1: pb_string(2, "Insta360 GO 3")}))
    assert run(["--input", str(p), "--out", str(tmp_path / "o")]) == 2
    err = stderr_json(capsys)
    assert err["error"] == "unsupported_camera" and "Insta360 GO 3" in err["message"]


def test_bad_arguments_exit_2(tmp_path, capsys):
    assert run(["--out", str(tmp_path)]) == 2
    assert stderr_json(capsys)["error"] == "bad_arguments"
    assert run(["--input", "a.insv", "--out", str(tmp_path), "--max-width", "10"]) == 2


def test_unexpected_failure_exits_1(tmp_path, capsys, monkeypatch):
    import pano_stitch.cli as cli

    def boom(_):
        raise RuntimeError("boom")

    monkeypatch.setattr(cli, "open_source", boom)
    assert run(["--input", "a.insv", "--out", str(tmp_path / "o")]) == 1
    err = stderr_json(capsys)
    assert err["error"] == "internal_error" and "boom" not in err["message"]


# ---- stitch.json schema -------------------------------------------------------------------


def test_report_has_exactly_the_documented_keys():
    src = layout.Source(layout.LAYOUT_TWO_TRACK, False, ["a"], None, "Insta360 X5")
    result = {"calibration_model": "mei_r5", "width": 7680, "height": 3840, "fps": 25, "duration_s": 24.4, "frames": 610,
              "horizon_leveled": True, "imu_samples": 24816, "warnings": ["w"], "backend": "cpu", "encoder": "libx264"}
    rep = report.build_report(src, result)
    assert tuple(rep) == report.KEYS
    assert rep["lens_layout"] in ("two_track", "side_by_side", "split_pair")
    assert rep["calibration_model"] in ("equidistant", "mei", "mei_r5")
    assert isinstance(rep["warnings"], list)


# ---- end to end on small synthetic containers ---------------------------------------------


def run_ffmpeg(args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


@needs_ffmpeg
def test_split_pair_video_end_to_end(tmp_path, capsys):
    a = tmp_path / "VID_20240101_101010_00_001.insv"
    b = tmp_path / "VID_20240101_101010_10_001.insv"
    for p, pattern in ((a, "testsrc2"), (b, "smptebars")):
        run_ffmpeg(["-f", "lavfi", "-i", f"{pattern}=size=480x480:rate=25:duration=1.2", "-f", "lavfi", "-i", "sine=duration=1.2",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-f", "mp4", str(p)])
    with open(a, "ab") as f:
        f.write(X3.read_bytes())
    out = tmp_path / "out"
    assert run(["--input", f"{b},{a}", "--out", str(out), "--max-width", "480", "--level-horizon", "--trim-start", "0.2"]) == 0
    rep = json.loads((out / "stitch.json").read_text())
    assert tuple(rep) == report.KEYS
    assert rep["lens_layout"] == "split_pair" and rep["camera_model"] == "Insta360 X3" and rep["calibration_model"] == "mei"
    assert (rep["width"], rep["height"]) == (480, 240)
    assert 20 <= rep["frames"] <= 25
    probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", str(out / "equirect.mp4")],
                                      capture_output=True, text=True).stdout)
    kinds = {s["codec_type"] for s in probe["streams"]}
    assert kinds == {"video", "audio"}
    lines = [json.loads(ln) for ln in capsys.readouterr().out.splitlines() if ln.startswith("{")]
    assert lines[-1] == {"stage": "stitch", "progress": 1.0}
    assert all({"stage", "progress"} == set(ln) for ln in lines)


def test_sample_indices_keep_the_first_frame_of_each_output_interval():
    sample_indices = video.sample_indices
    assert sample_indices(50, 25.0, 2.0) == [0, 13, 25, 38]
    assert sample_indices(10, 30.0, None) == list(range(10))
    assert sample_indices(10, 30.0, 60.0) == list(range(10))
    assert sample_indices(1808, 30000 / 1001, 2.0)[:3] == [0, 15, 30]
    assert len(sample_indices(1808, 30000 / 1001, 2.0)) == 121


@needs_ffmpeg
def test_fps_stitches_only_the_sampled_frames_and_keeps_the_lenses_in_step(tmp_path):
    # Every source frame is a flat grey of 16 + 4 x its index (inside TV range), in both lenses, so the
    # stitched frames show exactly which source frames were kept.
    a = tmp_path / "VID_20240101_101010_00_001.insv"
    b = tmp_path / "VID_20240101_101010_10_001.insv"
    for p in (a, b):
        run_ffmpeg(["-f", "lavfi", "-i", "color=c=gray:size=320x320:rate=25:duration=2", "-f", "lavfi", "-i", "sine=duration=2",
                    "-vf", "geq=lum='16+N*4':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-c:a", "aac",
                    "-shortest", "-f", "mp4", str(p)])
    with open(a, "ab") as f:
        f.write(X3.read_bytes())
    out = tmp_path / "out"
    assert run(["--input", f"{a},{b}", "--out", str(out), "--max-width", "320", "--fps", "2"]) == 0
    rep = json.loads((out / "stitch.json").read_text())
    assert rep["frames"] == 4 and rep["fps"] == 2.0
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(out / "equirect.mp4"), "-vf", "crop=32:32:144:64,extractplanes=y", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                         capture_output=True, check=True).stdout
    lum = [float(np.frombuffer(raw[i * 1024:(i + 1) * 1024], np.uint8).mean()) for i in range(len(raw) // 1024)]
    assert len(lum) == 4
    assert [round((v - 16) / 4) for v in lum] == [0, 13, 25, 38]
    probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", str(out / "equirect.mp4")],
                                      capture_output=True, text=True).stdout)
    assert {s["codec_type"] for s in probe["streams"]} == {"video"}


@needs_ffmpeg
def test_missing_imu_is_reported_as_a_warning_not_a_failure(tmp_path):
    t = T.read_trailer(X3)
    a = tmp_path / "VID_20240101_101010_00_001.insv"
    b = tmp_path / "VID_20240101_101010_10_001.insv"
    for p in (a, b):
        run_ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x320:rate=25:duration=0.6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", str(p)])
    with open(a, "ab") as f:
        f.write(make_trailer({1: t.record(1)}))
    out = tmp_path / "o"
    assert run(["--input", f"{a},{b}", "--out", str(out), "--max-width", "320", "--level-horizon"]) == 0
    rep = json.loads((out / "stitch.json").read_text())
    assert rep["horizon_leveled"] is False and rep["imu_samples"] == 0
    assert any(w.startswith("no_imu") for w in rep["warnings"])


@needs_ffmpeg
def test_insp_photo_end_to_end_writes_gpano_and_keeps_exif(tmp_path):
    from PIL import Image

    side = 400
    yy, xx = np.mgrid[0:side, 0:side]
    base = np.stack([xx * 255 // side, yy * 255 // side, (xx + yy) * 255 // (2 * side)], -1).astype(np.uint8)
    img = Image.fromarray(np.concatenate([base, base[::-1]], axis=1))
    exif = Image.Exif()
    exif.get_ifd(0x8769)[0x9003] = "2024:05:06 07:08:09"
    exif.get_ifd(0x8825)[2] = (51.0, 30.0, 0.0)
    exif.get_ifd(0x8825)[1] = "N"
    exif[0x010F] = "Test Maker"
    p = tmp_path / "IMG_20240506_070809_00_001.insp"
    img.save(p, "JPEG", quality=92, exif=exif.tobytes())
    with open(p, "ab") as f:
        f.write(X5.read_bytes()[-T.read_tail(open(X5, "rb"), X5.stat().st_size)[0] :])
    out = tmp_path / "out"
    assert run(["--input", str(p), "--out", str(out), "--max-width", "400"]) == 0
    rep = json.loads((out / "stitch.json").read_text())
    assert rep["frames"] == 1 and rep["camera_model"] == "Insta360 X5" and (rep["width"], rep["height"]) == (400, 200)
    result = Image.open(out / "equirect.jpg")
    assert result.size == (400, 200)
    raw = (out / "equirect.jpg").read_bytes()
    assert b"ProjectionType>equirectangular<" in raw
    got = result.getexif()
    assert got[0x010F] == "Test Maker" and got.get_ifd(0x8769)[0x9003] == "2024:05:06 07:08:09"
    assert got.get_ifd(0x8825)[1] == "N"


# NVENC opens H.264 only up to 4096 pixels wide; HEVC goes to 8192. A 5.7K clip at
# the standard preset (max width 7680) is 5760 wide.
def _fake_encoders(monkeypatch, names):
    listing = "\n".join(f" V....D {n}  encoder" for n in names)

    class Done:
        stdout = listing

    monkeypatch.setattr(video.subprocess, "run", lambda *a, **k: Done())


ALL_ENCODERS = ["h264_nvenc", "hevc_nvenc", "libx264", "libx265"]


def test_eight_bit_within_h264_nvenc_limits_stays_on_h264(monkeypatch):
    _fake_encoders(monkeypatch, ALL_ENCODERS)
    _, codec = video.encoder_plan(False, "cuda", 3840, 1920)
    assert codec == "h264_nvenc"


def test_eight_bit_wider_than_h264_nvenc_uses_hevc_nvenc(monkeypatch):
    _fake_encoders(monkeypatch, ALL_ENCODERS)
    args, codec = video.encoder_plan(False, "cuda", 5760, 2880)
    assert codec == "hevc_nvenc"
    assert args[args.index("-pix_fmt") + 1] == "yuv420p"
    assert args[args.index("-profile:v") + 1] == "main"


def test_wider_than_any_nvenc_falls_back_to_software(monkeypatch):
    _fake_encoders(monkeypatch, ALL_ENCODERS)
    assert video.encoder_plan(False, "cuda", 11520, 5760)[1] == "libx264"
    assert video.encoder_plan(True, "cuda", 11520, 5760)[1] == "libx265"


def test_wide_eight_bit_without_hevc_nvenc_uses_libx264(monkeypatch):
    _fake_encoders(monkeypatch, ["h264_nvenc", "libx264", "libx265"])
    assert video.encoder_plan(False, "cuda", 5760, 2880)[1] == "libx264"


def test_ten_bit_and_cpu_choices_are_unchanged(monkeypatch):
    _fake_encoders(monkeypatch, ALL_ENCODERS)
    assert video.encoder_plan(True, "cuda", 7680, 3840)[1] == "hevc_nvenc"
    assert video.encoder_plan(False, "cpu", 3840, 1920)[1] == "libx264"
    assert video.encoder_plan(True, "cpu", 3840, 1920)[1] == "libx265"


# ---- damaged and hostile files -------------------------------------------------------------


def test_trim_window_uses_times():
    info = layout.StreamInfo(480, 480, "yuv420p", 25.0, 250, 10.0)
    src = layout.Source(layout.LAYOUT_SIDE_BY_SIDE, False, ["a"], None, "Insta360 X3", streams=[info, info])
    assert video.trim_window(src, 2, 9) == (2.0, 7.0)
    assert video.trim_window(src, None, None) == (0.0, 10.0)
    assert video.trim_window(src, 0, 99) == (0.0, 10.0)
    with pytest.raises(UnsupportedInput):
        video.trim_window(src, 9, 2)


def make_pair(tmp_path, seconds=0.4):
    a = tmp_path / "VID_20240101_101010_00_001.insv"
    b = tmp_path / "VID_20240101_101010_10_001.insv"
    for p in (a, b):
        run_ffmpeg(["-f", "lavfi", "-i", f"testsrc2=size=1200x1200:rate=25:duration={seconds}", "-c:v", "libx264",
                    "-pix_fmt", "yuv420p", "-f", "mp4", str(p)])
    with open(a, "ab") as f:
        f.write(X3.read_bytes())
    return a, b


@needs_ffmpeg
def test_a_width_that_would_give_an_odd_height_still_encodes(tmp_path):
    a, b = make_pair(tmp_path)
    out = tmp_path / "out"
    assert run(["--input", f"{a},{b}", "--out", str(out), "--max-width", "1002", "--backend", "cuda"]) == 0
    rep = json.loads((out / "stitch.json").read_text())
    assert (rep["width"], rep["height"]) == (1000, 500)
    assert any(w.startswith("cuda_unavailable") for w in rep["warnings"])


def test_the_coarse_grid_is_not_stretched_when_the_size_is_not_a_multiple_of_the_step():
    import cv2

    geo = stitch.Geometry(1004, 502)
    # A map that is linear in x and y has to come back as the pixel coordinates themselves.
    x = np.tile((geo.cols + 0.5) * geo.step - 0.5, (len(geo.rows), 1)).astype(np.float32)
    y = np.tile(((geo.rows + 0.5) * geo.step - 0.5)[:, None], (1, len(geo.cols))).astype(np.float32)
    full_x, full_y = stitch._upsample_cpu(cv2, x, geo), stitch._upsample_cpu(cv2, y, geo)
    assert full_x.shape == (502, 1004)
    assert np.abs(full_x - np.arange(1004)).max() < 0.05
    assert np.abs(full_y - np.arange(502)[:, None]).max() < 0.05


@needs_ffmpeg
def test_a_video_that_prints_many_errors_does_not_hang(tmp_path, monkeypatch):
    a, b = make_pair(tmp_path)
    real = shutil.which("ffmpeg")
    shim = tmp_path / "bin" / "ffmpeg"
    shim.parent.mkdir()
    # More than the 64 KB a pipe holds, before the first frame.
    shim.write_text(f"#!/bin/sh\nhead -c 300000 /dev/zero | tr '\\0' x >&2\nexec {real} \"$@\"\n")
    shim.chmod(0o755)
    env = dict(os.environ, PATH=f"{shim.parent}:{os.environ['PATH']}")
    done = subprocess.run([sys.executable, "-m", "pano_stitch", "--input", f"{a},{b}", "--out", str(tmp_path / "o"), "--max-width", "320"],
                          cwd=FIX.parents[2], env=env, capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr[-500:]


def test_a_v1_calibration_without_a_canvas_height_is_corrupt():
    with pytest.raises(CorruptInput):
        cal_mod.parse_v1("_".join(["2"] + ["1"] * 13))


@pytest.mark.parametrize("bad", ["nan", "0", "x"])
def test_an_impossible_calibration_canvas_is_corrupt(bad):
    with pytest.raises(CorruptInput):
        cal_mod.calibration_from_metadata(T.Metadata(calibration_v1="_".join(["2"] + ["1"] * 12 + [bad, "10"])))


def test_an_empty_crop_window_is_ignored():
    md = T.read_trailer(X3).metadata
    md.crop = (6000, 6000, 0, 0, 0, 0)
    assert cal_mod.calibration_from_metadata(md).crop == ()


def test_an_oversized_trailer_is_refused_before_it_is_read(tmp_path, monkeypatch):
    monkeypatch.setattr(T, "MAX_TRAILER_BYTES", 1000)
    p = tmp_path / "big.insv"
    p.write_bytes(b"\0" * 5000 + b"\0" * 32 + struct.pack("<II", 4000, 3) + T.MAGIC)
    with pytest.raises(CorruptInput):
        T.read_trailer(p)


def test_an_oversized_photo_is_refused_before_it_is_decoded(tmp_path, monkeypatch, capsys):
    from PIL import Image

    p = tmp_path / "a.insp"
    Image.new("RGB", (400, 200)).save(p, "JPEG")
    with open(p, "ab") as f:
        f.write(X3.read_bytes())
    monkeypatch.setattr(photo, "MAX_PIXELS", 1000)
    assert run(["--input", str(p), "--out", str(tmp_path / "o")]) == 2
    assert stderr_json(capsys)["error"] == "photo_too_large"


@needs_ffmpeg
def test_a_playlist_that_names_other_files_is_refused(tmp_path):
    clip = tmp_path / "clip.mp4"
    run_ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=5:duration=1", str(clip)])
    playlist = tmp_path / "a.insv"
    playlist.write_text(f"ffconcat version 1.0\nfile {clip.name}\n")
    with pytest.raises(CorruptInput):
        layout.ffprobe(str(playlist))


def test_records_that_overlap_do_not_each_take_memory(tmp_path):
    import tracemalloc

    body = b"\0" * 4_000_000
    directory = b"".join(struct.pack("<BBII", rid, 0, len(body), 0) for rid in range(1, 201))
    payload = body + directory + struct.pack("<BBI", 0, 0, len(directory))
    p = tmp_path / "overlap.insv"
    p.write_bytes(payload + b"\0" * 32 + struct.pack("<II", len(payload) + 72, 3) + T.MAGIC)
    tracemalloc.start()
    try:
        assert len(T.read_trailer(p).records) == 200
        assert tracemalloc.get_traced_memory()[1] < 5 * len(body)
    finally:
        tracemalloc.stop()


def test_only_a_limited_number_of_records_is_read():
    empty = struct.pack("<BBI", 0, 5, 0)
    first = b"ab" + struct.pack("<BBI", 0, 9, 2)
    assert set(T.parse_payload(first + empty * 100)) == {5, 9}
    assert set(T.parse_payload(first + empty * 10_000)) == {5}  # read from the end
    entry = struct.pack("<BBII", 5, 0, 1, 0)
    last = struct.pack("<BBII", 9, 0, 1, 0)
    for count, found in ((100, {5, 9}), (10_000, {5})):
        directory = entry * count + last
        assert set(T.parse_payload(b"ab" + directory + struct.pack("<BBI", 0, 0, len(directory)))) == found


def test_a_motion_clock_that_stands_still_does_not_make_a_huge_filter(monkeypatch):
    sizes = []
    monkeypatch.setattr(imu_mod, "gaussian_smooth", lambda values, sigma: sizes.append(sigma) or values)
    imu_mod.frame_rotations(np.array([0.0]), np.zeros(100), np.tile([1.0, 0, 0, 0], (100, 1)))
    assert sizes[0] <= 12_000


def test_a_long_camera_name_is_cut():
    raw = b"Insta360 GO " + b"A" * 100
    assert len(T.decode_metadata(bytes([(2 << 3) | 2, len(raw)]) + raw).model) == 64


def test_a_recording_with_too_many_frames_is_refused(tmp_path):
    info = layout.StreamInfo(480, 480, "yuv420p", 25.0, 2_500_000, 100_000.0)
    src = layout.Source(layout.LAYOUT_SIDE_BY_SIDE, False, ["a"], T.read_trailer(X3), "Insta360 X3", streams=[info, info])
    with pytest.raises(UnsupportedInput) as exc:
        video.stitch_video(src, str(tmp_path), 480, False, None, None)
    assert exc.value.code == "video_too_long"


# ---- lens order, crop, blending, exposure and gyro units -----------------------------------


@needs_ffmpeg
@pytest.mark.parametrize("swapped", [False, True])
def test_the_file_says_which_track_holds_which_lens(tmp_path, swapped):
    p = tmp_path / "VID_1.insv"
    run_ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=5:duration=1", "-f", "lavfi", "-i", "testsrc2=size=128x128:rate=5:duration=1",
                "-map", "0:v", "-map", "1:v", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", str(p)])
    order = bytes([0x80, 0x05, int(swapped)])  # field 80
    with open(p, "ab") as f:
        f.write(make_trailer({1: pb_string(2, "Insta360 X5") + order}))
    src = layout.open_source([str(p)])
    assert src.layout == layout.LAYOUT_TWO_TRACK
    assert src.lens_inputs == ([(0, 1), (0, 0)] if swapped else [(0, 0), (0, 1)])
    assert [s.width for s in src.streams] == ([128, 64] if swapped else [64, 128])


def test_a_video_shows_the_middle_window_of_the_calibration_square():
    cal = cal_mod.Calibration("mei", [], canvas_w=4000, canvas_h=2000, crop=(2000, 2000, 1000, 1000, 0, 0))
    u, v = cal_mod.to_frame(cal, 1, np.array([2500.0, 3000.0]), np.array([500.0, 1000.0]), 500, 500)
    assert list(u) == [0.0, 250.0] and list(v) == [0.0, 250.0]


def test_the_lenses_fade_into_each_other_at_the_seam():
    lenses = [cal_mod.Lens(cal_mod.MODEL_EQUIDISTANT, cx=500.0 + 1000 * i, cy=500.0, yaw=0, pitch=0, roll=0, radius=500.0) for i in (0, 1)]
    cal = cal_mod.Calibration(cal_mod.MODEL_EQUIDISTANT, lenses, 2000, 1000)
    (_, _, w0), (_, _, w1) = stitch.Geometry(720, 360).coarse_maps(cal, [(1000, 1000)] * 2, np.eye(3))
    assert w0.max() == w1.max() == 1.0
    assert np.allclose(w0 + w1, 1.0, atol=1e-5)
    assert ((w0 > 0.2) & (w0 < 0.8)).any()


def test_the_exposure_of_the_lenses_is_matched():
    means = np.array([[120.0, 100.0, 80.0], [60.0, 100.0, 90.0]])
    matched = stitch.GainState().update(means) * means
    assert matched[0] == pytest.approx(matched[1])


def test_older_cameras_store_the_gyro_in_radians():
    t, accel, gyro = T.decode_imu(struct.pack("<q6d", 1500, 0, -1, 0, math.pi, 0, 0), T.Metadata())
    assert t[0] == 1.5 and list(accel[0]) == [0, -1, 0] and gyro[0] == pytest.approx([180.0, 0, 0])


@pytest.mark.parametrize("offset_ms,levelled", [(-10_000.0, True), (0.0, False)])
def test_the_gyro_clock_is_shifted_by_the_offset_in_the_file(offset_ms, levelled):
    samples = b"".join(struct.pack("<q6d", ms, -1, 0, 0, 0, 0, 0) for ms in range(1000))
    trailer = T.Trailer(records={T.REC_IMU: samples}, metadata=T.Metadata(gyro_offset_ms=offset_ms))
    src = layout.Source(layout.LAYOUT_TWO_TRACK, False, ["a"], trailer, "Insta360 ONE R")
    assert video.build_rotations(src, np.array([10.2, 10.6]), True, [])[2] is levelled
