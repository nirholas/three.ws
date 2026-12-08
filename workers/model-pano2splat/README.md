# model-pano2splat

GPU worker that turns 360 capture (raw Insta360 .insv/.insp or ready equirect video or photos) into a Gaussian splat.

Stages, each a Python package with its own README and a CLI run by `pipeline.py`:

- [pano_stitch/](pano_stitch/README.md): raw Insta360 files to level equirect video or photo (`python -m pano_stitch`).
- [pano_sfm/](pano_sfm): structure from motion on equirect frames.
- [splat_train/](splat_train): Gaussian splat training.

Service shell: `main.py` (HTTP entry), `health.py`, `stages.py`, `results.py`, `source_fetch.py`, `worker_security.py`. One GPU image is built by `Dockerfile` through `cloudbuild.yaml`; `cloudbuild.verify.yaml` and `verify.py` prove it. Per-stage Python pins live in `requirements.d/`, test footage manifest in `fixtures/MANIFEST.md`, tests in `tests/`.

## Service API (contract C1)

`POST /infer` (bearer `API_KEY`) queues a task and returns `{task_id}`. `GET /tasks/{id}` returns status, progress, stage, queue position and, when done, signed result URLs (7-day V4). `DELETE /tasks/{id}` cancels (the stage's whole process group is terminated). `GET /health` reports GPU, COLMAP, gsplat, ffmpeg NVENC and per-stage import status. Source URLs are fetched SSRF-safe with magic-byte sniffing per `source_kind`. One task runs at a time; up to `MAX_QUEUE` (8) wait, then 429 `busy`. Task manifests persist at `gs://$RESULT_BUCKET/<task_id>/task.json`, so a restarted instance reports `worker_lost` instead of losing the task.

Any instance can answer for any task. `GET` on an instance that does not hold the task reads its manifest (refreshed every 30 s while it runs; one older than 90 s means its instance is gone, reported as `worker_lost`). `DELETE` on such an instance leaves `<task_id>/cancel.json` for an active task and answers `{"status":"cancelled"}`; the owning instance checks for that marker every 5 s and kills the stage's process group. A finished task answers with its own status. A final state is written to the manifest before it is shown, so a caller that saw `succeeded` never reads `running` from another instance afterwards.

Stage wall-clock limits (a hung stage cannot hold the GPU): `pano_stitch` 3 h, `pano_sfm` 3 h, `splat_train` 4 h, each overridable with `STAGE_TIMEOUT_<MODULE>_S`.

Env:

| Var | Used by | Meaning |
|---|---|---|
| `API_KEY` | service | bearer secret (Secret Manager `avatar-reconstruction-key`, shared by the reconstruction workers) |
| `RESULT_BUCKET` | service, verify | output bucket, default `three-ws-pano-captures` (30-day lifecycle) |
| `FIXTURE_BUCKET` | verify | fixture bucket, default `three-ws-capture-fixtures` |
| `VERIFY_QUALITY`, `VERIFY_ONLY`, `VERIFY_RUN_ID` | verify | preset, comma-separated fixture ids, report folder (default `verify-<date>`) |
| `MAX_SOURCE_BYTES`, `MAX_QUEUE` | service | download cap (8 GiB) and queue length (8) |
| `SIGNING_SA` | service | override the account that signs URLs |
| `STAGE_TIMEOUT_<MODULE>_S`, `STAGE_VENVS_DIR` | service, verify | stage limits; stage venvs (default `/opt/stages`) |
| `STORE_DIR`, `WORK_DIR` | service | local store for offline runs and tests; scratch space |

Signing needs `roles/iam.serviceAccountTokenCreator` on the runtime service account over itself.

Tests: `python -m pytest tests/test_service.py tests/test_image_build.py` with `requirements.txt` and `pytest` installed (the stage suites need their own `requirements.d/` pins). The service tests drive the real orchestration against tiny executables that speak the C1 CLI contract (`tests/fake_stages.py`).

## Image

Three stages: COLMAP 4.2.1 compiled with CUDA (cached as `colmap-build:cache`), a Python build stage, and a CUDA runtime. Each `requirements.d/<stage>.txt` gets its own venv in `/opt/stages/<stage>` because the stage pins conflict (numpy 1 vs 2, opencv 4 vs 5); torch comes from `/opt/venv` through a `.pth`. gsplat 1.5.3 is compiled in the build stage (no cp312 wheel). Measured: 7.84 GB compressed (`sha256:42010f45...`, the first verified build). `/tmp` is RAM-backed on Cloud Run, so `WORK_DIR` must be an in-memory-sized volume or the instance memory must cover the working set.

## Rebuild and verify (one command)

```
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit workers/model-pano2splat \
  --config workers/model-pano2splat/cloudbuild.verify.yaml --region us-central1 \
  --project aerial-vehicle-466722-p5 [--substitutions _JOB_REGION=europe-west4,_ONLY=<ids>,_QUALITY=preview]
```

It builds and pushes the image, updates the GPU Cloud Run Job `pano2splat-verify` and runs `verify.py` over every `verify: true` entry of `gs://three-ws-capture-fixtures/insta360/MANIFEST.json`. The report lands in `gs://three-ws-pano-captures/verify-<date>/verify-report.json`. L4 quota is 8 in europe-west1, europe-west4 and asia-southeast1 (3 in us-central1).

## Deploy command (order 347 runs it)

```
gcloud run deploy model-pano2splat --project aerial-vehicle-466722-p5 --region europe-west1 \
  --image us-central1-docker.pkg.dev/aerial-vehicle-466722-p5/model-pano2splat/server@<verified digest> \
  --service-account three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com \
  --gpu 1 --gpu-type nvidia-l4 --no-gpu-zonal-redundancy --cpu 8 --memory 32Gi --no-cpu-throttling \
  --concurrency 8 --min-instances 0 --max-instances 8 --timeout 3600 \
  --set-secrets API_KEY=avatar-reconstruction-key:latest --update-env-vars RESULT_BUCKET=three-ws-pano-captures
```

Concurrency is 8 on purpose: polls must be served while a task runs, and the in-process queue serialises the GPU work. More than one instance is safe (polls and cancels work across instances, see above), but each instance trains alone, so `--max-instances` is the number of captures that run at once and is bounded by the region's L4 quota. `npm run ship:insta360` deploys with max 1; raise it once the queue is the bottleneck.

## Cost per minute of footage

The instance bills about $0.000395/s ($1.42/hour: one L4, 8 vCPU, 32 GiB at list price, see [docs/ops/insta360-ship.md](../../docs/ops/insta360-ship.md#cost-per-capture)). From the stage proofs on one L4:

| Stage | Measured | Per minute of footage |
|---|---|---|
| `pano_sfm` at 7680x3840, 8 views | 874 s for 102 frames (Hof X6), 1,309 s for 150 frames (Norah Head X5): about 8.7 s a frame | preview (60 frames) 520 s; standard (120 frames) 1,040 s |
| `splat_train`, 7000 iterations | 1,643 s training on 240 images at 1600 px (Mip-NeRF 360 counter) | fixed per capture, not per minute |
| `pano_stitch`, raw `.insv` only | 21 s for 5.3 s of X3 footage at 1920 wide | stitches only the frames SfM samples |

So a one-minute stitched clip at `preview` is about 2,200 s of L4 time, $0.87, plus the cold start. The end-to-end numbers per fixture, the 30000-iteration `standard` training time and the cold start come from the verify report of the image that ships; record them here from `gs://three-ws-pano-captures/verify-<date>/verify-report.json`.
