"""BlazePose GHUM 3D run directly on the LiteRT interpreter.

Google publishes the BlazePose detector and landmark models under Apache-2.0
inside the MediaPipe ``pose_landmarker_*.task`` bundles (a zip of two
``.tflite`` files). The MediaPipe Tasks runtime that normally drives them
reports usage statistics to Google (we observed HTTPS connections to
``play.googleapis.com`` from mediapipe 1.3.0 during plain pose inference, see
docs/BUILD-NOTES.md, D2). This module re-implements the small amount of glue the runtime
provides — SSD anchor decoding, weighted NMS, the rotated region-of-interest
crop, landmark projection, heatmap refinement and ROI tracking — so the service
runs the same models with no telemetry code loaded at all.

Coordinates: image landmarks are returned in pixels of the frame that was
passed in; world landmarks are metres, origin at the hip centre, axes aligned
with the camera (x right, y down, z away from the camera), exactly as
MediaPipe's ``pose_world_landmarks``.
"""

from __future__ import annotations

import math
import os
import zipfile
from dataclasses import dataclass

import numpy as np

NUM_LANDMARKS = 33
_NUM_ALL = 39  # 33 body landmarks + 6 auxiliary (ROI) landmarks

# Detector (pose_detection.tflite) configuration, as in MediaPipe's
# pose_detection_cpu graph.
_DET_SIZE = 224
_DET_STRIDES = (8, 16, 32, 32, 32)
_DET_MIN_SCALE = 0.1484375
_DET_MAX_SCALE = 0.75
_DET_SCORE_CLIP = 100.0
_NMS_IOU = 0.3
_LM_SIZE = 256
_ROI_SCALE = 1.25
_HEATMAP_KERNEL = 7
_HEATMAP_MIN_CONF = 0.5


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -80.0, 80.0)))


def ssd_anchors() -> np.ndarray:
    """Anchor centres ``(N, 2)`` for the 224x224 pose detector (N = 2254)."""
    num_layers = len(_DET_STRIDES)

    def scale(i: int) -> float:
        return _DET_MIN_SCALE + (_DET_MAX_SCALE - _DET_MIN_SCALE) * i / (num_layers - 1)

    centres = []
    layer = 0
    while layer < num_layers:
        last = layer
        per_cell = 0
        while last < num_layers and _DET_STRIDES[last] == _DET_STRIDES[layer]:
            # one anchor for aspect ratio 1.0 plus one interpolated-scale anchor
            per_cell += 2
            _ = scale(last)
            last += 1
        stride = _DET_STRIDES[layer]
        fm = math.ceil(_DET_SIZE / stride)
        for y in range(fm):
            for x in range(fm):
                for _ in range(per_cell):
                    centres.append(((x + 0.5) / fm, (y + 0.5) / fm))
        layer = last
    return np.asarray(centres, dtype=np.float64)


_ANCHORS = ssd_anchors()


@dataclass
class Roi:
    """Rotated square region of interest, in pixels."""

    cx: float
    cy: float
    size: float
    rotation: float  # radians

    def affine(self, out: int) -> np.ndarray:
        """2x3 matrix mapping output-pixel centres to source pixel coordinates."""
        c, s = math.cos(self.rotation), math.sin(self.rotation)
        k = self.size / out
        # output pixel (u, v) -> local (lx, ly) = ((u+0.5)/out - 0.5) * size
        return np.array(
            [
                [c * k, -s * k, self.cx - (c - s) * self.size * 0.5 + (c - s) * k * 0.5],
                [s * k, c * k, self.cy - (s + c) * self.size * 0.5 + (s + c) * k * 0.5],
            ]
        )

    def to_image(self, pts: np.ndarray) -> np.ndarray:
        """Normalized crop coordinates ``[..., 2]`` in 0..1 to image pixels."""
        lx = (pts[..., 0] - 0.5) * self.size
        ly = (pts[..., 1] - 0.5) * self.size
        c, s = math.cos(self.rotation), math.sin(self.rotation)
        return np.stack([self.cx + lx * c - ly * s, self.cy + lx * s + ly * c], axis=-1)


def warp(img: np.ndarray, m: np.ndarray, out: int) -> np.ndarray:
    """Bilinear sample ``img`` (H, W, 3 uint8) through affine ``m`` into (out, out, 3) float32 0..1.

    Pixels that fall outside the source are black.
    """
    h, w = img.shape[:2]
    grid = _GRIDS.get(out)
    if grid is None:
        grid = _GRIDS[out] = np.meshgrid(np.arange(out, dtype=np.float32), np.arange(out, dtype=np.float32))
    u, v = grid
    mm = m.astype(np.float32)
    x = mm[0, 0] * u + mm[0, 1] * v + (mm[0, 2] - 0.5)
    y = mm[1, 0] * u + mm[1, 1] * v + (mm[1, 2] - 0.5)
    x0f = np.floor(x)
    y0f = np.floor(y)
    fx = (x - x0f)[..., None]
    fy = (y - y0f)[..., None]
    x0 = x0f.astype(np.int32)
    y0 = y0f.astype(np.int32)
    flat = img.reshape(-1, 3)
    acc = np.zeros((out, out, 3), dtype=np.float32)
    for dy, wy in ((0, 1.0 - fy), (1, fy)):
        yi = y0 + dy
        vy = (yi >= 0) & (yi < h)
        for dx, wx in ((0, 1.0 - fx), (1, fx)):
            xi = x0 + dx
            ok = vy & (xi >= 0) & (xi < w)
            idx = np.where(ok, np.clip(yi, 0, h - 1) * w + np.clip(xi, 0, w - 1), 0)
            px = flat[idx].astype(np.float32)
            acc += px * (wx * wy * ok[..., None])
    return acc * np.float32(1.0 / 255.0)


_GRIDS: dict[int, tuple[np.ndarray, np.ndarray]] = {}


def _roi_from_points(p0: np.ndarray, p1: np.ndarray) -> Roi:
    """MediaPipe AlignmentPointsRects (target 90 deg) + RectTransformation (x1.25, square-long)."""
    dx, dy = float(p1[0] - p0[0]), float(p1[1] - p0[1])
    size = 2.0 * math.hypot(dx, dy) * _ROI_SCALE
    rot = math.pi / 2 - math.atan2(-dy, dx)
    rot = rot - 2 * math.pi * math.floor((rot + math.pi) / (2 * math.pi))
    return Roi(float(p0[0]), float(p0[1]), max(size, 1.0), rot)


@dataclass
class Detection:
    """One detector hit. The detector's box is the FACE; the body comes from its keypoints:
    keypoint 0 is the hip centre and keypoint 1 sits above the head, so twice their
    distance spans the whole body."""

    score: float
    box: np.ndarray  # face box (xmin, ymin, xmax, ymax) pixels
    keypoints: np.ndarray  # (4, 2) pixels

    def roi(self) -> Roi:
        return _roi_from_points(self.keypoints[0], self.keypoints[1])

    @property
    def center(self) -> np.ndarray:
        """Hip centre in pixels."""
        return np.asarray(self.keypoints[0], dtype=np.float64)

    @property
    def height(self) -> float:
        """Approximate full body extent in pixels."""
        return 2.0 * float(np.linalg.norm(self.keypoints[1] - self.keypoints[0]))


@dataclass
class PoseResult:
    image: np.ndarray  # (33, 3) x, y pixels and z (pixels, relative depth)
    world: np.ndarray  # (33, 3) metres
    visibility: np.ndarray  # (33,)
    presence: np.ndarray  # (33,)
    score: float
    roi: Roi
    next_roi: Roi


def _iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ix0 = np.maximum(a[0], b[:, 0])
    iy0 = np.maximum(a[1], b[:, 1])
    ix1 = np.minimum(a[2], b[:, 2])
    iy1 = np.minimum(a[3], b[:, 3])
    inter = np.clip(ix1 - ix0, 0, None) * np.clip(iy1 - iy0, 0, None)
    area_a = (a[2] - a[0]) * (a[3] - a[1])
    area_b = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return inter / np.maximum(area_a + area_b - inter, 1e-9)


def _interpreter(model: bytes, threads: int):
    from ai_edge_litert.interpreter import Interpreter

    it = Interpreter(model_content=model, num_threads=threads)
    it.allocate_tensors()
    return it


class BlazePose:
    """Detector + landmark model pair from one ``pose_landmarker_*.task`` bundle."""

    def __init__(self, task_path: str, threads: int | None = None, min_detection: float = 0.5,
                 min_presence: float = 0.5):
        threads = threads or max(1, min(4, len(os.sched_getaffinity(0))))
        with zipfile.ZipFile(task_path) as z:
            det = z.read("pose_detector.tflite")
            lm = z.read("pose_landmarks_detector.tflite")
        self.detector = _interpreter(det, threads)
        self.landmarker = _interpreter(lm, threads)
        self.min_detection = min_detection
        self.min_presence = min_presence
        self._det_in = self.detector.get_input_details()[0]["index"]
        outs = {d["name"]: d["index"] for d in self.detector.get_output_details()}
        self._det_boxes, self._det_scores = outs["Identity"], outs["Identity_1"]
        self._lm_in = self.landmarker.get_input_details()[0]["index"]
        louts = {d["name"]: d["index"] for d in self.landmarker.get_output_details()}
        self._lm_out = louts["Identity"]
        self._lm_flag = louts["Identity_1"]
        self._lm_heat = louts["Identity_3"]
        self._lm_world = louts["Identity_4"]

    # -- detection --------------------------------------------------------
    def detect(self, img: np.ndarray) -> list[Detection]:
        h, w = img.shape[:2]
        side = float(max(h, w))
        roi = Roi(w / 2.0, h / 2.0, side, 0.0)
        tensor = warp(img, roi.affine(_DET_SIZE), _DET_SIZE) * 2.0 - 1.0
        self.detector.set_tensor(self._det_in, tensor[None])
        self.detector.invoke()
        raw = self.detector.get_tensor(self._det_boxes)[0].astype(np.float64)
        scores = _sigmoid(np.clip(self.detector.get_tensor(self._det_scores)[0, :, 0], -_DET_SCORE_CLIP, _DET_SCORE_CLIP))
        keep = scores >= self.min_detection
        if not keep.any():
            return []
        raw, scores, anchors = raw[keep], scores[keep], _ANCHORS[keep]
        cx = raw[:, 0] / _DET_SIZE + anchors[:, 0]
        cy = raw[:, 1] / _DET_SIZE + anchors[:, 1]
        bw = raw[:, 2] / _DET_SIZE
        bh = raw[:, 3] / _DET_SIZE
        boxes = np.stack([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], axis=-1)
        kps = np.stack(
            [raw[:, 4 + 2 * k] / _DET_SIZE + anchors[:, 0] for k in range(4)]
            + [raw[:, 5 + 2 * k] / _DET_SIZE + anchors[:, 1] for k in range(4)],
            axis=-1,
        ).reshape(-1, 2, 4).transpose(0, 2, 1)
        # weighted non-maximum suppression
        order = np.argsort(-scores)
        dets: list[Detection] = []
        remaining = order
        while remaining.size:
            top = remaining[0]
            ious = _iou(boxes[top], boxes[remaining])
            group = remaining[ious > _NMS_IOU]
            wts = scores[group][:, None]
            box = (boxes[group] * wts).sum(0) / wts.sum()
            kp = (kps[group] * wts[:, :, None]).sum(0) / wts.sum()
            remaining = remaining[ious <= _NMS_IOU]
            # normalized letterbox coords -> source pixels
            to_px = lambda p: (p - 0.5) * side + np.array([w / 2.0, h / 2.0])  # noqa: E731
            box_px = np.concatenate([to_px(box[:2]), to_px(box[2:])])
            dets.append(Detection(float(scores[top]), box_px, to_px(kp)))
        return dets

    # -- landmarks --------------------------------------------------------
    def landmarks(self, img: np.ndarray, roi: Roi) -> PoseResult | None:
        crop = warp(img, roi.affine(_LM_SIZE), _LM_SIZE)
        self.landmarker.set_tensor(self._lm_in, crop[None])
        self.landmarker.invoke()
        flag = float(self.landmarker.get_tensor(self._lm_flag)[0, 0])
        score = flag if 0.0 <= flag <= 1.0 else float(_sigmoid(np.array(flag)))
        if score < self.min_presence:
            return None
        raw = self.landmarker.get_tensor(self._lm_out)[0].reshape(_NUM_ALL, 5).astype(np.float64)
        heat = self.landmarker.get_tensor(self._lm_heat)[0]
        world = self.landmarker.get_tensor(self._lm_world)[0].reshape(_NUM_ALL, 3).astype(np.float64)
        norm = raw[:, :2] / _LM_SIZE
        norm = _refine_with_heatmap(norm, heat)
        img_xy = roi.to_image(norm)
        z = raw[:, 2] / _LM_SIZE * roi.size
        c, s = math.cos(roi.rotation), math.sin(roi.rotation)
        wx = world[:, 0] * c - world[:, 1] * s
        wy = world[:, 0] * s + world[:, 1] * c
        world = np.stack([wx, wy, world[:, 2]], axis=-1)
        next_roi = _roi_from_points(img_xy[33], img_xy[34])
        return PoseResult(
            image=np.concatenate([img_xy[:NUM_LANDMARKS], z[:NUM_LANDMARKS, None]], axis=-1),
            world=world[:NUM_LANDMARKS],
            visibility=_sigmoid(raw[:NUM_LANDMARKS, 3]),
            presence=_sigmoid(raw[:NUM_LANDMARKS, 4]),
            score=score,
            roi=roi,
            next_roi=next_roi,
        )


def _refine_with_heatmap(norm: np.ndarray, heat: np.ndarray) -> np.ndarray:
    """MediaPipe RefineLandmarksFromHeatmap: confidence-weighted centroid in a 7x7 window."""
    hh, hw, k = heat.shape
    out = norm.copy()
    off = (_HEATMAP_KERNEL - 1) // 2
    for i in range(min(k, norm.shape[0])):
        col = int(norm[i, 0] * hw)
        row = int(norm[i, 1] * hh)
        if not (0 <= col < hw and 0 <= row < hh):
            continue
        r0, r1 = max(0, row - off), min(hh, row + off + 1)
        c0, c1 = max(0, col - off), min(hw, col + off + 1)
        conf = _sigmoid(heat[r0:r1, c0:c1, i].astype(np.float64))
        total = conf.sum()
        if conf.max() >= _HEATMAP_MIN_CONF and total > 0:
            rows, cols = np.mgrid[r0:r1, c0:c1]
            out[i, 0] = (cols * conf).sum() / hw / total
            out[i, 1] = (rows * conf).sum() / hh / total
    return out
