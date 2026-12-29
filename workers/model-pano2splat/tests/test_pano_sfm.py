"""pano_sfm tests: command line, rig geometry, frame selection on real frames, COLMAP output readability."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

from pano_sfm import frames, geometry, gravity

WORKER = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures" / "pano_sfm"


def run_cli(*args: str) -> subprocess.CompletedProcess:
    env = dict(os.environ, PYTHONPATH=str(WORKER))
    return subprocess.run([sys.executable, "-m", "pano_sfm", *args], capture_output=True, text=True, env=env, cwd=WORKER)


def last_json_line(text: str) -> dict:
    return json.loads(text.strip().splitlines()[-1])


# command line


def test_missing_required_args_exit_2_with_json_on_stderr():
    proc = run_cli()
    assert proc.returncode == 2
    err = last_json_line(proc.stderr)
    assert set(err) == {"error", "message"} and err["error"] == "bad_arguments"


def test_invalid_views_value_exits_2():
    proc = run_cli("--input", "x", "--out", "y", "--views", "9")
    assert proc.returncode == 2
    assert last_json_line(proc.stderr)["error"] == "bad_arguments"


def test_missing_input_exits_3(tmp_path):
    proc = run_cli("--input", str(tmp_path / "nope.mp4"), "--out", str(tmp_path / "o"))
    assert proc.returncode == 3
    err = last_json_line(proc.stderr)
    assert err["error"] == "input_missing" and err["message"].endswith(".")


def test_corrupt_video_exits_3(tmp_path):
    bad = tmp_path / "bad.mp4"
    bad.write_bytes(b"not a video at all")
    proc = run_cli("--input", str(bad), "--out", str(tmp_path / "o"))
    assert proc.returncode == 3
    assert last_json_line(proc.stderr)["error"] == "unreadable_video"


def test_non_equirect_video_exits_2(tmp_path):
    clip = tmp_path / "wide.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x480:rate=5:duration=2", "-pix_fmt", "yuv420p", str(clip)],
        check=True,
    )
    proc = run_cli("--input", str(clip), "--out", str(tmp_path / "o"))
    assert proc.returncode == 2
    assert last_json_line(proc.stderr)["error"] == "not_equirectangular"


def test_empty_photo_folder_exits_3(tmp_path):
    (tmp_path / "photos").mkdir()
    proc = run_cli("--input", str(tmp_path / "photos"), "--out", str(tmp_path / "o"))
    assert proc.returncode == 3
    assert last_json_line(proc.stderr)["error"] == "no_images"


def test_single_photo_exits_2(tmp_path):
    img = tmp_path / "a.jpg"
    cv2.imwrite(str(img), np.zeros((200, 400, 3), np.uint8))
    proc = run_cli("--input", str(img), "--out", str(tmp_path / "o"))
    assert proc.returncode == 2
    assert last_json_line(proc.stderr)["error"] == "single_image"


def test_progress_lines_have_a_stage_and_a_fraction():
    from pano_sfm import progress

    import io, contextlib

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        progress.emit("frames", 0.25)
    assert json.loads(buf.getvalue()) == {"stage": "frames", "progress": 0.25}


# Rig geometry


@pytest.mark.parametrize("views,expected", [(8, 8), (12, 12), (14, 14)])
def test_layout_counts(views, expected):
    assert len(geometry.view_layout(views)) == expected


def test_view_yaw_grows_to_the_right_and_pitch_up():
    right = geometry.cam_from_pano_rotation(90.0, 0.0)
    forward_in_pano = right.T @ np.array([0.0, 0.0, 1.0])
    u, v = geometry.spherical_uv(forward_in_pano)
    assert abs(u - 0.75) < 1e-9 and abs(v - 0.5) < 1e-9
    up = geometry.cam_from_pano_rotation(0.0, 45.0)
    u, v = geometry.spherical_uv(up.T @ np.array([0.0, 0.0, 1.0]))
    assert abs(u - 0.5) < 1e-9 and abs(v - 0.25) < 1e-9


def test_uv_roundtrip():
    rng = np.random.default_rng(1)
    uv = rng.uniform(0.02, 0.98, size=(500, 2))
    back = geometry.spherical_uv(geometry.pano_ray(uv[:, 0], uv[:, 1]))
    assert np.allclose(uv, back, atol=1e-9)


def test_known_3d_point_projects_consistently_into_overlapping_views():
    rig = geometry.build_rig(12, 800)
    direction = geometry.pano_ray(np.array(0.62), np.array(0.41))
    seen = 0
    for cam in rig:
        xy, inside = cam.project_pano_rays(direction)
        if not inside:
            continue
        seen += 1
        ray_cam = np.array([(xy[0] - cam.principal) / cam.focal, (xy[1] - cam.principal) / cam.focal, 1.0])
        ray_pano = cam.cam_from_pano.T @ (ray_cam / np.linalg.norm(ray_cam))
        assert np.allclose(ray_pano, direction, atol=1e-9)
    assert seen >= 2


def test_rig_relative_rotations_compose_back_to_the_view_rotations():
    from pano_sfm import solve

    rig = geometry.build_rig(8, 640)
    config = solve.make_rig_config(rig)
    ref = rig[0].cam_from_pano
    for cam, cfg in zip(rig, config.cameras):
        if cfg.cam_from_rig is None:
            assert cam.index == 0
            continue
        rel = cfg.cam_from_rig.rotation.matrix()
        assert np.allclose(rel @ ref, cam.cam_from_pano, atol=1e-9)
        assert np.allclose(cfg.cam_from_rig.translation, 0.0)
        assert cfg.camera.focal_length == pytest.approx(cam.focal)


def test_voronoi_ownership_partitions_the_sphere():
    rig = geometry.build_rig(8, 128)
    owners = geometry.voronoi_owner(rig)
    assert owners.shape == (8, 128, 128)
    assert owners.any(axis=(1, 2)).all()


def test_view_names_carry_frame_and_view():
    assert geometry.view_name(7, 3) == "00007_03.jpg"


# Frame selection on real frames (CC0 footage by Svetlov Artem, see fixtures/pano_sfm/README.md)


def real_frames() -> list[np.ndarray]:
    paths = sorted(FIXTURES.glob("real_*.jpg"))
    if not paths:
        pytest.fail("committed real fixture frames are missing")
    return [cv2.cvtColor(cv2.imread(str(p)), cv2.COLOR_BGR2GRAY) for p in paths]


def test_blur_is_rejected_relative_to_the_clips_own_distribution():
    sharp = real_frames()
    blurred = [cv2.GaussianBlur(f, (0, 0), 6) for f in sharp[:2]]
    scores = np.array([frames.laplacian_sharpness(f) for f in sharp + blurred])
    keep = frames.reject_blurry(scores)
    assert keep[: len(sharp)].all()
    assert not keep[len(sharp) :].any()


def test_stationary_duplicates_are_dropped_and_motion_is_kept():
    sharp = real_frames()
    small = [cv2.resize(f, (frames.FLOW_W, frames.FLOW_H), interpolation=cv2.INTER_AREA) for f in sharp]
    still = [small[0], small[0].copy(), small[0].copy()]
    assert frames.drop_duplicates(still, [0, 1, 2]) == [0]
    shifted = np.roll(small[0], 12, axis=1)
    assert frames.drop_duplicates([small[0], shifted], [0, 1]) == [0, 1]


def test_cap_spreads_frames_evenly_over_time():
    times = np.arange(100) * 0.5
    picked = frames.spread_evenly(times, list(range(100)), 10)
    assert len(picked) == 10 and picked[0] == 0 and picked[-1] == 99
    gaps = np.diff(picked)
    assert gaps.max() - gaps.min() <= 2


def test_photo_folder_sorted_by_exif_then_name(tmp_path):
    from PIL import Image

    folder = tmp_path / "p"
    folder.mkdir()
    for name, stamp in [("b.jpg", "2024:01:01 10:00:00"), ("a.jpg", "2024:01:01 11:00:00"), ("c.jpg", None)]:
        im = Image.new("RGB", (800, 400), (50, 90, 130))
        exif = Image.Exif()
        if stamp:
            exif.get_ifd(0x8769)[0x9003] = stamp
        im.save(folder / name, exif=exif)
    files = sorted(folder.iterdir(), key=lambda p: (frames._exif_time(p) or "~", frames._natural_key(p)))
    assert [p.name for p in files] == ["b.jpg", "a.jpg", "c.jpg"]


# Gravity


def test_rotation_between_maps_up_onto_plus_y():
    rng = np.random.default_rng(3)
    for _ in range(20):
        a = rng.normal(size=3)
        a /= np.linalg.norm(a)
        rot = gravity.rotation_between(a, np.array([0.0, 1.0, 0.0]))
        assert np.allclose(rot @ a, [0.0, 1.0, 0.0], atol=1e-9)
        assert np.allclose(rot @ rot.T, np.eye(3), atol=1e-9)


def test_vertical_direction_ransac_recovers_a_tilted_up_axis():
    rng = np.random.default_rng(5)
    up = np.array([0.1, 1.0, 0.05])
    up /= np.linalg.norm(up)
    basis = np.linalg.svd(up.reshape(1, 3))[2][1:]
    angles = rng.uniform(0, 2 * np.pi, 400)
    normals = np.cos(angles)[:, None] * basis[0] + np.sin(angles)[:, None] * basis[1]
    noise = rng.normal(scale=0.002, size=normals.shape)
    normals = (normals + noise) / np.linalg.norm(normals + noise, axis=1, keepdims=True)
    outliers = rng.normal(size=(120, 3))
    outliers /= np.linalg.norm(outliers, axis=1, keepdims=True)
    est, inliers = gravity.vertical_direction_from_normals(np.vstack([normals, outliers]), np.array([0.0, 1.0, 0.0]), np.random.default_rng(0))
    assert est is not None and inliers >= 350
    assert np.degrees(np.arccos(np.clip(est @ up, -1, 1))) < 0.5


# A full solve on the made-up room of sample_video.py


@pytest.fixture(scope="module")
def solved_dataset(tmp_path_factory) -> Path:
    import sample_video

    root = tmp_path_factory.mktemp("solve")
    sample_video.write(root / "room.mp4", width=1024, seconds=6)
    # An empty path skips the vocabulary tree, so the test needs no network.
    env = dict(os.environ, PYTHONPATH=str(WORKER), PANO_SFM_VOCAB_TREE=str(root / "none.bin"))
    done = subprocess.run([sys.executable, "-m", "pano_sfm", "--input", str(root / "room.mp4"), "--out", str(root / "out"), "--cpu"],
                          capture_output=True, text=True, env=env, cwd=WORKER)
    assert done.returncode == 0, done.stderr[-2000:]
    return root / "out"


def test_the_solved_path_matches_the_camera_path_that_was_rendered(solved_dataset):
    import pycolmap
    import sample_video

    rec = pycolmap.Reconstruction(solved_dataset / "sparse" / "0")
    solved = {int(i.name[:5]): i.projection_center() for i in rec.images.values() if i.name.endswith("_00.jpg")}
    stats = json.loads((solved_dataset / "sfm.json").read_text())
    assert stats["frame_selection"]["dropped_duplicate"] == 0 and stats["frame_selection"]["rejected_blurry"] == 0
    times = np.array(sorted(solved)) / 2.0  # two frames a second, none dropped
    truth = np.array([sample_video.camera_position(t / 6) for t in times])
    got = np.array([solved[k] for k in sorted(solved)])
    # Compare after the best similarity transform, since a solve has no scale of its own.
    a, b = truth - truth.mean(0), got - got.mean(0)
    u, s, vt = np.linalg.svd(b.T @ a)
    d = np.diag([1, 1, np.sign(np.linalg.det(u @ vt))])
    fitted = b @ (u @ d @ vt) * (s * np.diag(d)).sum() / (b ** 2).sum()
    assert np.linalg.norm(fitted - a, axis=1).max() < 0.05  # metres, on a path of about 2.5 m
    # The fit above accepts any rotation. The solved scene has +Y up, the rendered one has y down.
    assert np.corrcoef(got[:, 1], -truth[:, 1])[0, 1] > 0.9


def test_the_work_folder_is_removed(solved_dataset, tmp_path):
    assert not list(solved_dataset.glob("work*"))
    clip = tmp_path / "bad.mp4"
    clip.write_bytes(b"no video")
    assert run_cli("--input", str(clip), "--out", str(tmp_path / "o")).returncode == 3
    assert not list((tmp_path / "o").glob("work*"))


def test_output_dataset_reads_in_pycolmap_and_matches_sfm_json(solved_dataset):
    import pycolmap

    out = solved_dataset
    rec = pycolmap.Reconstruction(out / "sparse" / "0")
    stats = json.loads((out / "sfm.json").read_text())
    assert rec.num_reg_images() == stats["registered_images"]
    assert rec.num_points3D() == stats["points3d"]
    for image in rec.images.values():
        assert (out / "images" / image.name).is_file()
        assert image.name.count("_") == 1 and image.name.endswith(".jpg")
    assert stats["registration_ratio"] >= 0.6


def test_vocab_tree_resolves_to_none_when_the_download_cannot_happen(tmp_path, monkeypatch):
    """COLMAP aborts the process when its own vocab tree download fails, so we resolve it first."""
    from pano_sfm import solve

    monkeypatch.delenv("PANO_SFM_VOCAB_TREE", raising=False)
    assert solve.resolve_vocab_tree(tmp_path, url="http://127.0.0.1:9/none.bin") is None


def test_vocab_tree_env_path_wins_and_must_exist(tmp_path, monkeypatch):
    from pano_sfm import solve

    tree = tmp_path / "tree.bin"
    tree.write_bytes(b"x")
    monkeypatch.setenv("PANO_SFM_VOCAB_TREE", str(tree))
    assert solve.resolve_vocab_tree(tmp_path) == tree
    monkeypatch.setenv("PANO_SFM_VOCAB_TREE", str(tmp_path / "missing.bin"))
    assert solve.resolve_vocab_tree(tmp_path) is None


def test_vocab_tree_cached_copy_is_checksum_verified(tmp_path, monkeypatch):
    from pano_sfm import solve

    monkeypatch.delenv("PANO_SFM_VOCAB_TREE", raising=False)
    (tmp_path / solve.VOCAB_TREE_NAME).write_bytes(b"corrupt")
    assert solve.resolve_vocab_tree(tmp_path, url="http://127.0.0.1:9/none.bin") is None


def test_large_photo_sets_never_let_colmap_download_the_tree(tmp_path, monkeypatch):
    from pano_sfm import solve

    calls = []
    monkeypatch.setattr(solve.pycolmap, "match_vocabtree", lambda *a, **k: calls.append(("vocabtree", k["pairing_options"].vocab_tree_path)))
    monkeypatch.setattr(solve.pycolmap, "match_exhaustive", lambda *a, **k: calls.append(("exhaustive", None)))
    tree = tmp_path / "tree.bin"
    tree.write_bytes(b"x")
    monkeypatch.setattr(solve, "resolve_vocab_tree", lambda: tree)
    assert solve.match(tmp_path / "db", "exhaustive", 701, 1, False) == ("vocabtree", [])
    monkeypatch.setattr(solve, "resolve_vocab_tree", lambda: None)
    used, warnings = solve.match(tmp_path / "db", "exhaustive", 701, 1, False)
    assert used == "exhaustive" and len(warnings) == 1
    assert [c[0] for c in calls] == ["vocabtree", "exhaustive"] and Path(calls[0][1]) == tree


def test_a_cuda_build_without_a_gpu_uses_the_cpu(monkeypatch):
    from pano_sfm import solve

    monkeypatch.setattr(solve.pycolmap, "has_cuda", True, raising=False)
    monkeypatch.setattr(solve.shutil, "which", lambda name: None)
    assert solve.gpu_available() is False


def test_a_video_that_prints_many_errors_does_not_hang(tmp_path):
    clip = tmp_path / "pano.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=512x256:rate=5:duration=2", "-pix_fmt", "yuv420p", str(clip)], check=True)
    shim = tmp_path / "bin" / "ffmpeg"
    shim.parent.mkdir()
    # More than the 64 KB a pipe holds, before the first frame.
    shim.write_text(f"#!/bin/sh\nhead -c 300000 /dev/zero | tr '\\0' x >&2\nexec {shutil.which('ffmpeg')} \"$@\"\n")
    shim.chmod(0o755)
    code = f"from pathlib import Path; from pano_sfm import frames; print(len(frames._analysis_pass(Path({str(clip)!r}), 2.0, 0.0, None)[0]))"
    done = subprocess.run([sys.executable, "-c", code], cwd=WORKER, capture_output=True, text=True, timeout=60,
                          env=dict(os.environ, PATH=f"{shim.parent}:{os.environ['PATH']}"))
    assert done.returncode == 0 and int(done.stdout) >= 4


def test_a_very_long_video_is_refused(tmp_path, monkeypatch):
    clip = tmp_path / "pano.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=512x256:rate=5:duration=4", "-pix_fmt", "yuv420p", str(clip)], check=True)
    monkeypatch.setattr(frames, "MAX_SAMPLED_FRAMES", 3)
    with pytest.raises(frames.PanoSfmError) as exc:
        frames._analysis_pass(clip, 5.0, 0.0, None)
    assert exc.value.code == "video_too_long"


def test_an_oversized_photo_is_refused_from_its_header(tmp_path, monkeypatch):
    p = tmp_path / "a.jpg"
    cv2.imwrite(str(p), np.zeros((200, 400, 3), np.uint8))
    assert frames._photo_size(p) == (400, 200)
    monkeypatch.setattr(frames, "MAX_PHOTO_PIXELS", 1000)
    with pytest.raises(frames.PanoSfmError) as exc:
        frames._photo_size(p)
    assert exc.value.code == "photo_too_large"


def test_a_playlist_that_names_other_files_is_refused(tmp_path):
    clip = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=512x256:rate=5:duration=1", str(clip)], check=True)
    playlist = tmp_path / "list.mp4"
    playlist.write_text(f"ffconcat version 1.0\nfile {clip.name}\nduration 1\n")
    with pytest.raises(frames.PanoSfmError):
        frames.probe_video(playlist)


# The output folder and the masks


def test_files_that_no_solve_made_are_kept(tmp_path):
    clip = tmp_path / "bad.mp4"
    clip.write_bytes(b"no video")
    out = tmp_path / "project"
    (out / "work").mkdir(parents=True)
    (out / "work" / "thesis.txt").write_text("mine")
    assert run_cli("--input", str(clip), "--out", str(out)).returncode == 3
    assert (out / "work" / "thesis.txt").read_text() == "mine"


@pytest.mark.parametrize("folder", ["images", "masks", "sparse"])
def test_an_output_folder_with_other_content_is_refused(tmp_path, folder):
    # images/ next to the output is the usual COLMAP layout, and the solve would replace the photos.
    photos = tmp_path / folder
    photos.mkdir()
    cv2.imwrite(str(photos / "a.jpg"), np.zeros((200, 400, 3), np.uint8))
    proc = run_cli("--input", str(photos), "--out", str(tmp_path))
    assert proc.returncode == 2 and last_json_line(proc.stderr)["error"] == "bad_arguments"
    assert [p.name for p in photos.iterdir()] == ["a.jpg"]


def test_the_result_of_an_earlier_solve_is_replaced_but_is_not_an_input(tmp_path):
    from pano_sfm import pipeline

    (tmp_path / "images").mkdir()
    (tmp_path / "sfm.json").write_text("{}")
    pipeline._check_out(tmp_path / "room.mp4", tmp_path)
    with pytest.raises(frames.PanoSfmError) as exc:
        pipeline._check_out(tmp_path / "images", tmp_path)
    assert exc.value.code == "bad_arguments"


def test_a_second_solve_drops_the_masks_of_the_first(solved_dataset, tmp_path):
    import pycolmap
    from pano_sfm import pipeline

    def finalize():
        rec = pycolmap.Reconstruction(solved_dataset / "sparse" / "0")
        for image in rec.images.values():  # back to the names used while solving
            image.name = f"v{image.name[6:8]}/{image.name[:5]}.jpg"
        work = tmp_path / "work"
        pipeline._finalize(rec, geometry.build_rig(8, 256), work, tmp_path / "out", pipeline.Options(tmp_path, tmp_path), True, [])

    keep = tmp_path / "work" / "keep"
    keep.mkdir(parents=True)
    for name in ("00000_00.jpg.png", "99999_00.jpg.png"):  # the second belongs to no solved image
        (keep / name).write_bytes(b"x")
    finalize()
    assert [p.name for p in (tmp_path / "out" / "masks").iterdir()] == ["00000_00.jpg.png"]
    shutil.rmtree(keep)
    finalize()
    assert not (tmp_path / "out" / "masks").exists()


def test_photos_that_are_not_exactly_two_to_one_are_resized(tmp_path):
    folder = tmp_path / "photos"
    folder.mkdir()
    cv2.imwrite(str(folder / "a.jpg"), np.zeros((396, 800, 3), np.uint8))
    got = frames.select_photo_frames(folder, tmp_path / "work", 10, None)
    assert cv2.imread(str(got.paths[0])).shape[:2] == (got.pano_height, got.pano_width) == (400, 800)


def test_the_stick_below_the_camera_is_masked_and_the_rest_is_kept():
    from pano_sfm import masks

    class Nobody:
        def person_masks(self, images):
            return [np.zeros(i.shape[:2], bool) for i in images]

    exclude = masks.OperatorMasker(Nobody()).operator_mask(np.zeros((masks.LOW_H, masks.LOW_W, 3), np.uint8))
    assert exclude[-1].all() and not exclude[: masks.LOW_H // 2].any()
    rig = geometry.build_rig(14, 64)
    centre = {cam.pitch_deg: masks.view_keep_mask(exclude, cam.pano_uv_map(), 64)[32, 32] for cam in rig}
    assert centre == {0.0: 255, 45.0: 255, 90.0: 255, -90.0: 0}  # 255 is kept
