"""SAM 3D Body inference service: one photo in, MHR body parameters and a posed
mesh out (facebookresearch/sam-3d-body, SAM License; Meta's single-image full
body human mesh recovery, predicting the Apache-2.0 MHR parametric human).

This is the photo-to-body lane that order 896 (avatar reconstruction) calls to
give a selfie or full-body photo a real head and body shape.

API contract (README.md has the full field list and error table):
  POST /v1/body      { image_url | image_base64, box?, person_index?,
                       max_people?, include_mesh?, include_keypoints_3d? }
                  -> 200 { request_id, people: [...], timing_ms, ... }
                  -> 4xx/5xx { error: { code, message, ... } }
  GET  /v1/results/{request_id}-p{n}.glb -> the posed MHR mesh (authenticated)
  GET  /healthz      -> 200 while the process is up
  GET  /readyz       -> 200 when weights are loaded, else 503 with the reason

Authenticated routes need `Authorization: Bearer $API_KEY`.

Environment variables:
  API_KEY, GCS_BUCKET (empty = local OUTPUT_DIR), OUTPUT_DIR (default /output),
  WEIGHTS_DIR (default /app/checkpoints), SAM3D_BODY_VARIANT (dinov3 or vith),
  SAM3D_BODY_SRC (default /app/sam-3d-body), DETECTION_THRESHOLD (default 0.8),
  IMAGE_FETCH_TIMEOUT_S, MODEL_LOAD_ATTEMPTS, MODEL_LOAD_RETRY_BASE_S / _CAP_S
"""

from __future__ import annotations

import asyncio
import gc
import logging
import os
import threading
import time
import uuid
from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import urlsplit

import httpx
import numpy as np
from fastapi import Body, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

import image_quality
import mhr_output
from pipeline import BodyModel, BodyModelUnavailable, NoWeightsModel, build_model
from request_policy import MAX_IMAGE_BYTES, RequestRejected, validate_request
from storage_backend import ArtifactStore, artifact_name, make_store, validate_artifact_name
from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    fetch_remote_bytes,
    open_caller_image,
    require_api_key,
    safe_error,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("model-sam3d-body")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ.get("GCS_BUCKET", "").strip()
OUTPUT_DIR = os.environ.get("OUTPUT_DIR", "/output")
WEIGHTS_DIR = os.environ.get("WEIGHTS_DIR", "/app/checkpoints")
VARIANT = os.environ.get("SAM3D_BODY_VARIANT", "dinov3")
SRC_DIR = os.environ.get("SAM3D_BODY_SRC", "/app/sam-3d-body")
MODEL_LOAD_ATTEMPTS = int(os.environ.get("MODEL_LOAD_ATTEMPTS", "3"))
MODEL_LOAD_RETRY_BASE_S = float(os.environ.get("MODEL_LOAD_RETRY_BASE_S", "15"))
MODEL_LOAD_RETRY_CAP_S = float(os.environ.get("MODEL_LOAD_RETRY_CAP_S", "60"))
IMAGE_FETCH_TIMEOUT_S = float(os.environ.get("IMAGE_FETCH_TIMEOUT_S", "60"))
FETCH_ATTEMPTS = 3
# The detector resizes to 1024 and the network crops to a fixed input, so a larger
# photo only costs memory. Resizing is deterministic (Lanczos).
MAX_PHOTO_SIDE = 2048
MAX_PHOTO_PIXELS = 40_000_000
# Real camera EXIF fits one 64 KiB JPEG APP1 segment. A larger blob is ignored
# instead of handed to the EXIF parser (PYSEC-2026-4342 defense in depth).
MAX_EXIF_BYTES = 65535

_store: Optional[ArtifactStore] = None
_model: BodyModel = NoWeightsModel("model not loaded yet")
_load_state = {"attempts": 0, "error": None, "loading": True}
_infer_lock = threading.Lock()


class BodyError(Exception):
    """A structured, caller-actionable failure. ``code`` is stable API."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra


def _error_body(code: str, message: str, **extra) -> dict:
    return {"error": {"code": code, "message": message, **extra}}


def _load_model_sync() -> BodyModel:
    model = build_model(WEIGHTS_DIR, VARIANT, SRC_DIR)
    if isinstance(model, NoWeightsModel):
        return model
    model.load()
    return model


async def _load_model_bg() -> None:
    """Load off the request path; retry with backoff before latching a failure."""
    global _model
    loop = asyncio.get_running_loop()
    attempts = max(1, MODEL_LOAD_ATTEMPTS)
    for attempt in range(1, attempts + 1):
        _load_state["attempts"] = attempt
        try:
            _model = await loop.run_in_executor(None, _load_model_sync)
            _load_state["error"] = None if _model.ready else _model.reason
            break
        except Exception as exc:  # noqa: BLE001 - surfaced through readyz
            _load_state["error"] = safe_error(exc, context="model load")
            if attempt < attempts:
                await asyncio.sleep(min(MODEL_LOAD_RETRY_BASE_S * (2 ** (attempt - 1)), MODEL_LOAD_RETRY_CAP_S))
    _load_state["loading"] = False


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _store
    _store = make_store(GCS_BUCKET, OUTPUT_DIR)
    asyncio.create_task(_load_model_bg())
    log.info("service starting, model loading in background (backend=%s)", _store.backend)
    yield


app = FastAPI(title="model-sam3d-body", lifespan=lifespan)


@app.exception_handler(BodyError)
async def _body_error(_: Request, exc: BodyError) -> JSONResponse:
    headers = {"Retry-After": "30"} if exc.status == 503 else None
    return JSONResponse(_error_body(exc.code, exc.message, **exc.extra), status_code=exc.status, headers=headers)


@app.exception_handler(StarletteHTTPException)
async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    codes = {401: "unauthorized", 404: "not_found", 405: "method_not_allowed"}
    return JSONResponse(
        _error_body(codes.get(exc.status_code, "http_error"), str(exc.detail)), status_code=exc.status_code
    )


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(_error_body("invalid_request", "request body must be a JSON object"), status_code=422)


def _require_api_key(authorization: str) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _source_label(src: str) -> str:
    return urlsplit(src).hostname or src[:60]


def _fetch_photo_bytes(url: str) -> bytes:
    label = _source_label(url)
    last_exc: Optional[BaseException] = None
    for attempt in range(1, FETCH_ATTEMPTS + 1):
        try:
            return fetch_remote_bytes(url, timeout=IMAGE_FETCH_TIMEOUT_S, max_bytes=MAX_IMAGE_BYTES)
        except UnsafeUrlError as exc:
            raise BodyError(422, "image_unreachable", f"refused to fetch the photo ({label}): {exc}") from exc
        except httpx.HTTPStatusError as exc:
            raise BodyError(422, "image_unreachable", f"photo source {label} returned HTTP {exc.response.status_code}") from exc
        except httpx.HTTPError as exc:
            last_exc = exc
            if attempt < FETCH_ATTEMPTS:
                time.sleep(min(2**attempt, 5))
        except ValueError as exc:
            raise BodyError(422, "image_unreachable", f"photo source {label} rejected: {exc}") from exc
    raise BodyError(
        422, "image_unreachable",
        f"photo source {label} unreachable after {FETCH_ATTEMPTS} attempts ({type(last_exc).__name__}); check the URL is publicly readable",
    )


def decode_photo(data: bytes) -> tuple[np.ndarray, dict]:
    """Deterministic preprocessing: decode, apply EXIF orientation, RGB, Lanczos
    downscale to at most MAX_PHOTO_SIDE. Returns the array and its geometry."""
    from PIL import Image, ImageOps

    try:
        Image.MAX_IMAGE_PIXELS = MAX_PHOTO_PIXELS
        img = open_caller_image(data)
    except UnsupportedImageError as exc:
        raise BodyError(422, "image_unreadable", "photo is not a readable image (use PNG, JPEG or WebP)") from exc
    exif_size = max(len(img.info.get("exif") or b""), len(img.info.get("Raw profile type exif") or ""))
    if exif_size <= MAX_EXIF_BYTES:
        img = ImageOps.exif_transpose(img)
    img = img.convert("RGB")
    original = {"original_width": img.width, "original_height": img.height}
    if max(img.size) > MAX_PHOTO_SIDE:
        scale = MAX_PHOTO_SIDE / max(img.size)
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    return np.asarray(img), {"width": img.width, "height": img.height, **original}


def _is_oom(exc: BaseException) -> bool:
    return type(exc).__name__ == "OutOfMemoryError" or "out of memory" in str(exc).lower()


def _release_gpu_memory() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except ImportError:
        return


def _select_people(model: BodyModel, rgb: np.ndarray, request: dict) -> tuple[list, list[dict]]:
    """Return (boxes, skipped): the person boxes to reconstruct and the people
    that were found but cannot be reconstructed, each with a reason code."""
    height, width = rgb.shape[:2]
    if request["box"] is not None:
        x0, y0, x1, y1 = request["box"]
        candidates = [((x0 * width, y0 * height, x1 * width, y1 * height), None)]
    else:
        detections = model.detect(rgb)
        if not detections:
            raise BodyError(
                422, "no_person_found",
                "no person was detected in the photo. Send a photo where one person is clearly visible, or pass box to name the person.",
            )
        if request["person_index"] is not None:
            if request["person_index"] >= len(detections):
                raise BodyError(
                    422, "person_index_out_of_range",
                    f"person_index {request['person_index']} but only {len(detections)} person(s) were detected (0-based, left to right)",
                    detected_count=len(detections),
                )
            detections = [detections[request["person_index"]]]
        elif len(detections) > request["max_people"]:
            raise BodyError(
                422, "too_many_people",
                f"{len(detections)} people were detected and max_people is {request['max_people']}. Pass person_index (0 to {len(detections) - 1}, left to right) or box to pick one.",
                detected_count=len(detections),
            )
        candidates = [(d.box, d.score) for d in detections]
    boxes, scores, skipped = [], [], []
    for position, (box, score) in enumerate(candidates):
        problem = image_quality.person_problem(rgb, box)
        if problem:
            skipped.append({"index": position, "bbox": [round(float(v), 2) for v in box], "code": problem[0], "reason": problem[1]})
        else:
            boxes.append(box)
            scores.append(score)
    if not boxes:
        first = skipped[0]
        raise BodyError(422, first["code"], first["reason"], skipped=skipped)
    return list(zip(boxes, scores)), skipped


def run_body(request: dict, request_id: str, store: ArtifactStore, model: BodyModel) -> dict:
    """The whole request, synchronous. Raises BodyError for every caller-facing failure."""
    timing: dict[str, float] = {}
    started = time.perf_counter()
    mark = started

    def lap(name: str) -> None:
        nonlocal mark
        now = time.perf_counter()
        timing[name] = round((now - mark) * 1000, 1)
        mark = now

    if not model.ready:
        raise BodyError(503, "model_unavailable", f"the model is not ready: {model.reason or 'loading'}")

    data = request["image_bytes"] if request["image_bytes"] is not None else _fetch_photo_bytes(request["image_url"])
    lap("fetch")
    rgb, geometry = decode_photo(data)
    problem = image_quality.image_problem(rgb)
    if problem:
        raise BodyError(422, problem[0], problem[1])
    lap("decode")

    try:
        with _infer_lock:
            chosen, skipped = _select_people(model, rgb, request)
            lap("detect")
            results = model.infer(rgb, [box for box, _ in chosen])
            lap("infer")
            peak = model.peak_memory_mb()
    except BodyModelUnavailable as exc:
        raise BodyError(503, "model_unavailable", str(exc)) from exc
    except BodyError:
        raise
    except Exception as exc:  # noqa: BLE001 - classified below
        if _is_oom(exc):
            _release_gpu_memory()
            raise BodyError(503, "out_of_memory", "the GPU ran out of memory on this photo. Retry, or send a smaller photo.") from exc
        raise BodyError(500, "inference_failed", safe_error(exc, context=f"[{request_id}] inference")) from exc
    finally:
        _release_gpu_memory()

    if len(results) != len(chosen):
        raise BodyError(500, "inference_failed", "the model returned a different number of people than were requested")
    people = []
    try:
        for position, (person, (_, score)) in enumerate(zip(results, chosen)):
            person.detection_score = score
            mhr_output.validate_person(person)
            entry = mhr_output.person_to_json(person, position, request["include_keypoints_3d"])
            if request["include_mesh"]:
                name = artifact_name(request_id, position)
                glb = mhr_output.mesh_to_glb(person.vertices, person.faces, f"mhr_person_{position}")
                gcs_uri = store.put(name, glb)
                entry["glb_url"] = f"/v1/results/{name}"
                entry["glb_bytes"] = len(glb)
                if gcs_uri:
                    entry["glb_gcs_url"] = gcs_uri
            people.append(entry)
    except mhr_output.InvalidModelOutput as exc:
        raise BodyError(500, "invalid_model_output", safe_error(exc, context=f"[{request_id}] output validation")) from exc
    lap("mesh")
    timing["total"] = round((time.perf_counter() - started) * 1000, 1)
    return {
        "request_id": request_id,
        "model": "sam3d-body",
        "model_variant": VARIANT,
        "output": "mhr",
        "image": geometry,
        "people": people,
        "skipped": skipped,
        "timing_ms": timing,
        "gpu_peak_memory_mb": peak,
    }


@app.post("/v1/body")
async def body(payload: dict = Body(...), authorization: str = Header(...)) -> dict:
    _require_api_key(authorization)
    if not _model.ready:
        raise BodyError(503, "model_unavailable", f"the model is not ready: {_model.reason or _load_state['error'] or 'loading'}")
    try:
        request = validate_request(payload)
    except RequestRejected as exc:
        raise BodyError(422, "invalid_request", str(exc)) from exc
    request_id = str(uuid.uuid4())
    loop = asyncio.get_running_loop()
    result = await loop.run_in_executor(None, run_body, request, request_id, _store, _model)
    log.info("[%s] done: %d person(s) in %.0f ms", request_id, len(result["people"]), result["timing_ms"]["total"])
    return result


@app.get("/v1/results/{name}")
async def get_result(name: str, authorization: str = Header(...)) -> Response:
    _require_api_key(authorization)
    try:
        validate_artifact_name(name)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="result not found") from exc
    loop = asyncio.get_running_loop()
    data = await loop.run_in_executor(None, _store.get, name)
    if data is None:
        raise HTTPException(status_code=404, detail="result not found")
    return Response(content=data, media_type="model/gltf-binary", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/healthz")
async def healthz() -> dict:
    return {"ok": True, "service": "model-sam3d-body"}


@app.get("/readyz")
async def readyz() -> JSONResponse:
    ready = bool(_model.ready)
    reason = None if ready else (_model.reason or _load_state["error"] or "loading")
    return JSONResponse(
        {
            "ready": ready,
            "model": "sam3d-body",
            "variant": VARIANT,
            "loading": bool(_load_state["loading"]),
            "load_attempts": _load_state["attempts"],
            "reason": reason,
            "output_backend": _store.backend if _store else None,
        },
        status_code=200 if ready else 503,
    )
