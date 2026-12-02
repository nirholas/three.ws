"""Synthetic dataset service: a recipe in, a labeled computer-vision dataset out.

Kubric (Blender Cycles for the render passes, PyBullet for the physics) renders
the recipe's classes from caller GLBs; every label comes from a render pass or
the scene graph. Output is COCO, YOLO and KITTI plus depth, normals, instance
and semantic masks, a FiftyOne-loadable manifest and a report, zipped to GCS.

API contract:
  POST /jobs { recipe, assets: {class or distractor name: https glb url}, photoreal? }
      -> 202 task record (200 with the finished record on a cache hit)
  GET  /jobs/{job_id} -> { job_id, status: queued|running|done|error, stage,
      stages, progress, images_done, files?, summary?, error? }
  GET  /health

A job id is the sha256 of the canonical recipe, the asset map, the photoreal
flag and the worker version, so repeating a recipe returns the finished job at
once. Rendering runs in shards of SHARD_IMAGES images in a Blender child
process; each finished shard is saved to GCS, so an instance that dies
mid-job loses at most one shard and the next request for the same job resumes.

Environment:
  API_KEY        bearer secret (required)
  GCS_BUCKET     output bucket (required)
  MAX_CONCURRENT parallel jobs per instance (default 1; Cycles uses every core)
  SAMPLES        Cycles samples per pixel (default 24, denoised)
  COSMOS_URL, COSMOS_KEY  Cosmos worker base URL and bearer key (photoreal pass)
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from google.cloud import storage
from pydantic import BaseModel

import labels
import dataset_packaging
import photoreal as photoreal_stage
from prep_assets import prepare_all
from recipe_mirror import RecipeError, asset_names, check_recipe
from worker_security import UnsafeUrlError, assert_safe_url, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("synthetic-data")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ["GCS_BUCKET"]
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
SAMPLES = int(os.environ.get("SAMPLES", "24"))
PREFIX = "synthetic"
SHARD_IMAGES = 48
VIEWS_PER_LAYOUT = 4
STALE_SECONDS = 900
STAGES = ["fetching", "rendering", "photoreal", "packaging", "uploading"]

_bucket: Optional[storage.Bucket] = None
_sem: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    _bucket = storage.Client().bucket(GCS_BUCKET)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    log.info("synthetic-data ready: %s", labels.WORKER_VERSION)
    yield


app = FastAPI(title="synthetic-data-service", lifespan=lifespan)


class JobRequest(BaseModel):
    recipe: dict
    assets: dict[str, str]
    photoreal: Optional[bool] = None


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _blob(key: str, rel: str) -> storage.Blob:
    return _bucket.blob(f"{PREFIX}/{key}/{rel}")


def _read_status(key: str) -> Optional[dict]:
    try:
        return json.loads(_blob(key, "status.json").download_as_bytes())
    except Exception as exc:
        if exc.__class__.__name__ != "NotFound":
            log.warning("status read failed for %s: %s", key, type(exc).__name__)
        return None


def _write_status(key: str, record: dict) -> None:
    record = {**record, "updated_at": int(time.time())}
    blob = _blob(key, "status.json")
    blob.cache_control = "no-store"
    blob.upload_from_string(json.dumps(record), content_type="application/json")


def _public_url(key: str, rel: str) -> str:
    return f"https://storage.googleapis.com/{GCS_BUCKET}/{PREFIX}/{key}/{rel}"


def _shards(images: int) -> list[dict]:
    out = []
    for i, start in enumerate(range(0, images, SHARD_IMAGES)):
        out.append({"index": i, "start": start, "count": min(SHARD_IMAGES, images - start)})
    return out


def _render_shard(work: Path, recipe: dict, prepared: dict, shard: dict, rhash: str, on_progress) -> Path:
    outdir = work / "shards" / f"{shard['index']:04d}"
    outdir.mkdir(parents=True, exist_ok=True)
    spec = {
        "recipe": recipe, "assets": prepared, "shard": shard, "outdir": str(outdir),
        "samples": SAMPLES, "views_per_layout": VIEWS_PER_LAYOUT, "recipe_hash": rhash,
    }
    spec_path = work / f"shard-{shard['index']:04d}.json"
    spec_path.write_text(json.dumps(spec))
    proc = subprocess.Popen(
        [sys.executable, "render_job.py", str(spec_path)],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=Path(__file__).parent,
    )
    tail: list[str] = []
    for line in proc.stdout:
        if line.startswith("PROGRESS "):
            on_progress(int(line.split()[1]))
        else:
            tail = (tail + [line.rstrip()])[-25:]
    code = proc.wait()
    if code != 0:
        raise RuntimeError("renderer exited with " + str(code) + ": " + " | ".join(tail[-6:]))
    return outdir


def _shard_blob_name(shard: dict) -> str:
    return f"work/shard-{shard['index']:04d}.tar"


def _stash_shard(key: str, work: Path, shard: dict, outdir: Path) -> None:
    tar_path = work / f"shard-{shard['index']:04d}.tar"
    with tarfile.open(tar_path, "w") as t:
        t.add(outdir, arcname=".")
    _blob(key, _shard_blob_name(shard)).upload_from_filename(str(tar_path))
    tar_path.unlink()


def _restore_shard(key: str, work: Path, shard: dict) -> Optional[Path]:
    blob = _blob(key, _shard_blob_name(shard))
    if not blob.exists():
        return None
    outdir = work / "shards" / f"{shard['index']:04d}"
    outdir.mkdir(parents=True, exist_ok=True)
    tar_path = work / f"restore-{shard['index']}.tar"
    blob.download_to_filename(str(tar_path))
    with tarfile.open(tar_path) as t:
        t.extractall(outdir, filter="data")
    tar_path.unlink()
    return outdir


def _gather(shard_dirs: list[Path], root: Path) -> None:
    """Move every shard's pass images into one dataset tree (file names are global)."""
    for d in shard_dirs:
        for sub in ("images", "depth", "normals", "instance", "semantic"):
            src = d / sub
            if not src.exists():
                continue
            (root / sub).mkdir(parents=True, exist_ok=True)
            for p in src.iterdir():
                shutil.move(str(p), root / sub / p.name)


def _run_job(key: str, req: JobRequest, record: dict) -> None:
    def stage(name: str, **extra) -> None:
        record.update(status="running", stage=name, **extra)
        _write_status(key, record)

    work = Path(tempfile.mkdtemp(prefix="synthetic-"))
    try:
        recipe = req.recipe
        if req.photoreal:
            sensor = recipe["sensor"]
            wanted = [c for c in ("rgb", "depth", "normals", "instance", "semantic") if c in sensor["channels"] or c in ("depth", "instance")]
            recipe = {**recipe, "sensor": {**sensor, "channels": wanted}}
        total = recipe["images"]
        rhash = labels.recipe_hash(recipe)
        stage("fetching")
        prepared = prepare_all(req.assets, work / "assets")
        shards = _shards(total)
        stage("rendering", progress=0.0, images_done=0)
        done_before = 0
        last_write = [0.0]
        shard_dirs: list[Path] = []
        for shard in shards:
            outdir = _restore_shard(key, work, shard)
            if outdir is None:
                def on_progress(n: int, base=done_before) -> None:
                    now = time.time()
                    if now - last_write[0] > 8:
                        last_write[0] = now
                        record.update(images_done=base + n, progress=round((base + n) / total * 0.9, 4))
                        _write_status(key, record)

                outdir = _render_shard(work, recipe, prepared, shard, rhash, on_progress)
                _stash_shard(key, work, shard, outdir)
            shard_dirs.append(outdir)
            done_before += shard["count"]
            record.update(images_done=done_before, progress=round(done_before / total * 0.9, 4))
            _write_status(key, record)

        stage("packaging", progress=0.92)
        root = work / "dataset"
        root.mkdir()
        merged = dataset_packaging.merge_shards(shard_dirs)
        _gather(shard_dirs, root)
        info = {"description": recipe.get("name") or "three.ws synthetic dataset", "version": "1", "recipe_hash": rhash, "date_created": time.strftime("%Y-%m-%d")}
        photo = {"requested": False, "transferred_images": [], "dropped_images": []}
        if req.photoreal:
            stage("photoreal", progress=0.9)
            objects = photoreal_stage.objects_by_image({"categories": recipe["classes"], "annotations": merged["annotations"]})
            photo = photoreal_stage.run_pass(root, [im["id"] for im in merged["images"]], recipe["seed"], lambda i: f"{i:06d}", objects)
        dataset_packaging.write_labels(root, recipe, merged, info)
        dataset_packaging.write_manifest(root, recipe, merged)
        grid = dataset_packaging.preview_grid(root, recipe, merged)
        report = dataset_packaging.build_report(recipe, merged, rhash, {
            "photoreal": photo,
            "engine": {"renderer": "Kubric (Blender Cycles)", "samples": SAMPLES, "denoised": True, "physics": "PyBullet"},
            "assets": {n: {"source": a["source"], "size_m": [round(v, 4) for v in a["size_m"]], "mass_kg": round(a["mass_kg"], 3)} for n, a in prepared.items()},
        })
        (root / "report.json").write_text(json.dumps(report))

        stage("uploading", progress=0.96)
        out = work / "out"
        out.mkdir()
        zip_path = out / "dataset.zip"
        dataset_packaging.zip_dataset(root, zip_path)
        shutil.copy(root / "report.json", out / "report.json")
        shutil.copy(root / "manifest.json", out / "manifest.json")
        shutil.copy(grid, out / "preview_grid.jpg")
        shutil.copy(root / "annotations" / "coco.json", out / "coco.json")
        types = {".zip": "application/zip", ".json": "application/json", ".jpg": "image/jpeg"}
        for p in sorted(out.iterdir()):
            b = _blob(key, p.name)
            b.cache_control = "public, max-age=31536000, immutable"
            b.upload_from_filename(str(p), content_type=types.get(p.suffix, "application/octet-stream"))
        for s in shards:
            _blob(key, _shard_blob_name(s)).delete()
        files = {
            "zip": _public_url(key, "dataset.zip"),
            "report": _public_url(key, "report.json"),
            "coco": _public_url(key, "coco.json"),
            "manifest": _public_url(key, "manifest.json"),
            "preview_grid": _public_url(key, "preview_grid.jpg"),
        }
        summary = {
            "images": report["counts"]["images"],
            "annotations": report["counts"]["annotations"],
            "class_histogram": report["class_histogram"],
            "diversity": report["diversity"],
            "recipe_hash": rhash,
            "zip_bytes": zip_path.stat().st_size,
            "seconds": int(time.time() - record["created_at"]),
        }
        record.update(status="done", stage="done", progress=1.0, images_done=report["counts"]["images"], files=files, summary=summary)
        _write_status(key, record)
        log.info("job %s done: %s images in %ss", key, summary["images"], summary["seconds"])
    except (UnsafeUrlError, RecipeError, ValueError) as exc:
        record.update(status="error", error=str(exc)[:500])
        _write_status(key, record)
    except Exception as exc:
        record.update(status="error", error=safe_error(exc, context=f"synthetic job {key}"))
        _write_status(key, record)
    finally:
        shutil.rmtree(work, ignore_errors=True)


async def _guarded(key: str, req: JobRequest, record: dict) -> None:
    async with _sem:
        await asyncio.to_thread(_run_job, key, req, record)


@app.post("/jobs", status_code=202)
async def create_job(req: JobRequest, background: BackgroundTasks, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    try:
        recipe = check_recipe(req.recipe)
    except RecipeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    wanted = asset_names(recipe)
    if set(req.assets) != wanted:
        raise HTTPException(status_code=422, detail="assets must hold exactly one glb url per recipe class and distractor asset")
    try:
        for url in req.assets.values():
            assert_safe_url(url)
    except UnsafeUrlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    wants_photoreal = bool(req.photoreal or recipe.get("photoreal"))
    if wants_photoreal and not photoreal_stage.configured():
        raise HTTPException(status_code=503, detail="photoreal transfer is not configured on this worker (needs COSMOS_URL, COSMOS_KEY and SAM2_CHECKPOINT)")
    key = labels.task_key(recipe, req.assets, wants_photoreal)
    existing = await asyncio.to_thread(_read_status, key)
    if existing:
        age = time.time() - existing.get("updated_at", 0)
        if existing.get("status") == "done":
            return JSONResponse(existing, status_code=200)
        if existing.get("status") in ("queued", "running") and age < STALE_SECONDS:
            return JSONResponse(existing, status_code=202)
    record = {
        "job_id": key, "status": "queued", "stage": "queued", "stages": STAGES, "progress": 0.0,
        "images_done": 0, "worker": labels.WORKER_VERSION, "created_at": int(time.time()),
        "images": recipe["images"],
    }
    await asyncio.to_thread(_write_status, key, record)
    background.add_task(_guarded, key, JobRequest(recipe=recipe, assets=req.assets, photoreal=wants_photoreal), record)
    return record


@app.get("/jobs/{job_id}")
async def get_job(job_id: str, authorization: Optional[str] = Header(None)) -> dict:
    _auth(authorization)
    if not job_id.isalnum() or len(job_id) > 64:
        raise HTTPException(status_code=400, detail="invalid job id")
    record = await asyncio.to_thread(_read_status, job_id)
    if record is None:
        raise HTTPException(status_code=404, detail="job not found")
    return record


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "service": "synthetic-data", "worker": labels.WORKER_VERSION}
