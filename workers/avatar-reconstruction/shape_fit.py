"""
Identity shape fit: the person's own head and body shape on the MHR template.

Reconstruction onto the MHR template used to start every job from the same mean
head and body and move only the face landmarks and a bounded displacement field.
SAM 3D Body (workers/model-sam3d-body) predicts MHR's identity parameters from a
photo, so this phase applies them first and the landmark morph and dense fit then
start from the person's own skull, jaw width, face length and (when a photo shows
the whole body) proportions.

Phase order inside face_pipeline.process, only when RECON_TEMPLATE=mhr:

    load template -> shape fit (this module) -> landmark morph -> dense fit -> texture

Contract: `fit` never raises and never fails a job. Any failure (worker unset,
timeout, no person, a 503 because the weights are not loaded, a malformed reply)
returns the template untouched and a report whose `skipped` says why, so the
pipeline continues on the template shape exactly as it did before this phase
existed. The report lands in the job record as `shape_fit`.

What is applied, and what is not:

  head identity (components 20-39)   aggregated over every usable photo, weighted
                                     by detection confidence and face frontality,
                                     median-absolute-deviation outliers dropped.
  body and hands (0-19, 40-44)       only from photos that show a whole, uncropped
                                     standing body. Otherwise the body_type preset
                                     stays. A body is never invented from a headshot.

Every component is clamped to +-IDENTITY_CLAMP standard deviations (or the
template's `reconstruction.mhr.identityRange` when it declares one) so a bad
prediction cannot deform the body. Vertices are shifted by the difference between
the shaped and the mean MHR mesh (mhr_shape, no 696 MB model needed), the feet are
put back on the floor, and the skeleton is re-solved with glb_ops's joint writer,
the same one bake_body_type uses, so clips and garments still bind. Vertex count
and order never change, so skin weights and all 52 ARKit and 15 viseme targets
stay valid.

Privacy: the parameters are biometric data derived from the user's photos. They
live only in the job result (the user's own record, same retention as the
photos) and are never logged; log lines carry counts, codes and latencies only.

Environment:

  SAM3D_BODY_URL          base URL of the SAM 3D Body worker. Unset disables the phase.
  SAM3D_BODY_API_KEY      bearer token for it; falls back to API_KEY (the shared secret).
  SAM3D_BODY_TIMEOUT_S    per-request timeout, default 60.
  SAM3D_BODY_RETRIES      extra attempts on a transient failure, default 1.
  SAM3D_BODY_DEADLINE_S   wall-clock budget for the whole phase, default 150.
  SAM3D_BODY_CONCURRENCY  photos in flight at once, default 3.

The timeout, retry and deadline defaults are provisional until the first live run:
every report carries `latency_ms`, which is what they are to be tuned from.
"""

from __future__ import annotations

import base64
import copy
import io
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from typing import Callable, Optional, Sequence

import httpx
import numpy as np
from PIL import Image

import glb_ops
import mhr_shape

log = logging.getLogger("shape_fit")

IDENTITY_PARAMS = mhr_shape.IDENTITY_PARAMS
HEAD_IDS = np.arange(20, 40)
BODY_IDS = np.concatenate([np.arange(0, 20), np.arange(40, 45)])

# Standard deviations. MHR identity components are PCA scores with unit variance,
# so +-3 covers 99.7% of people; past it a value is a bad prediction, not a person.
IDENTITY_CLAMP = 3.0

# A component is an outlier when it sits further than OUTLIER_SIGMAS robust
# standard deviations (1.4826 * MAD) from the median of the photos. MAD_FLOOR keeps
# the threshold from collapsing to zero when the photos agree almost exactly.
OUTLIER_SIGMAS = 3.5
MAD_FLOOR = 0.1

# A photo whose face MediaPipe cannot find has unknown frontality. It still carries
# SAM's view of the head, so it counts, at a quarter of a frontal photo's weight.
UNKNOWN_FRONTALITY = 0.25
MIN_PHOTO_WEIGHT = 0.05

# "Full body" gates, on SAM's own detection: a confident detection whose box is a
# tall standing figure covering most of the frame without touching its top or
# bottom edge (a box clipped by the frame means a cropped person).
FULL_BODY_MIN_SCORE = 0.8
FULL_BODY_MIN_HEIGHT_FRACTION = 0.6
FULL_BODY_MIN_ASPECT = 1.5
FULL_BODY_EDGE_MARGIN = 0.01

SEND_MAX_SIDE = 1600
SEND_JPEG_QUALITY = 92

Frontality = Callable[[Image.Image], Optional[float]]


# ── configuration ───────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Config:
    url: str
    api_key: str
    timeout_s: float = 60.0
    retries: int = 1
    deadline_s: float = 150.0
    concurrency: int = 3
    retry_after_cap_s: float = 15.0


def config_from_env() -> Optional[Config]:
    url = (os.environ.get("SAM3D_BODY_URL") or "").strip().rstrip("/")
    if not url:
        return None
    key = os.environ.get("SAM3D_BODY_API_KEY") or os.environ.get("API_KEY") or ""
    return Config(
        url=url,
        api_key=key,
        timeout_s=float(os.environ.get("SAM3D_BODY_TIMEOUT_S", "60")),
        retries=max(0, int(os.environ.get("SAM3D_BODY_RETRIES", "1"))),
        deadline_s=float(os.environ.get("SAM3D_BODY_DEADLINE_S", "150")),
        concurrency=max(1, int(os.environ.get("SAM3D_BODY_CONCURRENCY", "3"))),
    )


def enabled(template_key: str) -> bool:
    """The phase runs on the MHR template only."""
    return template_key == "mhr"


# ── worker client ───────────────────────────────────────────────────────────────

class WorkerError(Exception):
    """One photo could not be turned into a body estimate. `code` is the worker's
    error code, or `timeout` / `transport` / `deadline` / `invalid_response`."""

    def __init__(self, code: str, message: str = ""):
        super().__init__(f"{code}: {message}" if message else code)
        self.code = code


def encode_photo(img: Image.Image) -> str:
    rgb = img.convert("RGB")
    rgb.thumbnail((SEND_MAX_SIDE, SEND_MAX_SIDE))
    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=SEND_JPEG_QUALITY)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _error_code(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        return str((body.get("error") or {}).get("code") or f"http_{resp.status_code}")
    except ValueError:
        return f"http_{resp.status_code}"


def _retry_delay(resp: httpx.Response, cfg: Config, attempt: int) -> float:
    try:
        header = float(resp.headers.get("Retry-After", ""))
    except ValueError:
        header = 0.0
    return min(cfg.retry_after_cap_s, max(header, 1.5 * (attempt + 1)))


def request_body(
    client: httpx.Client,
    cfg: Config,
    photo_b64: str,
    deadline: float,
    sleep: Callable[[float], None] = time.sleep,
) -> dict:
    """POST one photo to /v1/body and return the parsed response. Retries only what
    can succeed on a second try (timeouts, transport errors, 429, 502, 504, and a
    503 that is not a missing model); a 4xx about the photo is final."""
    payload = {"image_base64": photo_b64, "max_people": 8, "include_mesh": False}
    headers = {"Authorization": f"Bearer {cfg.api_key}"}
    attempt = 0
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 1.0:
            raise WorkerError("deadline", "wall-clock budget exhausted")
        try:
            resp = client.post(f"{cfg.url}/v1/body", json=payload, headers=headers,
                               timeout=min(cfg.timeout_s, remaining))
        except httpx.TimeoutException as exc:
            code, resp = "timeout", None
            failure = WorkerError(code, f"no answer within {cfg.timeout_s:.0f}s")
            failure.__cause__ = exc
        except httpx.HTTPError as exc:
            code, resp = "transport", None
            failure = WorkerError(code, type(exc).__name__)
            failure.__cause__ = exc
        else:
            if resp.status_code == 200:
                try:
                    return resp.json()
                except ValueError as exc:
                    raise WorkerError("invalid_response", "not JSON") from exc
            code = _error_code(resp)
            failure = WorkerError(code, f"HTTP {resp.status_code}")
            # model_unavailable is final: Cloud Run holds a request while the
            # worker's startup probe (/readyz) is red, so a 503 with that code
            # means the weights are missing, and waiting would only add the
            # Retry-After to every job. out_of_memory is retried.
            transient = resp.status_code in (429, 502, 504) or (
                resp.status_code == 503 and code != "model_unavailable"
            )

        if resp is not None and not transient:
            raise failure
        if attempt >= cfg.retries:
            raise failure
        wait = _retry_delay(resp, cfg, attempt) if resp is not None else 1.0 + attempt
        if deadline - time.monotonic() <= wait + 1.0:
            raise failure
        attempt += 1
        sleep(wait)


# ── reading a response ──────────────────────────────────────────────────────────

@dataclass
class Observation:
    """One photo's body estimate, ready to aggregate."""

    shape: np.ndarray  # (45,)
    weight: float
    full_body: bool
    index: int = 0


def is_full_body(person: dict, image: dict) -> bool:
    """A confident, uncropped, standing whole-body detection (see the constants)."""
    box = person.get("bbox")
    width, height = image.get("width"), image.get("height")
    score = person.get("detection_score")
    if not box or not width or not height or score is None or float(score) < FULL_BODY_MIN_SCORE:
        return False
    x0, y0, x1, y1 = (float(v) for v in box)
    box_w, box_h = x1 - x0, y1 - y0
    if box_w <= 0 or box_h <= 0:
        return False
    return (
        box_h / height >= FULL_BODY_MIN_HEIGHT_FRACTION
        and box_h / box_w >= FULL_BODY_MIN_ASPECT
        and y0 > height * FULL_BODY_EDGE_MARGIN
        and y1 < height * (1.0 - FULL_BODY_EDGE_MARGIN)
    )


def pick_person(response: dict) -> tuple[dict, dict]:
    """The subject of a photo: the person with the largest box (the selfie taker or
    the figure the user means), and the response's image geometry."""
    people = response.get("people")
    image = response.get("image")
    if not isinstance(people, list) or not people or not isinstance(image, dict):
        raise WorkerError("invalid_response", "no people in the response")

    def area(p: dict) -> float:
        try:
            x0, y0, x1, y1 = (float(v) for v in p["bbox"])
            return max(0.0, x1 - x0) * max(0.0, y1 - y0)
        except (KeyError, TypeError, ValueError):
            return 0.0

    return max(people, key=area), image


def observation_from_response(response: dict, frontality: Optional[float], index: int = 0) -> Observation:
    person, image = pick_person(response)
    try:
        shape = np.asarray(person["shape"], dtype=np.float64)
    except (KeyError, TypeError, ValueError) as exc:
        raise WorkerError("invalid_response", "shape missing or not numeric") from exc
    if shape.shape != (IDENTITY_PARAMS,) or not np.isfinite(shape).all():
        raise WorkerError("invalid_response", f"shape is not {IDENTITY_PARAMS} finite numbers")
    score = person.get("detection_score")
    confidence = 1.0 if score is None else min(1.0, max(0.0, float(score)))
    face = UNKNOWN_FRONTALITY if frontality is None else min(1.0, max(0.0, frontality))
    return Observation(shape=shape, weight=confidence * face, full_body=is_full_body(person, image), index=index)


# ── aggregation ─────────────────────────────────────────────────────────────────

def robust_weighted_mean(values: np.ndarray, weights: np.ndarray) -> tuple[np.ndarray, int]:
    """
    Per-component weighted mean of `values` (n, k) after dropping outliers, and the
    number of (photo, component) cells dropped.

    A cell is an outlier when it is further than OUTLIER_SIGMAS * 1.4826 * max(MAD,
    MAD_FLOOR) from the component's median. With fewer than three photos there is
    no majority to be an outlier against, so nothing is dropped. When every cell of
    a component is dropped the median is used.
    """
    n, k = values.shape
    if n == 1:
        return values[0].copy(), 0
    median = np.median(values, axis=0)
    keep = np.ones((n, k), dtype=bool)
    if n >= 3:
        mad = np.median(np.abs(values - median), axis=0)
        limit = OUTLIER_SIGMAS * 1.4826 * np.maximum(mad, MAD_FLOOR)
        keep = np.abs(values - median) <= limit
    w = weights[:, None] * keep
    total = w.sum(axis=0)
    mean = np.where(total > 0, (values * w).sum(axis=0) / np.where(total > 0, total, 1.0), median)
    return mean, int((~keep).sum())


@dataclass
class Aggregate:
    identity: np.ndarray  # (45,), body components zero unless body_applied
    head_photos: int
    body_photos: int
    body_applied: bool
    rejected_cells: int
    confidence: float


def aggregate(observations: Sequence[Observation]) -> Aggregate:
    """Head components from every photo; body and hand components only from
    full-body photos. Confidence is the mean photo weight, 0 to 1."""
    usable = [o for o in observations if o.weight >= MIN_PHOTO_WEIGHT]
    if not usable:
        raise WorkerError("no_usable_photo", "every photo was too low confidence or off-axis")
    identity = np.zeros(IDENTITY_PARAMS)
    values = np.stack([o.shape for o in usable])
    weights = np.array([o.weight for o in usable])
    head, rejected = robust_weighted_mean(values[:, HEAD_IDS], weights)
    identity[HEAD_IDS] = head
    full = [o for o in usable if o.full_body]
    if full:
        body, body_rejected = robust_weighted_mean(
            np.stack([o.shape[BODY_IDS] for o in full]), np.array([o.weight for o in full])
        )
        identity[BODY_IDS] = body
        rejected += body_rejected
    return Aggregate(
        identity=identity,
        head_photos=len(usable),
        body_photos=len(full),
        body_applied=bool(full),
        rejected_cells=rejected,
        confidence=float(weights.mean()),
    )


# ── applying the shape ──────────────────────────────────────────────────────────

@lru_cache(maxsize=1)
def _shape_model() -> mhr_shape.MhrShape:
    return mhr_shape.load()


def identity_limit(info: dict) -> float:
    declared = (info.get("mhr") or {}).get("identityRange")
    if isinstance(declared, (int, float)) and declared > 0:
        return float(declared)
    return IDENTITY_CLAMP


def _joint_world(glb) -> dict[int, np.ndarray]:
    skin = glb.skins[0]
    ibm = glb_ops._read_accessor(glb, glb.binary_blob(), skin.inverseBindMatrices)
    ibm = ibm.reshape(len(skin.joints), 4, 4).astype(np.float64)
    return {j: -ibm[k, 3, :3] for k, j in enumerate(skin.joints)}


def _joint_displacements(glb, blob: bytes, deltas: dict[str, np.ndarray]) -> dict[int, np.ndarray]:
    """Each joint moves by the skin-weighted mean displacement of the vertices it
    drives; a joint that drives none (an end bone) follows its parent."""
    skin = glb.skins[0]
    count = len(skin.joints)
    num = np.zeros((count, 3))
    den = np.zeros(count)
    for mesh in glb.meshes:
        delta = deltas.get(mesh.name)
        prim = mesh.primitives[0]
        if delta is None or prim.attributes.JOINTS_0 is None:
            continue
        joints = glb_ops._read_accessor(glb, blob, prim.attributes.JOINTS_0).astype(np.int64)
        weights = glb_ops._read_accessor(glb, blob, prim.attributes.WEIGHTS_0).astype(np.float64)
        for slot in range(joints.shape[1]):
            np.add.at(num, joints[:, slot], weights[:, slot, None] * delta)
            np.add.at(den, joints[:, slot], weights[:, slot])
    parent_of = {c: i for i, node in enumerate(glb.nodes) for c in (node.children or [])}
    index_of = {j: k for k, j in enumerate(skin.joints)}
    resolved: dict[int, np.ndarray] = {}

    def displacement(j: int) -> np.ndarray:
        if j in resolved:
            return resolved[j]
        k = index_of[j]
        if den[k] > 1e-9:
            value = num[k] / den[k]
        else:
            parent = parent_of.get(j)
            value = displacement(parent) if parent in index_of else np.zeros(3)
        resolved[j] = value
        return value

    return {j: displacement(j) for j in skin.joints}


def apply_identity(glb, identity: np.ndarray, *, body: bool) -> dict:
    """
    Shape `glb` (an MHR template, already baked for its body_type) in place by
    `identity` and return a summary. Raises ValueError when the GLB is not the MHR
    template. Callers that must not leave a half-changed GLB on failure apply to a
    copy (`fit` does).
    """
    info = glb_ops.template_info(glb)
    if "mhr" not in info:
        raise ValueError("the template carries no MHR identity data")
    model = _shape_model()
    limit = identity_limit(info)
    wanted = np.zeros(IDENTITY_PARAMS)
    wanted[HEAD_IDS] = identity[HEAD_IDS]
    if body:
        wanted[BODY_IDS] = identity[BODY_IDS]
    shaped = np.clip(wanted, -limit, limit)
    clamped = int((shaped != wanted).sum())

    blob = bytearray(glb.binary_blob())
    zero = np.zeros(IDENTITY_PARAMS)
    current: dict[str, np.ndarray] = {}
    deltas: dict[str, np.ndarray] = {}
    for name in mhr_shape.SKIN_PARTS + mhr_shape.GENERATED_PARTS:
        prim = glb_ops._mesh_prim(glb, name)
        if prim is None:
            raise ValueError(f"template has no {name} mesh")
        current[name], _ = glb_ops._prim_geometry(glb, bytes(blob), prim)
        deltas[name] = mhr_shape.part_positions(model, shaped, name) - mhr_shape.part_positions(model, zero, name)
        if deltas[name].shape != current[name].shape:
            raise ValueError(f"{name}: sidecar has {deltas[name].shape[0]} vertices, template {current[name].shape[0]}")

    lift = 0.0
    if body:
        # The feet stay on the floor: a taller or shorter body is lifted or lowered
        # as a whole, the way bake_body_type keeps its offsetY.
        lift = float(current["Body"][:, 1].min() - (current["Body"] + deltas["Body"])[:, 1].min())
    for name in deltas:
        deltas[name] = deltas[name] + np.array([0.0, lift, 0.0])

    joint_shift = {}
    if glb.skins:
        world = _joint_world(glb)
        shift = _joint_displacements(glb, bytes(blob), deltas)
        joint_shift = {j: shift[j] for j in shift}
        glb_ops.write_joint_world_positions(glb, blob, {j: world[j] + shift[j] for j in world})
    glb_ops.write_mesh_positions(glb, blob, {name: current[name] + deltas[name] for name in deltas})
    glb.set_binary_blob(bytes(blob))

    moved = np.linalg.norm(np.concatenate([deltas[n] for n in mhr_shape.SKIN_PARTS]), axis=1)
    return {
        "parameters": [round(float(v), 4) for v in shaped],
        "clamped": clamped,
        "max_displacement_mm": round(float(moved.max()) * 1000.0, 2),
        "max_joint_shift_mm": round(float(max((np.linalg.norm(v) for v in joint_shift.values()), default=0.0)) * 1000.0, 2),
        "floor_lift_mm": round(lift * 1000.0, 2),
    }


# ── the phase ───────────────────────────────────────────────────────────────────

def _skipped(reason: str, started: float, **extra) -> dict:
    return {"applied": False, "skipped": reason, "latency_ms": round((time.monotonic() - started) * 1000.0, 1), **extra}


def collect(
    images: Sequence[Image.Image],
    cfg: Config,
    frontality: Frontality,
    client: httpx.Client,
    deadline: float,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[list[Observation], list[dict]]:
    """Ask the worker about every photo concurrently. Returns the usable
    observations and one status entry per photo (never the parameters)."""

    def one(index: int) -> tuple[Optional[Observation], dict]:
        status = {"photo": index}
        try:
            face = frontality(images[index])
        except Exception as exc:  # noqa: BLE001 - frontality is a weight, not a gate
            log.warning("photo %d frontality unavailable (%s)", index, type(exc).__name__)
            face = None
        try:
            response = request_body(client, cfg, encode_photo(images[index]), deadline, sleep)
            obs = observation_from_response(response, face, index)
        except WorkerError as exc:
            status.update(status=exc.code)
            return None, status
        status.update(status="ok", weight=round(obs.weight, 3), full_body=obs.full_body)
        return obs, status

    with ThreadPoolExecutor(max_workers=min(len(images), cfg.concurrency)) as pool:
        results = list(pool.map(one, range(len(images))))
    return [o for o, _ in results if o is not None], [s for _, s in results]


def fit(
    glb,
    images: Sequence[Image.Image],
    *,
    template_key: str,
    frontality: Frontality,
    cfg: Optional[Config] = None,
    client: Optional[httpx.Client] = None,
):
    """
    Run the shape phase. Returns `(glb, report)`: the shaped GLB (a new object, the
    input is not touched) and a report with `applied: true`, or the input GLB and a
    report with `applied: false` and `skipped` naming the reason. Never raises.
    """
    started = time.monotonic()
    try:
        cfg = cfg or config_from_env()
        if cfg is None:
            return glb, _skipped("SAM3D_BODY_URL is not set", started)
        if not images:
            return glb, _skipped("no photos", started)
        own_client = client is None
        client = client or httpx.Client()
        try:
            observations, photos = collect(images, cfg, frontality, client, started + cfg.deadline_s)
        finally:
            if own_client:
                client.close()
        if not observations:
            codes = sorted({p["status"] for p in photos})
            return glb, _skipped(f"worker gave no usable estimate ({', '.join(codes)})", started, photos=photos)

        agg = aggregate(observations)
        work = copy.deepcopy(glb)
        summary = apply_identity(work, agg.identity, body=agg.body_applied)
        latency = round((time.monotonic() - started) * 1000.0, 1)
        log.info("shape fit applied: %d head photos, %d body photos, %d clamped, %.0f ms",
                 agg.head_photos, agg.body_photos, summary["clamped"], latency)
        return work, {
            "applied": True,
            "confidence": round(agg.confidence, 3),
            "head_photos": agg.head_photos,
            "body_photos": agg.body_photos,
            "body_applied": agg.body_applied,
            "rejected_outlier_cells": agg.rejected_cells,
            "photos": photos,
            "latency_ms": latency,
            **summary,
        }
    except WorkerError as exc:
        return glb, _skipped(str(exc), started)
    except Exception as exc:  # noqa: BLE001 - the shape phase must never fail a job
        log.warning("shape fit failed (%s), keeping the template shape", type(exc).__name__)
        return glb, _skipped(f"internal error: {type(exc).__name__}", started)
