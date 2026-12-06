"""
Selfie -> reconstruction-template GLB pipeline (face texture transfer and shape).

The template is chosen by RECON_TEMPLATE (see recon_templates.py): the Wolf3D
avatar or the owned parametric body, whose body_type is baked from sliders.
Material names, tint strength and eye handling come from the template spec.

Steps:
  1. Decode and select the best frontal photo.
  2. Background removal (rembg).
  3. MediaPipe FaceLandmarker (Tasks API) -> 478 normalised landmarks (468 + iris).
  4. Load the template's pre-computed UV map.
  5. TPS warp: map user's face into the skin texture's UV space.
  6. Composite warped face onto existing skin texture using face-oval alpha mask.
  7. Extract dominant skin tone -> tint the unmasked skin regions for consistency.
  8. Extract dominant hair colour -> tint the hair texture (templates with hair).
  9. Detect eye colour -> eye material colour, or the iris of the eye texture.
 10. Return modified GLB bytes.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import math
import os
import threading
import time
from pathlib import Path
from typing import Optional

import cv2
import httpx
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision as mp_vision
from PIL import Image, ImageFilter
from scipy.interpolate import RBFInterpolator

import glb_ops
import face_geometry
import recon_templates
import dense_fit
import shape_fit
import face_projection
import view_synthesis
import view_texture
import pygltflib
from worker_security import UnsafeUrlError, UnsupportedImageError, fetch_remote_bytes, open_caller_image

log = logging.getLogger("face_pipeline")


# ── error classification ───────────────────────────────────────────────────────

class InputError(ValueError):
    """The submitted photos cannot be reconstructed, and no retry will change that.

    Distinct from every other exception the pipeline can raise, because the two
    need opposite treatment. An internal fault is an operator's problem: it is
    logged with a traceback and reported to the caller as an opaque
    correlation id (``worker_security.safe_error``), since its message can carry
    paths, library internals and upstream response fragments.

    An input rejection is the *user's* problem and its message is the only thing
    that lets them fix it. "no face detected in any of the provided photos" is
    safe to hand back verbatim, and the site's job-error mapping keys off exactly
    that wording (`src/create-prompt.js` / `src/forge-studio/create-prompt.js`
    match "face" + "detect" to tell the user to reword their prompt). Routing it
    through the opaque path instead stranded those users on a generic
    "Generation failed", and buried a legitimate rejection in the ERROR log next
    to real outages.
    """


# ── paths ──────────────────────────────────────────────────────────────────────

HERE = Path(__file__).parent

# Phase 2: reshape the head to the person's actual face structure (not just paint
# the texture). Default on; set GEOMETRY_MORPH=0 to fall back to texture-only.
GEOMETRY_MORPH_ENABLED = os.environ.get("GEOMETRY_MORPH", "1") != "0"

# Skip the geometry morph (keep texture transfer) above this head yaw. A single
# photo cannot constrain the self-occluded half of a turned face, so MediaPipe's
# depth there is extrapolation and the morph would fit it as bone structure.
#
# 35° is deliberately generous. Benchmark evidence (`eval/adversarial`): the 40
# clean reference faces peak at 2.7°; photos *of* photos — a poster, a phone
# screen, a framed painting — read 9-18° and already produce heads inside the
# real-face displacement band, so they need no blocking; a near-profile shot reads
# 58.6° and is the sole input that pushes the head outside that band. The gate
# therefore clears every genuine frontal by ~13x and still catches the one case
# that measurably misbehaves. Raising it would admit unconstrained geometry;
# lowering it risks rejecting real users, who (unlike this benchmark) do not shoot
# perfect frontals.
MAX_MORPH_YAW_DEG = float(os.environ.get("MAX_MORPH_YAW_DEG", "35"))

# Projective texturing (step 10c). On by default; set PROJECTIVE_TEXTURE=0 to
# fall back to warp-only skin, which is what shipped before this landed.
PROJECTIVE_TEXTURE_ENABLED = os.environ.get("PROJECTIVE_TEXTURE", "1") != "0"

# Loaded once per UV map file: RECON_TEMPLATE is read at call time, so a
# process (a test, the eval) can switch templates without stale maps.
_FACE_MAPS: dict[Path, Optional[face_geometry.FaceMap]] = {}


def _get_face_map() -> Optional[face_geometry.FaceMap]:
    path = recon_templates.active().uv_map_path
    if path not in _FACE_MAPS:
        _FACE_MAPS[path] = face_geometry.FaceMap.load(path)
    return _FACE_MAPS[path]

# ── MediaPipe setup ────────────────────────────────────────────────────────────
#
# MediaPipe Tasks API (the legacy `mp.solutions` graphs were removed upstream in
# 0.10.30). FaceLandmarker returns the same 478-point topology the old FaceMesh
# gave with refine_landmarks=True (468 face points plus 10 iris points, 468 being
# the left iris centre); FaceDetector with the full-range BlazeFace model is the
# old FaceDetection(model_selection=1). The model files are baked into the image
# by the Dockerfile; FACE_LANDMARKER_MODEL / FACE_DETECTOR_MODEL override the path.

_MODELS_DIR = HERE / "models"
FACE_LANDMARKER_MODEL = Path(
    os.environ.get("FACE_LANDMARKER_MODEL", str(_MODELS_DIR / "face_landmarker.task"))
)
FACE_DETECTOR_MODEL = Path(
    os.environ.get("FACE_DETECTOR_MODEL", str(_MODELS_DIR / "blaze_face_full_range.tflite"))
)

# Thresholds carried over from the legacy calls: FaceMesh ran with
# min_detection_confidence=0.4 in static-image mode (which had no separate presence
# gate, so presence uses the same floor), FaceDetection with 0.3.
_LANDMARK_MIN_CONFIDENCE = 0.4
_DETECTOR_MIN_CONFIDENCE = 0.3

# Each task is built once per process and shared. Jobs run concurrently in
# executor threads and a task graph is not re-entrant, so every call holds the
# task's lock; inference is tens of milliseconds, far below a job's runtime.
_task_init_lock = threading.Lock()
_landmarker: Optional[mp_vision.FaceLandmarker] = None
_detector: Optional[mp_vision.FaceDetector] = None
_landmarker_lock = threading.Lock()
_detector_lock = threading.Lock()


def _require_model(path: Path) -> str:
    if not path.is_file():
        raise FileNotFoundError(
            f"MediaPipe model {path} not found. The Dockerfile downloads it into "
            f"{_MODELS_DIR}; set FACE_LANDMARKER_MODEL / FACE_DETECTOR_MODEL to "
            "point elsewhere."
        )
    return str(path)


def _face_landmarker() -> mp_vision.FaceLandmarker:
    global _landmarker
    if _landmarker is None:
        with _task_init_lock:
            if _landmarker is None:
                _landmarker = mp_vision.FaceLandmarker.create_from_options(
                    mp_vision.FaceLandmarkerOptions(
                        base_options=mp_tasks.BaseOptions(
                            model_asset_path=_require_model(FACE_LANDMARKER_MODEL)
                        ),
                        running_mode=mp_vision.RunningMode.IMAGE,
                        num_faces=1,
                        min_face_detection_confidence=_LANDMARK_MIN_CONFIDENCE,
                        min_face_presence_confidence=_LANDMARK_MIN_CONFIDENCE,
                    )
                )
    return _landmarker


def _face_detector() -> mp_vision.FaceDetector:
    global _detector
    if _detector is None:
        with _task_init_lock:
            if _detector is None:
                _detector = mp_vision.FaceDetector.create_from_options(
                    mp_vision.FaceDetectorOptions(
                        base_options=mp_tasks.BaseOptions(
                            model_asset_path=_require_model(FACE_DETECTOR_MODEL)
                        ),
                        running_mode=mp_vision.RunningMode.IMAGE,
                        min_detection_confidence=_DETECTOR_MIN_CONFIDENCE,
                    )
                )
    return _detector


def warm_face_models() -> None:
    """Load both MediaPipe tasks now, so a missing model fails the boot, not a job."""
    _face_landmarker()
    _face_detector()


def _close_face_models() -> None:
    """Close the tasks while the interpreter is still whole: left to __del__ at
    shutdown, the task's native close runs after module teardown and raises."""
    global _landmarker, _detector
    with _task_init_lock:
        for task in (_landmarker, _detector):
            if task is not None:
                task.close()
        _landmarker = _detector = None


# MediaPipe closes a task by submitting to a ThreadPoolExecutor, and
# concurrent.futures refuses new work once its own exit hook has run. That hook
# sits on threading's exit list, which runs newest first and before any atexit
# handler, so a plain atexit close raised "cannot schedule new futures after
# shutdown". Registered here, after mediapipe imported concurrent.futures, the
# close runs ahead of the executor shutdown.
threading._register_atexit(_close_face_models)


def _mp_image(img: Image.Image) -> mp.Image:
    return mp.Image(
        image_format=mp.ImageFormat.SRGB,
        data=np.ascontiguousarray(np.asarray(img.convert("RGB"), dtype=np.uint8)),
    )

# The 36 landmark indices that form the face oval in MediaPipe's topology.
_FACE_OVAL = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
    397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
    172,  58, 132,  93, 234, 127, 162,  21,  54, 103,  67, 109,
]

# ── UV map (loaded once at module import) ──────────────────────────────────────

def _load_uv_map(path: Path) -> dict:
    if not path.exists():
        raise FileNotFoundError(
            f"{path.name} not found at {path}. "
            "Run precompute_uv.py for this template during the Docker build."
        )
    return json.loads(path.read_text())


_UV_MAPS: dict[Path, dict] = {}


def _get_uv_map() -> dict:
    """The active template's UV map (see recon_templates.active)."""
    path = recon_templates.active().uv_map_path
    if path not in _UV_MAPS:
        _UV_MAPS[path] = _load_uv_map(path)
    return _UV_MAPS[path]


# ── image decoding ─────────────────────────────────────────────────────────────

def _decode_image(src: str) -> Image.Image:
    if src.startswith("data:image"):
        b64 = src.split(",", 1)[1]
        try:
            return open_caller_image(base64.b64decode(b64), "RGB")
        except ValueError as exc:  # bad base64 (binascii.Error) or UnsupportedImageError
            raise InputError("an inline image could not be decoded (send PNG, JPEG or WEBP)") from exc
    if src.startswith("https://"):
        # SSRF-hardened: https-only, private/loopback/link-local/metadata IPs
        # rejected after DNS resolution, redirects re-validated per hop, bounded.
        try:
            data = fetch_remote_bytes(src, timeout=30)
        except UnsafeUrlError as exc:
            raise InputError(f"refused to fetch image source: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            # The caller chose this URL, so its status belongs in their message.
            raise InputError(
                f"image source returned HTTP {exc.response.status_code}"
            ) from exc
        except httpx.HTTPError as exc:
            raise InputError(f"could not fetch image source: {type(exc).__name__}") from exc
        try:
            return open_caller_image(data, "RGB")
        except UnsupportedImageError as exc:
            raise InputError("a fetched image could not be decoded (send PNG, JPEG or WEBP)") from exc
    raise InputError(f"unsupported image source: {src[:60]}")


def _select_best_photo(images: list[Image.Image]) -> tuple[Image.Image, list]:
    """
    Run MediaPipe on each image and return the one with the largest,
    most frontal face (highest detection confidence, closest to neutral pose).
    Also returns the face landmarks for the selected image.
    """
    best_img = images[0]
    best_landmarks = None
    best_score = -1.0

    for img in images:
        lm = _get_landmarks(img)
        if lm is None:
            continue

        # Face size heuristic: bounding box area in image coords.
        xs = [l.x for l in lm]
        ys = [l.y for l in lm]
        area = (max(xs) - min(xs)) * (max(ys) - min(ys))

        # Frontality heuristic: nose tip z should be near 0 (facing camera).
        nose_z = abs(lm[4].z)  # landmark 4 = nose tip
        frontality = 1.0 / (1.0 + nose_z * 10)

        score = area * frontality
        if score > best_score:
            best_score = score
            best_img = img
            best_landmarks = lm

    return best_img, best_landmarks


def _get_landmarks(img: Image.Image) -> Optional[list]:
    """Run FaceLandmarker on a single image; return its 478 normalised landmarks
    (objects with .x, .y, .z) or None when no face is found."""
    landmarker = _face_landmarker()
    frame = _mp_image(img)
    with _landmarker_lock:
        result = landmarker.detect(frame)
    if result.face_landmarks:
        return result.face_landmarks[0]
    return None


class _RelativeBox:
    """A detection box normalised to the image, like the legacy relative_bounding_box."""

    __slots__ = ("xmin", "ymin", "width", "height")

    def __init__(self, xmin: float, ymin: float, width: float, height: float):
        self.xmin, self.ymin, self.width, self.height = xmin, ymin, width, height


# Tile divisors for the tiled detector pass. The Tasks full-range BlazeFace model
# stops firing once a face spans less than roughly a fifth of its (letterboxed)
# input, so a head in a full-body render is invisible to a whole-image pass.
# Running the detector on overlapping square tiles of min(w, h) / 2, / 3, / 4
# makes the same face fill a far larger share of what the model sees.
_TILE_DIVISORS = (2, 3, 4)
_MIN_TILE_SIDE = 160


def _tile_windows(img_w: int, img_h: int, side: int) -> list[tuple[int, int, int, int]]:
    """Overlapping square windows (left, top, right, bottom) of ``side`` px at a
    half-tile stride that cover the whole image, the last row and column flush
    with the far edges so no strip is skipped."""
    side = min(side, img_w, img_h)
    stride = max(1, side // 2)

    def starts(extent: int) -> list[int]:
        out = list(range(0, extent - side + 1, stride))
        if out[-1] != extent - side:
            out.append(extent - side)
        return out

    return [(x, y, x + side, y + side) for y in starts(img_h) for x in starts(img_w)]


def _detect_best(img: Image.Image):
    """The highest-scoring detection in ``img`` (pixel box, score) or None."""
    detector = _face_detector()
    frame = _mp_image(img)
    with _detector_lock:
        det = detector.detect(frame)
    if not det.detections:
        return None
    best = max(det.detections, key=lambda d: d.categories[0].score)
    bb = best.bounding_box
    return (bb.origin_x, bb.origin_y, bb.width, bb.height), best.categories[0].score


def _find_face_box(img: Image.Image) -> Optional[_RelativeBox]:
    """Locate the most confident face with the full-range detector: a whole-image
    pass first, then the tiled passes from the largest tile down, stopping at the
    first tile size that finds one. Boxes are returned image-normalised (the Tasks
    detector reports pixels)."""
    img_w, img_h = img.size
    hit = _detect_best(img)
    if hit is not None:
        (x, y, w, h), _ = hit
        return _RelativeBox(x / img_w, y / img_h, w / img_w, h / img_h)

    for div in _TILE_DIVISORS:
        side = min(img_w, img_h) // div
        if side < _MIN_TILE_SIDE:
            break
        found = None
        for left, top, right, bottom in _tile_windows(img_w, img_h, side):
            tile_hit = _detect_best(img.crop((left, top, right, bottom)))
            if tile_hit is not None and (found is None or tile_hit[1] > found[1]):
                (x, y, w, h), score = tile_hit
                found = ((left + x, top + y, w, h), score)
        if found is not None:
            (x, y, w, h), _ = found
            return _RelativeBox(x / img_w, y / img_h, w / img_w, h / img_h)
    return None


class _Landmark:
    """Minimal stand-in for a MediaPipe NormalizedLandmark (x, y, z attributes)."""

    __slots__ = ("x", "y", "z")

    def __init__(self, x: float, y: float, z: float):
        self.x, self.y, self.z = x, y, z


def _get_landmarks_small_face(img: Image.Image) -> Optional[list]:
    """
    Rescue pass for images whose face is too small for FaceLandmarker's built-in
    detector: full-body renders (the text-to-avatar lane generates head-to-feet
    reference images) and selfies taken at a distance. The full-range BlazeFace
    detector, run whole-image and then tiled (``_find_face_box``), still finds
    those small faces; crop around its box with generous margin, upscale the crop
    to a size FaceLandmarker is reliable at, run it on the crop, then map the
    landmarks back to full-image normalised coordinates so every downstream
    consumer (UV warp, skin/hair/eye sampling) is untouched.
    """
    box = _find_face_box(img)
    if box is None:
        return None

    img_w, img_h = img.size
    # FaceLandmarker needs forehead / chin / ear context around the raw face box.
    margin = 0.75
    left = int(max(0.0, box.xmin - box.width * margin) * img_w)
    top = int(max(0.0, box.ymin - box.height * margin) * img_h)
    right = int(min(1.0, box.xmin + box.width * (1 + margin)) * img_w)
    bottom = int(min(1.0, box.ymin + box.height * (1 + margin)) * img_h)
    crop_w, crop_h = right - left, bottom - top
    if crop_w < 8 or crop_h < 8:
        return None

    crop = img.crop((left, top, right, bottom))
    scale = 512 / min(crop_w, crop_h)
    if scale > 1.0:
        crop = crop.resize(
            (max(1, round(crop_w * scale)), max(1, round(crop_h * scale))),
            Image.LANCZOS,
        )

    crop_landmarks = _get_landmarks(crop)
    if crop_landmarks is None:
        return None
    # Landmark coords are normalised to the crop; renormalise to the full image.
    # z is normalised by image width like x, so rescale it proportionally (it is
    # only used for the frontality heuristic, never for geometry).
    return [
        _Landmark(
            (left + lm.x * crop_w) / img_w,
            (top + lm.y * crop_h) / img_h,
            lm.z * (crop_w / img_w),
        )
        for lm in crop_landmarks
    ]


# ── background removal ─────────────────────────────────────────────────────────


def _detect_landmarks_array(img: Image.Image) -> Optional[np.ndarray]:
    """Landmarks of a synthesised view as an isotropic (N,3) array, or None."""
    lm = _get_landmarks(img)
    if lm is None:
        return None
    return face_geometry.landmarks_to_array(lm, *img.size)


def _frontality(img: Image.Image) -> Optional[float]:
    """How frontal a photo's face is, 1 (straight on) to 0 (side on), or None when
    no face or face map is available. Weights the shape fit's photos."""
    fmap = _get_face_map()
    detected = _detect_landmarks_array(img)
    if fmap is None or detected is None or detected.shape[0] < fmap.canonical_norm.shape[0]:
        return None
    return max(0.0, math.cos(math.radians(face_geometry.estimate_yaw_deg(detected, fmap))))


def _enrich_with_synthesized_views(job_id, t0, best_img, fg_img, fg_alpha, detected, lm_idx,
                                   positions, normals, uvs, faces, projected,
                                   pre_projection_skin, face_mask_uv, current_skin):
    """Request, gate and project synthesised views; returns the new skin image."""
    camera = face_projection.solve_camera(detected, lm_idx, positions, *best_img.size)
    if camera is None:
        return current_skin
    report = view_synthesis.synthesize_views(best_img)
    log.info("[%s] view synthesis: %s", job_id, report.summary())
    if not report.views:
        return current_skin
    result = view_texture.enrich_with_views(
        report=report,
        selfie_rgb=np.array(best_img.convert("RGB"), dtype=np.uint8),
        selfie_mask=fg_alpha,
        selfie_landmarks_3d=detected,
        primary_camera=camera,
        primary=projected,
        base_skin_rgb=pre_projection_skin,
        protect=face_mask_uv,
        positions=positions, normals=normals, uvs=uvs, faces=faces,
        landmark_vertex_indices=lm_idx,
        detect_landmarks=_detect_landmarks_array,
        remove_background=_remove_background,
    )
    log.info("[%s] synthesised views accepted=%s rejected=%s coverage %.1f%% -> %.1f%% "
             "seam %s -> %s (%.1fs)", job_id, result.accepted, result.rejected,
             result.coverage_before * 100.0, result.coverage_after * 100.0,
             result.seam_before, result.seam_after, time.time() - t0)
    if not result.accepted:
        return current_skin
    return Image.fromarray(result.skin_rgb, "RGB")


def _remove_background(img: Image.Image) -> Image.Image:
    """Return RGBA image with background removed."""
    try:
        import rembg
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        out = rembg.remove(buf.getvalue())
        return Image.open(io.BytesIO(out)).convert("RGBA")
    except Exception as exc:
        log.warning("rembg failed (%s) — using original image", exc)
        return img.convert("RGBA")


# ── face oval mask ─────────────────────────────────────────────────────────────

def _make_face_oval_mask(landmarks: list, img_w: int, img_h: int) -> np.ndarray:
    """
    Build a soft alpha mask (H×W float32, 0–1) around the face oval.
    Hard boundary at the oval, feathered inward by ~2% of image width.
    """
    pts = np.array(
        [[int(landmarks[i].x * img_w), int(landmarks[i].y * img_h)] for i in _FACE_OVAL],
        dtype=np.int32,
    )
    mask = np.zeros((img_h, img_w), dtype=np.uint8)
    cv2.fillPoly(mask, [pts], 255)

    # Feather: erode then blur.
    kernel_px = max(3, int(img_w * 0.015))
    if kernel_px % 2 == 0:
        kernel_px += 1
    kernel = np.ones((kernel_px, kernel_px), np.uint8)
    mask = cv2.erode(mask, kernel, iterations=1)
    mask = cv2.GaussianBlur(mask, (kernel_px * 2 + 1, kernel_px * 2 + 1), 0)
    return mask.astype(np.float32) / 255.0


# ── colour analysis ────────────────────────────────────────────────────────────

def _dominant_colour(img_rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Return the mean RGB colour of pixels where mask > 0.5."""
    m = mask > 0.5
    if m.sum() == 0:
        return np.array([200, 170, 140], dtype=np.float32)
    pixels = img_rgb[m]
    return pixels.mean(axis=0)


def _extract_skin_tone(img_rgb: np.ndarray, landmarks: list, img_w: int, img_h: int) -> np.ndarray:
    """
    Sample skin colour from cheek and forehead regions (avoids eyes & mouth).
    Returns mean RGB as float32 array.
    """
    # Cheek + forehead landmark indices (see precompute_uv.py SKIN_SAMPLE_INDICES).
    sample_indices = [
        116, 117, 118, 119, 120, 121, 50,
        345, 346, 347, 348, 349, 350, 280,
        10, 9, 8, 107, 336,
    ]
    pts = [(int(landmarks[i].x * img_w), int(landmarks[i].y * img_h)) for i in sample_indices]
    mask = np.zeros((img_h, img_w), dtype=np.float32)
    for (x, y) in pts:
        cv2.circle(mask, (x, y), max(4, img_w // 60), 1.0, -1)
    mask = cv2.GaussianBlur(mask, (15, 15), 0)
    return _dominant_colour(img_rgb, mask)


def _extract_hair_colour(img_rgb: np.ndarray, landmarks: list, img_w: int, img_h: int) -> np.ndarray:
    """Sample the region above the forehead to get hair colour."""
    top_y = int(min(landmarks[i].y for i in [10, 21, 251]) * img_h)
    strip_h = max(20, top_y // 3)
    strip = img_rgb[max(0, top_y - strip_h) : top_y, :]
    if strip.size == 0:
        return np.array([80, 60, 40], dtype=np.float32)
    return strip.reshape(-1, 3).mean(axis=0)


def _extract_eye_colour(img_rgb: np.ndarray, landmarks: list, img_w: int, img_h: int) -> np.ndarray:
    """Sample the iris region of the left eye."""
    # Landmark 468 = left iris centre (requires refine_landmarks=True).
    # Fall back to landmark 33 (left eye inner corner) if iris not available.
    try:
        lx = int(landmarks[468].x * img_w)
        ly = int(landmarks[468].y * img_h)
    except IndexError:
        lx = int(landmarks[33].x * img_w)
        ly = int(landmarks[33].y * img_h)
    r = max(4, img_w // 80)
    patch = img_rgb[max(0, ly - r): ly + r, max(0, lx - r): lx + r]
    if patch.size == 0:
        return np.array([100, 130, 160], dtype=np.float32)
    return patch.reshape(-1, 3).mean(axis=0)


def _tint_texture(
    base: Image.Image,
    target_rgb: np.ndarray,
    strength: float = 0.35,
    protect_mask: Optional[np.ndarray] = None,
) -> Image.Image:
    """
    Colour-grade a texture toward target_rgb.
    Blends the texture's luminance with target colour at given strength.

    `protect_mask` (float 0..1, texture-shaped) fades the tint out where it is 1.
    Pass the face mask when tinting the skin: the face oval has just been
    composited from the user's actual photograph and is the only region of the
    model carrying true photographic colour, so shifting it toward a *sampled
    average* of itself can only move it away from the truth. The tint exists to
    pull the template's neck/ears/scalp toward the person's complexion — regions
    the camera never saw — and that is exactly where it should apply.
    """
    arr = np.array(base.convert("RGB"), dtype=np.float32)
    mean = arr.mean(axis=(0, 1))
    shift = (target_rgb - mean) * strength
    if protect_mask is not None:
        # Broadcast (h,w) → (h,w,1) so the tint fades smoothly across the mask's
        # feathered edge rather than leaving a hard seam at the oval boundary.
        weight = np.clip(1.0 - protect_mask.astype(np.float32), 0.0, 1.0)[..., None]
        shift = shift * weight
    tinted = np.clip(arr + shift, 0, 255).astype(np.uint8)
    return Image.fromarray(tinted)


# ── TPS face warp ──────────────────────────────────────────────────────────────

def _warp_face_to_uv(
    face_img: Image.Image,
    landmarks: list,
    uv_map: dict,
) -> tuple[Image.Image, np.ndarray]:
    """
    Warp the user's face photo into the skin texture's UV space using TPS.

    Returns:
        warped_face  — PIL Image (tex_w × tex_h, RGBA) with the face in UV space.
        face_mask_uv — float32 mask (tex_h × tex_w) indicating valid face pixels.
    """
    tex_w = uv_map["texture_width"]
    tex_h = uv_map["texture_height"]
    lm_data = uv_map["landmarks"]
    oval_indices = uv_map["face_oval_indices"]

    img_w, img_h = face_img.size
    img_arr = np.array(face_img.convert("RGBA"), dtype=np.float32)

    # Build control point arrays.
    # Source: landmark positions in user's IMAGE space (pixel coords).
    # Dest  : corresponding positions in UV TEXTURE space (pixel coords).
    src_pts = []  # image pixel coords
    dst_pts = []  # texture pixel coords

    for idx, entry in enumerate(lm_data):
        lm = landmarks[idx]
        src_pts.append([lm.x * img_w, lm.y * img_h])
        dst_pts.append([entry["px"], entry["py"]])

    src_pts = np.array(src_pts, dtype=np.float64)
    dst_pts = np.array(dst_pts, dtype=np.float64)

    # TPS: for each UV pixel, find corresponding image pixel.
    # We train TPS in the direction UV→Image (inverse warp for texture sampling).
    tps_uv_to_img = RBFInterpolator(dst_pts, src_pts, kernel="thin_plate_spline", smoothing=0.5)

    # Build a grid of UV pixel centres to sample.
    # Only sample within the bounding box of the face-oval landmarks in UV space.
    oval_uv = np.array([[lm_data[i]["px"], lm_data[i]["py"]] for i in oval_indices])
    x_min, y_min = oval_uv.min(axis=0)
    x_max, y_max = oval_uv.max(axis=0)
    margin = int(tex_w * 0.02)
    x_min = max(0, int(x_min) - margin)
    x_max = min(tex_w, int(x_max) + margin)
    y_min = max(0, int(y_min) - margin)
    y_max = min(tex_h, int(y_max) + margin)

    gy, gx = np.mgrid[y_min:y_max, x_min:x_max]
    grid_pts = np.stack([gx.ravel().astype(np.float64), gy.ravel().astype(np.float64)], axis=1)

    img_coords = tps_uv_to_img(grid_pts)  # (n, 2) — x, y in image space
    img_x = img_coords[:, 0].reshape(gy.shape)
    img_y = img_coords[:, 1].reshape(gy.shape)

    # Sample face image at computed coordinates (bilinear).
    map_x = img_x.astype(np.float32)
    map_y = img_y.astype(np.float32)
    face_np = np.array(face_img.convert("RGBA"), dtype=np.uint8)
    warped_patch = cv2.remap(
        face_np, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT
    )

    # Build face-oval mask in UV space.
    oval_uv_pts = oval_uv.astype(np.int32)
    face_mask_uv = np.zeros((tex_h, tex_w), dtype=np.float32)
    cv2.fillPoly(face_mask_uv, [oval_uv_pts], 1.0)

    # Feather the mask.
    k = max(3, int(tex_w * 0.015)) | 1  # ensure odd
    face_mask_uv = cv2.GaussianBlur(face_mask_uv, (k * 4 + 1, k * 4 + 1), 0)

    # Composite warped patch into a full-texture canvas.
    warped_full = np.zeros((tex_h, tex_w, 4), dtype=np.uint8)
    warped_full[y_min:y_max, x_min:x_max] = warped_patch

    return Image.fromarray(warped_full, "RGBA"), face_mask_uv


def _composite_face_onto_skin(
    skin_tex: Image.Image,
    warped_face: Image.Image,
    face_mask_uv: np.ndarray,
) -> Image.Image:
    """
    Alpha-composite the warped face onto the template's existing skin texture
    using the face-oval mask.  Preserves neck/hand regions completely.
    """
    skin_arr = np.array(skin_tex.convert("RGB"), dtype=np.float32)
    face_arr = np.array(warped_face.convert("RGB"), dtype=np.float32)

    mask3 = face_mask_uv[:, :, np.newaxis]  # broadcast over channels
    composited = skin_arr * (1.0 - mask3) + face_arr * mask3
    return Image.fromarray(np.clip(composited, 0, 255).astype(np.uint8))


# ── template loading ───────────────────────────────────────────────────────────

def _load_template(body_type: str) -> bytes:
    """
    The active template's GLB shaped for body_type ('male' | 'female' |
    'neutral'), serialised. On the parametric template the three are one mesh
    with different slider presets baked in; Wolf3D has a single body.
    """
    return glb_ops.save_glb(recon_templates.load(recon_templates.active(), body_type))


def _recolour_iris(eye_tex: Image.Image, iris_rgb: np.ndarray, iris: dict) -> Image.Image:
    """
    Recolour only the iris disc of a template eye texture toward the detected
    eye colour, keeping its fibre and limbal-ring luminance and leaving the
    sclera white (tinting the whole eye material would turn the whites brown).
    `iris` is the template's layout: centre and radius in UV units.
    """
    arr = np.array(eye_tex.convert("RGB"), dtype=np.float32)
    h, w = arr.shape[:2]
    cu, cv = iris.get("centerUv", [0.5, 0.5])
    radius = float(iris["radiusUv"])
    pupil = float(iris.get("pupilRadiusUv", 0.0))
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot((xx + 0.5) / w - cu, (yy + 0.5) / h - cv)
    edge = 1.5 / w
    weight = np.clip((radius + edge - r) / (2 * edge), 0.0, 1.0)
    weight *= np.clip((r - pupil + edge) / (2 * edge), 0.0, 1.0)  # keep the pupil black
    region = weight > 0.5
    lum = arr.mean(axis=2)
    mean_lum = float(lum[region].mean()) if region.any() else 1.0
    target = np.asarray(iris_rgb, dtype=np.float32)[None, None, :] * (lum / max(mean_lum, 1.0))[..., None]
    out = arr * (1.0 - weight[..., None]) + np.clip(target, 0, 255) * weight[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


# ── main pipeline ──────────────────────────────────────────────────────────────

def _dense_image_inputs(detected, width, height):
    """
    Face mask and pixel landmarks for the dense fit, from the morph's landmarks.

    face_geometry.landmarks_to_array flips y to +up for the canonical frame (the
    camera solve wants that); the photo and its mask are indexed y-down, so the
    rows are negated back here.
    """
    landmarks_px = np.stack([detected[:, 0], -detected[:, 1]], axis=1).astype(np.float64)
    return dense_fit.build_face_mask(landmarks_px, width, height), landmarks_px


def dense_refine(morphed, faces, detected, yaw, best_img, fg_img, uv_map, *,
                 time_budget=None) -> tuple[Optional["dense_fit.FitResult"], str]:
    """
    Run the dense fit on a morphed head exactly as a job does, without touching
    a GLB. Returns (result or None, reason). Shared by the job path below and by
    the eval tools (run_eval --local, robustness --dense, detection_guard
    --dense), so what the benchmark measures is what production runs.
    """
    lm_vtx = uv_map.get("landmark_vtx")
    lm_idx = np.asarray(lm_vtx, dtype=np.int64) if lm_vtx else None
    camera = (
        face_projection.solve_camera(detected, lm_idx, morphed, *best_img.size)
        if lm_idx is not None else None
    )
    if not dense_fit.eligible(yaw_deg=yaw, max_yaw_deg=MAX_MORPH_YAW_DEG,
                              landmarks_ok=lm_idx is not None, camera_ok=camera is not None):
        return None, "input not eligible"
    width, height = best_img.size
    n = min(len(detected), len(lm_idx))
    fg_alpha = None
    if fg_img is not None:
        fg_alpha = np.array(fg_img.convert("RGBA"), dtype=np.uint8)[:, :, 3].astype(np.float32) / 255.0
    face_mask, landmarks_px = _dense_image_inputs(detected, width, height)
    result = dense_fit.fit_dense_head(
        morphed, faces, camera,
        np.array(best_img.convert("RGB"), dtype=np.uint8),
        face_mask,
        landmarks_px=landmarks_px[:n],
        landmark_vertices=lm_idx[:n],
        foreground=fg_alpha,
        time_budget=time_budget,
    )
    if result is None:
        return None, "no improvement or out of budget"
    return result, "refined"


def _refine_dense(job_id, t0, glb, morphed, faces, detected, yaw, best_img, fg_img, uv_map) -> None:
    """
    Optional dense, photometric refinement of the morphed head (DENSE_FIT=1).

    Runs only on inputs the morph accepted, under a wall-clock budget, with a
    structurally bounded displacement. Any failure or non-improvement keeps the
    morphed head untouched: this stage can only ever add detail.
    """
    result, reason = dense_refine(morphed, faces, detected, yaw, best_img, fg_img, uv_map)
    if reason == "input not eligible":
        log.info("[%s] dense fit skipped: input not eligible", job_id)
        return
    if result is None:
        log.info("[%s] dense fit kept the morphed head (no improvement or out of budget)", job_id)
        return
    glb_ops.set_head_geometry(glb, result.positions, faces=faces)
    log.info("[%s] dense fit refined the head: loss %.5f -> %.5f, max displacement %.4f, "
             "silhouette=%s (%.1fs)", job_id, result.loss_before, result.loss_after,
             result.max_displacement, result.used_silhouette, time.time() - t0)


def process(
    job_id: str,
    image_sources: list[str],
    body_type: str = "neutral",
    report: Optional[dict] = None,
) -> bytes:
    """
    Full selfie → rigged GLB pipeline.

    Args:
        job_id:        Identifier used for logging.
        image_sources: List of image data URIs or HTTPS URLs (1–6 items).
        body_type:     'male' | 'female' | 'neutral'.
        report:        optional dict the pipeline fills with what its optional
                       phases did (today `shape_fit`), for the job record.

    Returns:
        GLB file bytes ready to upload to GCS.
    """
    t0 = time.time()
    log.info("[%s] starting pipeline (body_type=%s, images=%d)", job_id, body_type, len(image_sources))

    # 1. Decode images.
    images = [_decode_image(s) for s in image_sources]
    log.info("[%s] decoded %d images (%.1fs)", job_id, len(images), time.time() - t0)

    # 2. Select best frontal photo and get its landmarks.
    best_img, landmarks = _select_best_photo(images)
    if landmarks is None:
        # No face detected in any image — try harder on the first image.
        landmarks = _get_landmarks(images[0])
    if landmarks is None:
        # Small-face rescue: full-body renders and distant selfies defeat
        # FaceLandmarker's detector but not the tiled full-range BlazeFace
        # search. Crop, zoom, and retry on each image until one yields landmarks.
        for idx, img in enumerate(images):
            landmarks = _get_landmarks_small_face(img)
            if landmarks is not None:
                best_img = img
                log.info("[%s] small-face rescue succeeded on image %d", job_id, idx)
                break
    if landmarks is None:
        raise InputError("no face detected in any of the provided photos")
    log.info("[%s] face selected (%.1fs)", job_id, time.time() - t0)

    img_w, img_h = best_img.size
    img_arr = np.array(best_img.convert("RGB"))

    # 3. Background removal.
    fg_img = _remove_background(best_img)
    log.info("[%s] background removed (%.1fs)", job_id, time.time() - t0)

    # 4. Load the template's UV map.
    spec = recon_templates.active()
    uv_map = _get_uv_map()

    # 5. Warp face into UV space.
    warped_face, face_mask_uv = _warp_face_to_uv(fg_img, landmarks, uv_map)
    log.info("[%s] face warped to UV space (%.1fs)", job_id, time.time() - t0)

    # 6. Load the template, shaped for body_type.
    glb = recon_templates.load(spec, body_type)

    # 6b. Identity shape fit (MHR template only): the person's own head, and body
    # when a photo shows it, before the landmark morph so the fine steps start
    # from their skull. Never fails a job; the report says why when skipped.
    if shape_fit.enabled(spec.key):
        glb, shape_report = shape_fit.fit(
            glb, images, template_key=spec.key, frontality=_frontality)
        if report is not None:
            report["shape_fit"] = shape_report

    # 7. Get existing skin texture and composite.
    skin_tex = glb_ops.get_material_texture(glb, spec.skin_material)
    if skin_tex is None:
        raise ValueError(f"{spec.skin_material} material or texture not found in template GLB")

    new_skin = _composite_face_onto_skin(skin_tex, warped_face, face_mask_uv)
    log.info("[%s] face composited onto skin texture (%.1fs)", job_id, time.time() - t0)

    # 8. Skin-tone tint: pull the neck, ears and scalp toward the person's
    # complexion. The face oval the selfie covers is only 10.4% of the head's
    # texels (9.4% of its surface area), so before projective texturing landed
    # this tint was the only thing personalising the other ~90%. Protect the oval
    # itself: those pixels came straight from the photograph, so tinting them
    # toward an average of themselves can only degrade the one region with true
    # photographic colour.
    skin_tone = _extract_skin_tone(img_arr, landmarks, img_w, img_h)
    new_skin = _tint_texture(new_skin, skin_tone, strength=spec.skin_tint_strength,
                             protect_mask=face_mask_uv)

    # The skin texture is written after the geometry morph (step 10c), because
    # projective texturing needs the head's final shape to know where each texel
    # lands in the photo.

    # 9. Hair colour tint.
    hair_tex = glb_ops.get_material_texture(glb, spec.hair_material) if spec.hair_material else None
    if hair_tex:
        hair_colour = _extract_hair_colour(img_arr, landmarks, img_w, img_h)
        tinted_hair = _tint_texture(hair_tex, hair_colour, strength=0.6)
        glb_ops.set_material_texture(glb, spec.hair_material, tinted_hair)

    # 10. Eye colour: the whole eye material's base colour on Wolf3D, only the
    # iris of the eye texture on templates that draw a sclera.
    eye_colour = _extract_eye_colour(img_arr, landmarks, img_w, img_h)
    iris = glb_ops.template_info(glb).get("eyeIris")
    eye_tex = glb_ops.get_material_texture(glb, spec.eye_material) if spec.eye_mode == "iris_texture" else None
    if eye_tex is not None and iris:
        glb_ops.set_material_texture(glb, spec.eye_material, _recolour_iris(eye_tex, eye_colour, iris))
    else:
        eye_rgb_norm = (eye_colour / 255.0).tolist()
        glb_ops.set_material_base_color(glb, spec.eye_material, eye_rgb_norm + [1.0])

    # 10b. Geometry morph — reshape the head to the person's actual face structure
    # (face width, jaw, nose projection, brow), so the avatar reads as the same
    # person rather than the user's texture on a generic head. Runs last because
    # it overwrites POSITION/NORMAL in place; texture edits above already settled
    # the blob. Degrades cleanly to texture-only if the map lacks geometry fields
    # or anything goes wrong — never fails a job over the shape refinement.
    if GEOMETRY_MORPH_ENABLED:
        try:
            fmap = _get_face_map()
            if fmap is not None:
                base_pos, _, faces = glb_ops.get_head_mesh_data(glb)
                detected = face_geometry.landmarks_to_array(
                    landmarks, *best_img.size
                )
                yaw = (
                    face_geometry.estimate_yaw_deg(detected, fmap)
                    if detected.shape[0] >= fmap.canonical_norm.shape[0]
                    else 0.0
                )
                if detected.shape[0] < fmap.canonical_norm.shape[0]:
                    log.warning("[%s] only %d landmarks — skipping geometry morph",
                                job_id, detected.shape[0])
                elif yaw > MAX_MORPH_YAW_DEG:
                    # Too far turned for a single view to constrain the far side of
                    # the face: MediaPipe's depth there is extrapolated, and morphing
                    # would fit that guesswork into the skull. Texture transfer still
                    # works from an angled shot, so keep it and leave the shape alone.
                    log.warning("[%s] head yaw %.1f° > %.0f° — skipping geometry morph, "
                                "keeping texture (single view cannot constrain the "
                                "occluded side)", job_id, yaw, MAX_MORPH_YAW_DEG)
                else:
                    morphed = face_geometry.morph_head_to_landmarks(base_pos, fmap, detected)
                    glb_ops.set_head_geometry(glb, morphed, faces=faces)
                    log.info("[%s] head geometry morphed to face identity, yaw %.1f° (%.1fs)",
                             job_id, yaw, time.time() - t0)
                    if dense_fit.enabled():
                        _refine_dense(job_id, t0, glb, morphed, faces, detected, yaw,
                                      best_img, fg_img, uv_map)
        except Exception as exc:  # noqa: BLE001 — refinement must never fail the job
            log.warning("[%s] geometry morph failed (%s) — keeping template shape",
                        job_id, exc)

    # 10c. Projective texturing: paint the photo onto the ~90% of the head the
    # face-oval warp cannot reach (ears, jawline, neck, forehead to the
    # hairline). Measured on the shipped template, this lifts photographic
    # coverage of the head from 10.4% to 37.5%, a 3.6x increase.
    #
    # Runs after the morph so it projects onto the head's FINAL shape; projecting
    # onto the template and then morphing would slide the texture off the very
    # features it was sampled from. Gated on facing, occlusion and the foreground
    # mask, and blended UNDER the face-oval composite, which stays authoritative
    # where the landmark warp already applies.
    if PROJECTIVE_TEXTURE_ENABLED:
        try:
            positions, mesh_uvs, mesh_faces = glb_ops.get_head_mesh_data(glb)
            normals = glb_ops.recompute_vertex_normals(positions, mesh_faces)
            # Only landmark_vtx is needed here: projection locates the camera and
            # then works off the mesh, so the canonical face map the morph needs
            # is irrelevant and must not gate this stage.
            lm_vtx = uv_map.get("landmark_vtx")
            if lm_vtx:
                lm_idx = np.asarray(lm_vtx, dtype=np.int64)
                # The same isotropic pixel frame the morph aligns in. Passing the
                # image size matters: MediaPipe normalises x by width and y by
                # height, so without it a non-square photo yields an anisotropic
                # cloud and the uniform-scale fit bakes the aspect ratio in.
                detected = face_geometry.landmarks_to_array(landmarks, *best_img.size)
                fg_arr = np.array(fg_img.convert("RGBA"), dtype=np.uint8)
                fg_alpha = fg_arr[:, :, 3].astype(np.float32) / 255.0
                projected = face_projection.project_photo_to_uv(
                    photo_rgb=np.array(fg_img.convert("RGB"), dtype=np.uint8),
                    foreground_mask=fg_alpha,
                    positions=positions,
                    normals=normals,
                    uvs=mesh_uvs,
                    faces=mesh_faces,
                    landmarks_3d=detected,
                    vertex_indices=lm_idx,
                    tex_w=new_skin.width,
                    tex_h=new_skin.height,
                )
                if projected is not None:
                    proj_rgb, proj_weight, proj_covered = projected
                    coverage = face_projection.coverage_fraction(proj_weight, proj_covered)
                    pre_projection_skin = np.array(new_skin.convert("RGB"), dtype=np.uint8)
                    blended = face_projection.blend_projection(
                        np.array(new_skin.convert("RGB"), dtype=np.uint8),
                        proj_rgb,
                        proj_weight,
                        protect=face_mask_uv,
                    )
                    new_skin = Image.fromarray(blended, "RGB")
                    log.info(
                        "[%s] projective texturing painted %.1f%% of the head "
                        "(face-oval warp alone reaches ~10%%) (%.1fs)",
                        job_id, coverage * 100.0, time.time() - t0,
                    )

                    # 10d. Synthesised views (RECON_VIEW_SYNTHESIS, default off):
                    # texture only, gated on identity, pose and seams. Any failure
                    # keeps the single-photo skin just computed.
                    if view_synthesis.enabled():
                        try:
                            new_skin = _enrich_with_synthesized_views(
                                job_id, t0, best_img, fg_img, fg_alpha, detected, lm_idx,
                                positions, normals, mesh_uvs, mesh_faces,
                                projected, pre_projection_skin, face_mask_uv, new_skin,
                            )
                        except Exception as exc:  # noqa: BLE001 - synthesis never fails a job
                            log.warning("[%s] view synthesis failed (%s) - keeping single-photo skin",
                                        job_id, exc)
                else:
                    log.info("[%s] projective texturing skipped: camera fit rejected", job_id)
        except Exception as exc:  # noqa: BLE001 — enrichment must never fail the job
            log.warning("[%s] projective texturing failed (%s) — keeping warp-only skin",
                        job_id, exc)

    glb_ops.set_material_texture(glb, spec.skin_material, new_skin)

    # 11. Serialize.
    result = glb_ops.save_glb(glb)
    log.info("[%s] pipeline done in %.1fs — %d bytes", job_id, time.time() - t0, len(result))
    return result
