"""SAM 3D Body model access: one interface, two honest implementations.

``BodyModel`` is what the service talks to.

  * ``NoWeightsModel`` is what runs when the staged checkpoints or a CUDA GPU
    are not there. It is not ready, ``readyz`` says why, and ``/v1/body``
    answers 503 ``model_unavailable``. It never returns parameters.
  * ``Sam3DBodyModel`` is the real pipeline (facebookresearch/sam-3d-body at the
    commit pinned in the Dockerfile): a ViTDet-H person detector, MoGe-2 for the
    camera field of view, then the SAM 3D Body network, one person at a time
    (batch size 1). The released network is half precision as its own
    model_config.yaml says (TRAIN.USE_FP16); this module does not override it.

Staged layout (``entrypoint.sh`` copies it from gs://three-ws-model-weights/sam3d-body):

    <root>/<variant>/model.ckpt                    SAM License
    <root>/<variant>/model_config.yaml             SAM License
    <root>/<variant>/assets/mhr_model.pt           MHR, Apache-2.0 (shipped in the SAM repo)
    <root>/vitdet/model_final_f05665.pkl           ViTDet-H cascade Mask R-CNN, Apache-2.0
    <root>/moge2/model.pt                          MoGe-2 ViT-L, MIT

The container never reaches Hugging Face or the open internet for weights. The
DINOv3 network code that upstream fetches with torch.hub is baked into the image
(see the Dockerfile).
"""

from __future__ import annotations

import logging
import os
import sys
import time
from pathlib import Path
from typing import NamedTuple, Optional, Protocol

import numpy as np

from mhr_output import PersonResult

log = logging.getLogger("model-sam3d-body")

VARIANTS = ("dinov3", "vith")
VITDET_FILE = "model_final_f05665.pkl"
MOGE_FILE = "model.pt"
DETECTION_THRESHOLD = float(os.environ.get("DETECTION_THRESHOLD", "0.8"))
PERSON_CLASS_ID = 0
DETECTOR_SHORT_EDGE = 1024


class BodyModelUnavailable(RuntimeError):
    """No usable model is loaded; the message says exactly what is missing."""


class Detection(NamedTuple):
    box: tuple[float, float, float, float]
    score: float


class BodyModel(Protocol):
    name: str
    ready: bool
    reason: Optional[str]

    def load(self) -> None: ...

    def detect(self, rgb: np.ndarray) -> list[Detection]: ...

    def infer(self, rgb: np.ndarray, boxes: list[tuple[float, float, float, float]]) -> list[PersonResult]: ...

    def peak_memory_mb(self) -> Optional[float]: ...


def asset_paths(root: str | os.PathLike[str], variant: str) -> dict[str, Path]:
    base = Path(root)
    return {
        "checkpoint": base / variant / "model.ckpt",
        "config": base / variant / "model_config.yaml",
        "mhr": base / variant / "assets" / "mhr_model.pt",
        "vitdet": base / "vitdet" / VITDET_FILE,
        "moge": base / "moge2" / MOGE_FILE,
    }


def missing_assets(root: str | os.PathLike[str], variant: str) -> list[str]:
    """Names of the staged files that are absent, empty or unreadable."""
    missing = []
    for label, path in asset_paths(root, variant).items():
        try:
            if not path.is_file() or path.stat().st_size == 0:
                missing.append(f"{label} ({path})")
        except OSError:
            missing.append(f"{label} ({path})")
    return missing


class NoWeightsModel:
    name = "sam3d-body"
    ready = False

    def __init__(self, reason: str):
        self.reason = reason

    def load(self) -> None:
        raise BodyModelUnavailable(self.reason or "model unavailable")

    def detect(self, rgb: np.ndarray) -> list[Detection]:
        raise BodyModelUnavailable(self.reason or "model unavailable")

    def infer(self, rgb, boxes):
        raise BodyModelUnavailable(self.reason or "model unavailable")

    def peak_memory_mb(self) -> Optional[float]:
        return None


def cuda_available() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except ImportError:
        return False


def build_model(weights_root: str, variant: str, src_dir: str) -> BodyModel:
    """The real model when weights and a GPU are present, else NoWeightsModel."""
    if variant not in VARIANTS:
        return NoWeightsModel(f"unknown SAM3D_BODY_VARIANT {variant!r}; use one of {', '.join(VARIANTS)}")
    missing = missing_assets(weights_root, variant)
    if missing:
        return NoWeightsModel(
            "staged weights are missing: " + ", ".join(missing)
            + ". Run: HF_TOKEN=... npm run stage:sam3d-body -- --accept-sam-license"
        )
    if not cuda_available():
        return NoWeightsModel("no CUDA GPU is available; SAM 3D Body needs one")
    if not (Path(src_dir) / "sam_3d_body").is_dir():
        return NoWeightsModel(f"upstream source not found at {src_dir}")
    return Sam3DBodyModel(weights_root, variant, src_dir)


class Sam3DBodyModel:
    name = "sam3d-body"

    def __init__(self, weights_root: str, variant: str, src_dir: str):
        self.paths = asset_paths(weights_root, variant)
        self.variant = variant
        self.src_dir = src_dir
        self.ready = False
        self.reason: Optional[str] = "loading"
        self._detector = None
        self._fov = None
        self._estimator = None

    def load(self) -> None:
        # MHR runs from its TorchScript file; the optional pymomentum path is not installed.
        os.environ.setdefault("MOMENTUM_ENABLED", "0")
        if self.src_dir not in sys.path:
            sys.path.insert(0, self.src_dir)
        import torch
        from sam_3d_body import SAM3DBodyEstimator, load_sam_3d_body
        from tools.build_detector import load_detectron2_vitdet
        from tools.build_fov_estimator import FOVEstimator

        device = torch.device("cuda")
        started = time.perf_counter()
        model, model_cfg = load_sam_3d_body(
            str(self.paths["checkpoint"]), device=device, mhr_path=str(self.paths["mhr"])
        )
        self._detector = load_detectron2_vitdet(path=str(self.paths["vitdet"].parent)).to(device)
        self._detector.eval()
        self._fov = FOVEstimator(name="moge2", device=device, path=str(self.paths["moge"]))
        # No detector or FOV model inside the estimator: this module runs both once
        # per photo and hands the estimator the boxes and the camera, person by person.
        self._estimator = SAM3DBodyEstimator(
            sam_3d_body_model=model, model_cfg=model_cfg,
            human_detector=None, human_segmentor=None, fov_estimator=None,
        )
        log.info("SAM 3D Body (%s) loaded in %.1fs", self.variant, time.perf_counter() - started)
        self._warm_up()
        torch.cuda.reset_peak_memory_stats()
        self.ready = True
        self.reason = None

    def _warm_up(self) -> None:
        """One real pass over a neutral frame so the first caller does not pay for
        CUDA kernel selection. The output is discarded; nothing is cached from it."""
        frame = np.full((512, 384, 3), 127, dtype=np.uint8)
        self.detect(frame)
        self.infer(frame, [(0.0, 0.0, 384.0, 512.0)])

    def detect(self, rgb: np.ndarray) -> list[Detection]:
        import detectron2.data.transforms as T
        import torch

        height, width = rgb.shape[:2]
        bgr = np.ascontiguousarray(rgb[..., ::-1])
        resize = T.ResizeShortestEdge(short_edge_length=DETECTOR_SHORT_EDGE, max_size=DETECTOR_SHORT_EDGE)
        resized = resize(T.AugInput(bgr)).apply_image(bgr)
        tensor = torch.as_tensor(resized.astype("float32").transpose(2, 0, 1))
        with torch.no_grad():
            instances = self._detector([{"image": tensor, "height": height, "width": width}])[0]["instances"]
        keep = (instances.pred_classes == PERSON_CLASS_ID) & (instances.scores > DETECTION_THRESHOLD)
        boxes = instances.pred_boxes.tensor[keep].cpu().numpy()
        scores = instances.scores[keep].cpu().numpy()
        # Left to right, then top to bottom: the order person_index refers to.
        order = np.lexsort((boxes[:, 3], boxes[:, 2], boxes[:, 1], boxes[:, 0])) if len(boxes) else []
        return [Detection(tuple(float(v) for v in boxes[i]), float(scores[i])) for i in order]

    def infer(self, rgb: np.ndarray, boxes: list[tuple[float, float, float, float]]) -> list[PersonResult]:
        import torch

        with torch.no_grad():
            cam_int = self._fov.get_cam_intrinsics(rgb)
            results: list[PersonResult] = []
            for box in boxes:
                outputs = self._estimator.process_one_image(
                    rgb, bboxes=np.asarray([box], dtype=np.float32), cam_int=cam_int
                )
                for out in outputs:
                    results.append(self._to_person(out, box))
        return results

    def _to_person(self, out: dict, box: tuple[float, float, float, float]) -> PersonResult:
        return PersonResult(
            bbox=tuple(float(v) for v in box),
            detection_score=None,
            focal_length=float(np.asarray(out["focal_length"]).reshape(-1)[0]),
            cam_t=np.asarray(out["pred_cam_t"], dtype=np.float64).reshape(-1),
            shape=np.asarray(out["shape_params"], dtype=np.float64).reshape(-1),
            scale=np.asarray(out["scale_params"], dtype=np.float64).reshape(-1),
            body_pose=np.asarray(out["body_pose_params"], dtype=np.float64).reshape(-1),
            hand_pose=np.asarray(out["hand_pose_params"], dtype=np.float64).reshape(-1),
            expression=np.asarray(out["expr_params"], dtype=np.float64).reshape(-1),
            global_rot=np.asarray(out["global_rot"], dtype=np.float64).reshape(-1),
            keypoints_2d=np.asarray(out["pred_keypoints_2d"], dtype=np.float64),
            keypoints_3d=np.asarray(out["pred_keypoints_3d"], dtype=np.float64),
            vertices=np.asarray(out["pred_vertices"], dtype=np.float32),
            faces=np.asarray(self._estimator.faces, dtype=np.int64),
        )

    def peak_memory_mb(self) -> Optional[float]:
        import torch

        return round(torch.cuda.max_memory_allocated() / 2**20, 1)
