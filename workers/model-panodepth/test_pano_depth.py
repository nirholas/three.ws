"""Split, merge and scale with MoGe's real panorama code, and the files made from
the result. Only the neural network is replaced: each view gets the exact
distances of a 6 x 4 x 3 m room, seen from off its centre, so no GPU, PyTorch or weights are needed."""

import io
import json
import struct
import sys
import types
from contextlib import nullcontext

import numpy as np
import OpenEXR
import pytest
from moge.utils.panorama import get_panorama_cameras, spherical_uv_to_directions
from PIL import Image

import pano_depth
import pipeline

utils3d = pano_depth.utils3d
# The camera is off centre, so a mirrored map is not the same room.
ROOM_LOW, ROOM_HIGH = np.array([-2.5, -2.4, -1.6]), np.array([3.5, 1.6, 1.4])


def room_distance(directions: np.ndarray) -> np.ndarray:
    unit = directions / np.linalg.norm(directions, axis=-1, keepdims=True)
    wall = np.where(unit > 0, ROOM_HIGH, -ROOM_LOW)
    return (wall / np.maximum(np.abs(unit), 1e-9)).min(axis=-1).astype(np.float32)


def room_views(valid: bool = True):
    extrinsics, intrinsics = get_panorama_cameras()
    uv = utils3d.np.uv_map((128, 128))
    views = [room_distance(utils3d.np.unproject_cv(uv, np.ones_like(uv[..., 0]), extrinsics=e, intrinsics=k))
             for e, k in zip(extrinsics, intrinsics)]
    return views, [np.full(v.shape, valid) for v in views]


@pytest.fixture
def room(monkeypatch):
    monkeypatch.setattr(pano_depth, "MERGE_WIDTH", 256)
    monkeypatch.setattr(pano_depth, "SPLIT_WIDTH", 512)
    monkeypatch.setattr(pano_depth, "VIEW_RESOLUTION", 128)
    monkeypatch.setattr(pano_depth, "_infer_views", lambda *a: room_views())


def photo(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(np.random.default_rng(3).integers(0, 255, (height, width, 3), dtype=np.uint8)).save(buf, "PNG")
    return buf.getvalue()


def test_merged_distances_are_in_metres(room):
    result = pano_depth.estimate(None, np.zeros((512, 1024, 3), dtype=np.uint8))
    expected = room_distance(spherical_uv_to_directions(utils3d.np.uv_map(128, 256)))
    error = np.abs(result.distance - expected) / expected
    assert result.valid.all()
    assert len(room_views()[0]) == 12
    assert np.median(error) < 0.02 and np.percentile(error, 99) < 0.05


class FakeTensor:
    """The few torch calls _infer_views makes, on numpy."""

    def __init__(self, data):
        self.data = np.asarray(data)

    def to(self, device):
        return self

    def cpu(self):
        return self

    def float(self):
        return FakeTensor(self.data.astype(np.float32))

    def permute(self, *axes):
        return FakeTensor(self.data.transpose(axes))

    def div_(self, value):
        return FakeTensor(self.data / value)

    def norm(self, dim):
        return FakeTensor(np.linalg.norm(self.data, axis=dim))

    def numpy(self):
        return self.data


def test_model_is_called_with_rgb_views_and_gives_ray_lengths(monkeypatch):
    fake = types.ModuleType("torch")
    fake.from_numpy, fake.inference_mode, fake.float32 = FakeTensor, nullcontext, np.float32
    fake.as_tensor = lambda data, dtype, device: FakeTensor(np.asarray(data, dtype))
    monkeypatch.setitem(sys.modules, "torch", fake)
    calls = []

    class Model:
        device = types.SimpleNamespace(type="cpu")

        def infer(self, image, fov_x, **options):
            """A wall 2 m ahead: z is 2 everywhere, the ray length is not."""
            calls.append((image.data, fov_x.data, options))
            x, y = np.meshgrid(*[(np.arange(8) + 0.5) / 4 - 1] * 2)
            points = 2.0 * np.stack([x, y, np.ones_like(x)], axis=-1)
            return {"points": FakeTensor([points] * len(fov_x.data)),
                    "mask": FakeTensor([x > 0] * len(fov_x.data))}

    views = [np.full((8, 8, 3), (255, i, 0), dtype=np.uint8) for i in range(12)]
    _, intrinsics = get_panorama_cameras()
    monkeypatch.setattr(pano_depth, "BATCH_SIZE", 5)
    seen = []
    distances, masks = pano_depth._infer_views(Model(), views, intrinsics, seen.append)

    images = np.concatenate([c[0] for c in calls])
    assert [len(c[0]) for c in calls] == [5, 5, 2] and seen[-1] == 1.0
    assert np.allclose(images[:, :, 0, 0], [(1.0, i / 255, 0.0) for i in range(12)])
    assert np.allclose(np.concatenate([c[1] for c in calls]), 90.0)
    assert not any(c[2]["apply_mask"] or c[2]["use_fp16"] for c in calls)
    assert len(distances) == len(masks) == 12
    assert np.isclose(distances[0][0, 0], 2.0 * np.sqrt(1 + 2 * 0.875 ** 2))
    assert masks[0].dtype == bool and masks[0][:, 4:].all() and not masks[0][:, :4].any()


def test_pipeline_writes_the_three_files(room, tmp_path):
    seen = []
    stats = pipeline.run(photo(1024, 512), tmp_path, None, max_points=5000, max_faces=20_000,
                         progress=lambda p, stage: seen.append((p, stage)))
    assert stats["license"] == "CC-BY-NC-SA-4.0"
    assert seen == sorted(seen, key=lambda s: s[0]) and seen[-1][1] == "upload"

    depth = OpenEXR.File(str(tmp_path / "depth.exr"), separate_channels=True).channels()["Y"].pixels
    assert depth.dtype == np.float32 and depth.shape == (128, 256)
    assert 1.3 < depth.min() < 1.5 and 3.7 < depth.max() < 4.7

    assert f"element vertex {stats['points']}\n".encode() in (tmp_path / "scene.ply").read_bytes()[:200]
    assert 0 < stats["points"] <= 5000
    glb = (tmp_path / "scene.glb").read_bytes()
    gltf = json.loads(glb[20 : 20 + struct.unpack("<I", glb[12:16])[0]])
    assert gltf["accessors"][0]["count"] == 3 * stats["faces"] > 0
    json.dumps(stats, allow_nan=False)


def test_mesh_can_be_skipped(room, tmp_path):
    stats = pipeline.run(photo(1024, 512), tmp_path, None, mesh=False)
    assert stats["faces"] == 0 and not (tmp_path / "scene.glb").exists()


def test_photo_as_wide_as_the_merge_but_not_quite_2_to_1(room, monkeypatch, tmp_path):
    """The colours must have the shape of the distance map, or the point cloud fails."""
    monkeypatch.setattr(pano_depth, "MERGE_WIDTH", 1024)
    monkeypatch.setattr(pano_depth, "SPLIT_WIDTH", 1024)
    monkeypatch.setattr(pano_depth, "merge_panorama_depth",
                        lambda w, h, *a: (np.full((h, w), 2.0, np.float32), np.ones((h, w), bool)))
    monkeypatch.setattr(pano_depth, "_metric_log_offset", lambda *a: 0.0)
    assert pipeline.run(photo(1024, 505), tmp_path, None, max_faces=20_000)["points"] > 0


def test_no_depth_is_a_clear_error(room, monkeypatch):
    monkeypatch.setattr(pano_depth, "_infer_views", lambda *a: room_views(valid=False))
    with pytest.raises(pano_depth.NoDepthError):
        pano_depth.estimate(None, np.zeros((512, 1024, 3), dtype=np.uint8))


def test_a_mesh_without_faces_is_a_clear_error(room, monkeypatch, tmp_path):
    """A few valid pixels can fall between the points of the mesh grid."""
    valid = np.zeros((128, 256), dtype=bool)
    valid[0, 0] = True
    result = pano_depth.DepthResult(np.full(valid.shape, 2.0, np.float32), valid, np.zeros((*valid.shape, 3), np.uint8),
                                    256, 128, 0.0, {"split_s": 0, "infer_s": 0, "merge_s": 0})
    monkeypatch.setattr(pano_depth, "estimate", lambda *a, **k: result)
    with pytest.raises(pano_depth.NoDepthError):
        pipeline.run(photo(1024, 512), tmp_path, None, max_faces=10_000)
