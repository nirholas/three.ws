# Avatar Reconstruction Service

FastAPI service on Cloud Run that turns 1-6 selfie photos into a rigged,
animation-ready GLB avatar and stores it in Cloud Storage. Same external contract
the three.ws backend (`api/_providers/gcp.js`, `reconstruct` mode) already speaks:
`POST /reconstruct` → `GET /jobs/:id`.

**CPU-only, no GPU.** It ran on an NVIDIA L4 until 2026-07-27. Measurement that
retired it, and the reason not to re-add one, are in
[`cloudbuild.yaml`](cloudbuild.yaml); the short version is that the CUDA provider
never engaged, so the GPU bought nothing and its slot was worth more to the rest
of the fleet. Production runs at 8 vCPU / 16 GiB, `--no-cpu-throttling`, one warm
instance. A job takes about 5 s end to end.

## Pipeline

The avatar is built on a fixed-topology Wolf3D/RPM template head+body that ships
pre-rigged with a humanoid skeleton and **52 ARKit blendshapes + 15 visemes**
(the same architecture Avaturn uses: fit a person onto a rigged template, don't
generate an arbitrary mesh). Three stages, all commercial-clean:

1. **Face texture transfer** (`face_pipeline.py`) - MediaPipe FaceLandmarker →
   TPS-warp the selfie into the template's skin UV → composite over the face
   oval → sample and tint skin / hair / eye colour. Landmarks come from the
   MediaPipe Tasks API (478 points, 468 mesh + iris). When the face is too small
   for FaceLandmarker's own detector (full-body renders, distant selfies), the
   full-range BlazeFace detector finds it, first on the whole image and then on
   overlapping tiles at half, a third and a quarter of the short side, and the
   landmarks are re-run on an upscaled crop around it.
2. **Face geometry morph** (`face_geometry.py`) - recover the person's actual 3D
   face shape (width, jaw, nose projection, brow, cheekbones) from the same 468
   MediaPipe landmarks and reshape the template head to match, so the avatar
   reads as *that person* instead of their texture on a generic head.
   Umeyama-aligns the landmarks to MediaPipe's neutral canonical face, carries
   the identity residual onto the head's corresponding vertices (precomputed
   nearest-vertex map), and interpolates it across the head with a thin-plate
   spline that passes through the control points, under a Gaussian mask that
   fades the field to zero off the face. Vertex count/order are preserved, so
   `glb_ops.set_head_geometry` writes it back **without disturbing skinning or
   any blendshape**. The `strength` / `max_displacement_frac` defaults are set by
   an ISE sweep over the reference set: see [`eval/`](eval/README.md).
3. **Projective texturing** (`face_projection.py`) - the face-oval warp only
   reaches about 10% of the head's texels. This solves a weak-perspective camera
   from the landmarks and paints the photo onto the ears, jawline, forehead and
   neck as well, lifting photographic coverage to roughly 37% (the figure the
   live service logs per job).

On the MHR template only, an optional **shape fit** phase runs before stage 2 and
starts the morph from the person's own head and body shape (see
[Identity shape fit](#identity-shape-fit-mhr-template-only)).

`precompute_uv.py` builds `face_uv_map.json` at image-build time: the canonical
face model, the landmark→head-vertex correspondence, and the skin UV mapping.

Each stage after the first is independently switchable and degrades instead of
failing: `GEOMETRY_MORPH=0` and `PROJECTIVE_TEXTURE=0` turn stages 2 and 3 off,
and if either raises, or the UV map lacks the fields it needs, the job still
returns a textured avatar. A refinement never fails a reconstruction.

Everything above is Apache-2.0 / MIT-clean (MediaPipe, numpy, scipy): no
non-commercial 3DMM (FLAME/BFM/SMPL) is used. See
[`docs/avatar-reconstruction.md`](../../docs/avatar-reconstruction.md) for the
fidelity roadmap (v2: dense MICA+FLAME identity via the model-agnostic
`register_head_to_target` primitive + Imagen texture inpaint; v3: an Anny/
MakeHuman CC0 body to drop the RPM-template dependency). FaceLift was evaluated
and rejected: non-commercial Adobe weights, splat output, not mesh.

### Templates

Three templates ship, and `RECON_TEMPLATE` picks one per process
([`recon_templates.py`](recon_templates.py)). Every name the pipeline addresses
a template by (head mesh, skin / hair / eye materials, UV map path, how the eye
is recoloured, how hard the skin is graded) lives in one `TemplateSpec` there;
no other module hardcodes a template's internals.

| `RECON_TEMPLATE` | GLB | UV map | `body_type` |
|---|---|---|---|
| `wolf3d` (default) | `templates/default.glb`, the Wolf3D avatar: `Wolf3D_Head` with 52 ARKit + 15 visemes, outfit and hair | `face_uv_map.json` | One body for every value |
| `parametric` | `templates/parametric.glb`, the owned CC0 parametric body (Anny / MakeHuman) with a split `Head` mesh carrying the 52 ARKit shapes transferred from ICT-FaceKit (MIT) and 15 visemes composed from them | `face_uv_map.parametric.json` | `male` / `female` / `neutral` bake slider presets (gender, muscle, weight, height, hips), with the skeleton re-solved and the feet kept on the floor |
| `mhr` (staging only) | `templates/mhr.glb`, built from Meta's MHR (Apache-2.0): 52 canonical bones with fingers, split `Head` with 52 ARKit + 15 visemes (ICT-FaceKit transfer), generated eyes, teeth, tongue and mouth, and MHR's pose correctives as 24 `corrective_NN` morph targets on Body and Head with their network in the root's `extras.poseCorrectives` (the viewer's `src/pose-correctives.js` drives them from the playing clip). The 45-component identity sidecar `templates/mhr_shape.npz` (applied by `mhr_shape.py` without the 696 MB model) ships in the image for the shape fit phase (see [Identity shape fit](#identity-shape-fit-mhr-template-only)) | `face_uv_map.mhr.json` (precomputed against its head; the image build regenerates it) | `male` / `female` / `neutral` presets as MHR identity vectors with re-solved joints. Selectable with `RECON_TEMPLATE=mhr`; production stays on `wolf3d`. Source, rebuild, LOD table, pose correctives, proof and the reconstruction results: [docs/realism/mhr-template.md](../../docs/realism/mhr-template.md); attribution in `templates/mhr.NOTICE` |

The parametric template describes itself: its root `extras.reconstruction`
holds the head mesh name, materials, the five facial anchors `precompute_uv.py`
aligns on, the iris layout, and the body-type presets.
`glb_ops.bake_body_type` writes the chosen preset into the base geometry and
sets the slider weights, so the output is that body at rest and every sculpt
slider is still on the mesh for Avatar Studio. Rebuild it with:

```bash
node scripts/build-reconstruction-template.mjs
python workers/avatar-reconstruction/precompute_uv.py --template parametric
```

The Docker build regenerates all three UV maps, runs `test_parametric_template.py`,
and smoke-tests every template (a real photograph through `face_pipeline.process`),
so none can ship broken. `test_mhr_reconstruction.py` pins the `mhr` registry entry,
its UV map and morph, and runs a whole job on a real photo (needs the MediaPipe
models; `python -m pytest -q test_mhr_reconstruction.py`).

**Staging the MHR template.** Staging is its own unwired service,
`avatar-reconstruction-staging` (project `three-ws`, us-east1, min 0, max 1,
`RECON_TEMPLATE=mhr`), URL https://avatar-reconstruction-staging-360846920264.us-east1.run.app. The build never deploys and never touches
production. Build from committed code and deploy the printed image with the exact
commands in the header of `cloudbuild.staging.yaml` (a `git archive HEAD` build
context, then `gcloud run deploy avatar-reconstruction-staging`, both with
`--account nich@three.ws`). Then score it:

```bash
python -m eval.run_eval --photos eval/refs --url https://avatar-reconstruction-staging-360846920264.us-east1.run.app --out eval/reports/staging-mhr.json
```

**Why `wolf3d` is still the default.** On the 40-face reference set the
parametric template scores a lower mean ISE than Wolf3D (numbers and per-region
breakdown in [Track 5 of the fidelity program](../../docs/avatar-fidelity-program.md#track-5-fully-owned-body-v3)),
but ISE only measures face shape. In the viewer the parametric output is a bald,
unclothed body, its skin grade lands lighter than the photographed face (a
visible seam at the jaw on darker complexions), and the GLB is about 9 MB against
2.9 MB. Flip production once those close:

```bash
gcloud run services update avatar-reconstruction --region us-central1 --update-env-vars RECON_TEMPLATE=parametric
```

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `API_KEY` | yes | Shared bearer secret. Production reads it from the `avatar-reconstruction-key` secret. |
| `GCS_BUCKET` | yes | Bucket for output GLBs (`three-ws-avatar-reconstructions`). |
| `FIRESTORE_PROJECT` | yes | Project hosting the Firestore job collection. |
| `MAX_CONCURRENT_JOBS` | no (2) | Jobs processed in parallel. |
| `GEOMETRY_MORPH` | no (`1`) | `0` skips the identity morph (texture only). |
| `MAX_MORPH_YAW_DEG` | no (35) | Above this head yaw the morph is skipped: a single view cannot constrain the occluded half of a turned face. |
| `PROJECTIVE_TEXTURE` | no (`1`) | `0` falls back to warp-only skin. |
| `RECON_TEMPLATE` | no (`wolf3d`) | `wolf3d`, `parametric` or `mhr`; see [Templates](#templates). An unknown value fails the job loudly rather than reconstructing onto the wrong body. |
| `RECON_VIEW_SYNTHESIS` | no (`0`) | `1` enables synthesised views for the scalp, far cheek, ears and neck (see below). Off until `eval.texture_eval` passes. |
| `RECON_VIEW_MODEL` | no (`gemini-2.5-flash-image`) | Vertex image model. A 404 retries once on `RECON_VIEW_FALLBACK_MODEL` (`gemini-3.1-flash-image`). |
| `RECON_VIEW_BUDGET_S` | no (45) | Hard wall-clock cap for the whole batch of view requests. |
| `RECON_VIEW_REQUEST_TIMEOUT_S` / `RECON_VIEW_MAX` / `RECON_VIEW_LOCATION` | no (30 / 5 / `us-central1`) | Per-request timeout, views per job, Vertex region. |
| `FACE_LANDMARKER_MODEL` / `FACE_DETECTOR_MODEL` | no (`/app/models/face_landmarker.task` / `/app/models/blaze_face_full_range.tflite`) | MediaPipe task model paths. The Dockerfile bakes both in from pinned, sha256-checked URLs; a missing file fails the boot, not a job. Set these only to run the pipeline outside the image. |

| `SAM3D_BODY_URL` | no (unset) | Base URL of the SAM 3D Body worker (`workers/model-sam3d-body`). Setting it turns on the identity shape fit; it only runs with `RECON_TEMPLATE=mhr`. Add it with `--update-env-vars`, never `--set-env-vars`. |
| `SAM3D_BODY_API_KEY` | no (`API_KEY`) | Bearer key for that worker. Falls back to the shared `API_KEY`, which is the same `avatar-reconstruction-key` secret the SAM worker uses. |
| `SAM3D_BODY_TIMEOUT_S` / `SAM3D_BODY_RETRIES` / `SAM3D_BODY_DEADLINE_S` / `SAM3D_BODY_CONCURRENCY` | no (60 / 1 / 150 / 3) | Per-request timeout, extra attempts on a transient failure, wall-clock budget for the whole phase, photos in flight at once. Provisional until the first live run: the job's `shape_fit.latency_ms` is what to tune them from. |

`GOOGLE_CLOUD_PROJECT` (or `GCP_PROJECT`) is read only when `RECON_VIEW_SYNTHESIS` is on.

The service reads no others. (Cloud Run also carries `DEVICE=cpu`, which predates
the GPU removal and is inert.)

## Prerequisites

1. GCP project with billing enabled and the Google for Startups Web3 credits
   applied: see [`docs/ops/gcp-credits-plan.md`](../../docs/ops/gcp-credits-plan.md).
2. APIs enabled: Cloud Run, Cloud Build, Artifact Registry, Cloud Storage, Firestore, Secret Manager
3. Artifact Registry repository created:
   ```
   gcloud artifacts repositories create avatar-reconstruction \
     --repository-format=docker \
     --location=us-central1
   ```
4. Cloud Storage bucket for output GLBs:
   ```
   gcloud storage buckets create gs://three-ws-avatar-reconstructions \
     --location=us-central1 \
     --uniform-bucket-level-access
   ```
5. Firestore database (native mode):
   ```
   gcloud firestore databases create --location=us-central1
   ```
6. API key secret in Secret Manager:
   ```
   echo -n "$(openssl rand -hex 32)" | \
     gcloud secrets create avatar-reconstruction-key \
       --data-file=-
   ```
7. The `avatar-reconstruction-sa@` service account, which both the build and the
   runtime pin (the project's default compute SA was deleted).

## Deploying

Owner-gated, like every production deploy in this repo (see `CLAUDE.md`).

```bash
# From this directory (the build context is the worker dir, not the repo root)
gcloud builds submit \
  --config cloudbuild.yaml \
  --region us-central1 \
  --project aerial-vehicle-466722-p5 \
  --substitutions _GCS_BUCKET=three-ws-avatar-reconstructions
```

The build runs the geometry, projection, texture and smoke tests as image-build
steps, so a regression fails the build instead of shipping. It also needs network
access: `precompute_uv.py` downloads the canonical face model (~200 KB from
GitHub), the MediaPipe task models (~5 MB, sha256-pinned) come from
`storage.googleapis.com/mediapipe-models`, and the smoke test fetches one
benchmark reference photo.

Running outside the image: Python 3.11 with `requirements.txt`, the two model
files (URLs and hashes in the Dockerfile) pointed to by `FACE_LANDMARKER_MODEL` /
`FACE_DETECTOR_MODEL`, and `libegl1` + `libgles2` installed, since MediaPipe's
native library links EGL even when it runs on the CPU.

These are already set on the production `three-ws-api` service so the site
reaches this worker:

```
AVATAR_REGEN_PROVIDER=gcp
GCP_RECONSTRUCTION_URL=https://avatar-reconstruction-lp642k3kpa-uc.a.run.app
GCP_RECONSTRUCTION_KEY=<the avatar-reconstruction-key secret value>
```

To change them (note `--update-env-vars`, which merges: `--set-env-vars` would
replace the service's entire env):

```bash
gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars AVATAR_REGEN_PROVIDER=gcp,GCP_RECONSTRUCTION_URL=<url>,GCP_RECONSTRUCTION_KEY=<key>
```

(For local development, put the same keys in your `.env`.) See the production
runbook: [`docs/ops/gcp-production.md`](../../docs/ops/gcp-production.md).

## API

Every route requires `Authorization: Bearer $API_KEY`, except `/health`.

### POST /reconstruct

Accepts 1-6 images as base64 data URIs or HTTPS URLs. Returns immediately; the
work runs in the background. HTTPS sources are fetched through the SSRF-hardened
client in `worker_security.py` (https-only, private/loopback/metadata addresses
rejected after DNS resolution, every redirect hop re-validated, response size
bounded).

```json
{
  "images": ["data:image/jpeg;base64,...", "https://..."],
  "body_type": "neutral",
  "job_id": "optional-caller-supplied-id"
}
```

Only PNG, JPEG and WEBP are decoded (`open_caller_image` in `worker_security.py`); any other format, or bytes that do not decode, fails the job with `error_kind: "input"` and an error naming the three formats, before it reaches a model.

`body_type` is `male` | `female` | `neutral` (default `neutral`). On the
`parametric` template it bakes that body preset into the output; on `wolf3d`
there is one body, so it has no effect (see [Templates](#templates)). Any other
value is treated as `neutral`. `job_id` lets the
caller choose the id, which is how the platform correlates a reconstruction with
its own job row; omit it and the service generates a UUID.

Response `202 Accepted`:
```json
{ "job_id": "uuid", "status": "queued" }
```

### GET /jobs/{job_id}

Poll for status. `404` if the id is unknown.

```json
{
  "job_id": "...",
  "status": "done",
  "glb_url": "https://storage.googleapis.com/three-ws-avatar-reconstructions/avatars/....glb",
  "body_type": "neutral",
  "image_count": 1,
  "created_at": "2026-08-11T01:20:46.605950+00:00",
  "updated_at": "2026-08-11T01:20:53.044663+00:00"
}
```

`status` values: `queued` → `running` → `done` | `failed`

A `failed` job carries `error` plus `error_kind`, which says whose problem it is:

| `error_kind` | `error` | Meaning |
|---|---|---|
| `input` | the actual reason, e.g. `no face detected in any of the provided photos` | The photos were unusable. Safe to show the caller, and the site's job-error mapping reads this wording to tell the user what to change. |
| `internal` | `internal error (ref <id>)` | A service fault. The full traceback is in Cloud Logging under that correlation id, deliberately not in the response. |

### GET /health

Unauthenticated, and what the Cloud Run startup probe hits.

```json
{
  "ok": true,
  "pipeline": "face_texture_transfer_v2",
  "model_loaded": true,
  "uv_map_ready": true,
  "geometry_morph": true
}
```

`pipeline` is `face_texture_transfer_v2` when the geometry morph is live and
`face_texture_transfer_v1` when it is off or its map is missing.

## Identity shape fit (MHR template only)

`shape_fit.py` applies the person's own head and body shape before the landmark
morph, so the fine steps start from their skull instead of a mean head. Phase
order: load template, **shape fit**, landmark morph, dense fit, texture. It runs
only when `RECON_TEMPLATE=mhr` and `SAM3D_BODY_URL` is set; every other template
is untouched.

1. Each photo goes to the SAM 3D Body worker (`POST /v1/body`, `include_mesh`
   false), which returns the 45 MHR identity parameters (components 0-19 body,
   20-39 head, 40-44 hands). The subject is the person with the largest box.
2. Head components are aggregated over all photos, weighted by detection
   confidence times face frontality (cosine of the MediaPipe yaw; 0.25 when no
   face is found), with per-component median-absolute-deviation outliers dropped.
3. Body and hand components come only from photos showing a whole, uncropped
   standing body (detection score at least 0.8, box at least 60% of the frame
   height, aspect at least 1.5, not touching the top or bottom edge). With none,
   the `body_type` preset stays: a body is never invented from a headshot.
4. Each component is clamped to +-3 standard deviations (or the template's
   `reconstruction.mhr.identityRange`). Vertices move by the difference between
   the shaped and the mean MHR mesh (`mhr_shape.py`, no 696 MB model), the feet
   go back on the floor, and the skeleton is re-solved by the same
   `glb_ops.write_joint_world_positions` the body-type bake uses (each joint moves
   by the skin-weighted mean displacement of its vertices). Vertex count and
   order, skin weights and all 52 ARKit and 15 viseme targets are unchanged.

MHR's identity space keeps stature fixed, so the fit changes proportions, not
height. Head components also move the neck vertices of `Body`, which keeps the
neck seam welded.

**Never fails a job.** A timeout, no person, a 503 `model_unavailable` (weights
not loaded), an unset URL or any internal error returns the template shape and
a `shape_fit` object in the job record: `{"applied": false, "skipped": "<why>",
"latency_ms": n}`. On success it carries `applied`, `confidence`, `head_photos`,
`body_photos`, `body_applied`, `rejected_outlier_cells`, `clamped`,
`max_displacement_mm`, `max_joint_shift_mm`, `floor_lift_mm`, `parameters`, per
photo statuses and `latency_ms`. A 503 `model_unavailable` is not retried
(otherwise every job would wait out the Retry-After); `out_of_memory`, 429, 502,
504, timeouts and transport errors retry once.

**Privacy.** The parameters are biometric data derived from the user's photos.
They are written only to the job document in the worker's Firestore collection
(`avatar_reconstruction_jobs`) and never to logs or any other store; log lines
carry counts, codes and latencies, never the vectors (a test pins this). The site
deletes its own terminal reconstruction jobs and strips their base64 photos after
30 days (`api/cron/db-retention.js`, see `api/avatars/REGENERATE.md`), but this
repository has no retention for the Firestore job documents. Retention for them
is a Firestore TTL policy on
`expires_at`, which every write sets to 30 days after the write (`job_doc.py`,
`test_job_doc.py`), so the vectors expire with the photos' own window. The owner
enables it once:
`gcloud firestore fields ttls update expires_at --collection-group=avatar_reconstruction_jobs --enable-ttl --project three-ws`.
Never put the policy on `updated_at`: TTL deletes a document once the field is in
the past, which would delete every job, running ones included, within a day.
Documents written before `expires_at` existed carry no such field and are not
touched by the policy.

Tests: `python -m pytest -q test_shape_fit.py`. Fixtures are labelled synthetic
(the SAM weights are gated, so no live reply is recorded yet); the shape model
they run through is MHR's own forward pass.

## Dense head fit (default off, `DENSE_FIT=1`)

`dense_fit.py` refines the morphed head with an analysis-by-synthesis fit against the user's own photo: PyTorch, a weak-perspective camera from `face_projection`, a per-pixel Lambertian photometric term (barycentric blend of vertex normals, light solved by least squares and kept front-lit to remove the bas-relief ambiguity), a landmark term, Laplacian smoothness, a mirror symmetry prior, and (CUDA with PyTorch3D only) a one-sided silhouette term. Displacement runs along the initial vertex normal, is band-limited, and is structurally capped at `DENSE_FIT_MAX_DISP_FRAC` (default 0.03) of the head height. `fit_dense_head` never raises: a timeout (`DENSE_FIT_MAX_SECONDS`, default 20), bad mesh or a result that does not lower the loss returns `None` and the morphed head is kept. Shading cannot see a uniform shift along the normal, so the fit recovers relief shape, not absolute offset. It only runs on inputs the morph accepted (yaw gate, landmarks, solved camera).

**Photo confidence (`DENSE_FIT_CONFIDENCE`, default on).** The photometric term reads every luminance change as relief, so a hand or hair across the face, a clipped highlight, shadow noise or blur would be fitted as bone structure. `dense_fit.photo_confidence` weights each pixel by three cues: exposure (crushed and clipped pixels carry no shading), skin (distance from the subject's own median log-chromaticity, which Lambertian shading does not change, so the model is fitted per photo and holds for every complexion with no training data), and sharpness (one scalar from the blur of the photo's strongest edges, measured at a fixed face width). The weights enter the photometric loss, the light solve and the luminance normalisation; the trusted share of the face times the sharpness (`FitResult.photo_trust`) scales the term's overall pull, so a poor photo leans on the priors and stays near the morph. Set `DENSE_FIT_CONFIDENCE=0` on one staging service to A/B it with the eval tools. The thresholds are set from first principles and synthetic tests; they have not yet been measured on the 40-face reference set (see Track 3 in the program doc).

Licensing: PyTorch and PyTorch3D are BSD-3. No nvdiffrast, FLAME or MICA.

The CPU image (`Dockerfile`) does not ship torch, so the step stays off there. `Dockerfile.rtx` (CUDA 12.8, torch cu128, PyTorch3D built for sm_120) builds the GPU variant and runs `test_dense_fit.py` as a build gate; `cloudbuild.rtx.yaml` builds and pushes it without deploying. The API routes face jobs to that service when `RECONSTRUCT_DENSE_URL` is set (`api/_providers/gcp.js`); high-detail jobs (tier, path or polycount budget) and an unset variable keep the CPU service. Acceptance ran on that image on 2026-11-15 (europe-west4, RTX PRO 6000, median 6.9 s per fit): mean ISE 0.1591 to 0.1507 (5.2% better) on the 40 references, 0 ungated adversarial inputs distorting more than a real face, but `eval/robustness.py` instability 0.0056 to 0.0213, far past the clamp-0.55 knee (0.0057). The step therefore stays off. Numbers, commands and the next step are in [docs/avatar-fidelity-program.md](../../docs/avatar-fidelity-program.md) (Track 3). To re-measure, point the eval tools at the two staging services, which differ only in `DENSE_FIT`:

```bash
export RECON_KEY=$(gcloud secrets versions access latest --secret avatar-reconstruction-key)
python -m eval.run_eval    --photos eval/refs --url https://avatar-reconstruction-dense-staging-lp642k3kpa-ez.a.run.app --out eval/reports/dense-on.json
python -m eval.robustness  --photos eval/refs --url https://avatar-reconstruction-dense-staging-lp642k3kpa-ez.a.run.app --out eval/reports/robustness-dense-on.json
python -m eval.detection_guard --photos eval/refs --adversarial eval/adversarial --url https://avatar-reconstruction-dense-staging-lp642k3kpa-ez.a.run.app --out eval/reports/guard-dense-on.json
```

Use `avatar-reconstruction-rtx-lp642k3kpa-ez.a.run.app` for the dense-off side. `eval.detection_guard` imports `face_pipeline` locally even in `--url` mode, so run it from an environment with `requirements.txt` installed (Python 3.11).

## View synthesis (texture only, default off)

`view_synthesis.py` asks Vertex AI for extra camera views of the selfie (yaw plus or
minus 35 and 65 degrees, and a high pitch for the scalp). `view_texture.py` gates
each one and projects the survivors through the same camera-and-mesh path as the
selfie (`face_projection.py`), at a lower blend ceiling (`SYNTH_MAX_BLEND` 0.5 against
0.85) and only where the selfie has not already claimed the texel. It is texture
only: geometry is never read for writing, and the tests assert it is untouched.
Synthesised views never go through the landmark TPS warp, because there are no scalp
landmarks.

A view is dropped, individually and silently, when it fails any of:

1. **Identity gate.** Median Lab skin colour within a bound of the selfie's and,
   when MediaPipe finds a face in the view, eye, nose and mouth proportions within a
   bound of the selfie's.
2. **Pose.** The camera solved from the view's landmarks must match the requested
   turn; views with no landmarks (profile, scalp) get a camera from the requested
   yaw and pitch, and their rendered silhouette must overlap the person mask
   (the left/right sign is chosen by that overlap).
3. **Seam continuity.** Painting the view must not raise the mean colour step across
   UV island boundaries by more than `SEAM_DELTA_E_MAX`.

Zero surviving views is exactly the shipped single-photo result. Failure handling:
a 429 backs off once then stops the batch, a 401/403 (billing hold, missing role)
stops it at once, a timeout or safety block drops that view, and
`RECON_VIEW_BUDGET_S` caps the whole thing. None of these can fail a job. Each job
logs views requested/accepted/rejected-with-reason, latency, token counts (the cost
signal) and coverage before and after.

**Credentials.** Application Default Credentials of the Cloud Run runtime service
account, `avatar-reconstruction-sa@aerial-vehicle-466722-p5.iam.gserviceaccount.com`,
which already holds `roles/aiplatform.user` (config-only; verify with
`gcloud projects get-iam-policy aerial-vehicle-466722-p5 --flatten=bindings[].members --filter=bindings.members:avatar-reconstruction-sa@`).
To turn it on in production, a config-only change:
`gcloud run services update avatar-reconstruction --region us-central1 --update-env-vars RECON_VIEW_SYNTHESIS=1,GOOGLE_CLOUD_PROJECT=aerial-vehicle-466722-p5`
(never `--set-env-vars`, which replaces the whole set).

**Gate thresholds are provisional.** They are bounds on drift set from first
principles (the same-pose control floor is 0.0069 divergence; a turned view
legitimately sits above it) and must be calibrated on the 40-face reference set with
live Vertex output before the flag defaults on. Evidence and the enable decision come
from `python -m eval.texture_eval` ([`eval/`](eval/README.md)).

## Tests

`pytest test_view_synthesis.py eval/test_texture_eval.py` covers the Vertex client at
the HTTP boundary (`httpx.MockTransport`), the gate, the multi-view projection and the
metrics. `fixtures/vertex_view_response.json` is the recorded real response
(`python -m eval.capture_vertex_fixture <face.png>`); the test that reads it skips
until it exists.

The image build runs all four, so a broken pipeline fails the build:

```bash
python3 test_face_geometry.py     # morph preserves the rig, blendshapes, mesh bounds
python3 test_face_projection.py   # camera fit, occlusion, UV rasterisation
python3 test_face_pipeline.py     # skin-tint masking (protects the photographic oval)
python3 smoke_test.py             # the whole core path on a real photo (needs network)
```

`smoke_test.py` is the one that catches what the others cannot: it runs
`face_pipeline.process` on a real reference photo and asserts the output GLB keeps
its head topology, all its morph targets and its skinning, that the photo reached
the texture, that the head actually moved, and that a faceless photo is rejected
as an input error rather than an internal one. Pass a URL or a local image path to
use a different photo. Fidelity measurement (a score, not a pass/fail) is a
separate suite: [`eval/`](eval/README.md).

## Local development (CPU only, no GPU)

```bash
docker build -t avatar-reconstruction .
docker run -p 8080:8080 \
  -e API_KEY=dev \
  -e GCS_BUCKET=three-ws-avatar-reconstructions \
  -e FIRESTORE_PROJECT=aerial-vehicle-466722-p5 \
  -v "$HOME/.config/gcloud:/root/.config/gcloud:ro" \
  -e GOOGLE_CLOUD_PROJECT=aerial-vehicle-466722-p5 \
  avatar-reconstruction
```

Startup opens real Firestore and Cloud Storage clients, so the container needs
credentials that can reach both (the mounted ADC above, or a service-account key).
To exercise the pipeline without them, run the smoke test in the container
instead: it calls `face_pipeline.process` directly and touches neither service.

```bash
docker run --rm avatar-reconstruction python /app/smoke_test.py
```

## Fleet facts (2026-11-27)

Checked against the code and the `three-ws-api` service env for the Forge fleet audit (`docs/ops/gcp-model-workers.md`).

- **Serves:** Photo to avatar reconstruction, the `reconstruct` mode of the GCP provider (`api/_providers/gcp.js`).
- **Production:** Wired: `GCP_RECONSTRUCTION_URL` is set on `three-ws-api`.
- **GPU and memory:** CPU only (no GPU): 8 vCPU, 16 GiB.
- **Cold start:** The MediaPipe face models are baked into the image and the dense fit loads once in the server lifespan; `cloudbuild.yaml` puts the face pipeline cold start at about 15 s. Repo default `_MIN_INSTANCES` is "1"; the live floor is 0 since the owner's 2026-11-25 spend cut, so pass `--substitutions=_MIN_INSTANCES=0` on a redeploy unless the owner has approved a warm floor.
- **Deploy:** `gcloud builds submit --config workers/avatar-reconstruction/cloudbuild.yaml .` (see Deploy above).
