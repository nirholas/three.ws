# model-rig: auto-rigging worker (Make-It-Animatable engine)

Turns a static humanoid GLB into a fully animation-ready avatar: Mixamo-named
skeleton, per-vertex skinning weights, and the ARKit-52 expression blendshapes,
with the original materials and PBR textures preserved byte-for-byte.

This service replaced the retired `unirig` deployment, whose live instance
produced generically named 22-bone skeletons (unusable by the platform
retargeter), no blendshapes, and 20-minute latencies. The cutover is done:
`GCP_UNIRIG_URL` on `three-ws-api` pointed here (it was dropped by the
2026-12-07 project move; see Fleet facts below), the old Cloud Run service is
deleted, and its worker directory was removed on 2026-08-11. The env var keeps
its historical name.

## How it works

1. **Predict**: [Make-It-Animatable](https://github.com/jasongzy/Make-It-Animatable)
   (MIT, CVPR 2025) infers joint positions, skinning weights, and pose for the
   52-bone Mixamo skeleton, fingers included, in under a second of GPU time
   (`engine_mia.py`). MIA is used purely as a predictor; its Blender/FBX export
   path is never invoked, so the visual mesh never round-trips through a
   converter that would degrade materials.
2. **Graft**: `rig_glb.py` writes the skeleton, `JOINTS_0`/`WEIGHTS_0`, and
   inverse bind matrices straight into the original GLB bytes (pure
   pygltflib/numpy; unit-tested without a GPU). Bones are named `mixamorig:*`,
   which `src/glb-canonicalize.js` maps 1:1 onto the platform's canonical bone
   set (proven by the `rig worker skeleton` cases in
   `tests/glb-canonicalize.test.js`) so a freshly rigged avatar drives the
   entire pre-baked clip library at 100% coverage.
   Before the top-4 reduction, each vertex's leg weight is committed to the
   leg it actually sits on (nearest leg bone chain, with a soft handover 1% of
   leg length wide at the midline). MIA blends both legs on surfaces between
   close-set legs (wide trousers, skirts, fused crotch geometry), and the
   nearest-point transfer can give an inner-thigh vertex the other leg's
   prediction; either way one leg moving used to stretch a sheet of cloth
   between the legs. Pinned by `test_legs_do_not_share_weight_across_sides`.
3. **Expressions**: `blendshapes.py` transfers the 52 ARKit expression shapes
   from the [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit) template head
   (MIT) onto the avatar's head region (nearest-surface correspondence with
   distance falloff), written as glTF morph targets with `targetNames`. This
   powers emotions and lipsync (`src/voice/arkit-blendshapes.js`,
   the embodiment stage) on generated avatars.

### Non-humanoid meshes

Make-It-Animatable is trained on bipedal humanoids. Before dispatching to it,
`main.py` runs `mesh_classify.classify_mesh` (a cheap geometric heuristic:
height/footprint aspect ratio plus bilateral mirror symmetry, no model) on
the input mesh. A mesh it calls non-humanoid is forwarded to
[`workers/rig-nonhuman`](../rig-nonhuman/) (UniRig + SkinTokens) when
`RIG_NONHUMAN_URL` is configured; this worker then polls that service's
`/tasks/:id` on the caller's behalf and surfaces the same `task_id`/poll
contract regardless of which engine actually rigged the mesh. If
`RIG_NONHUMAN_URL` is unset, every mesh stays on this humanoid-only path,
matching behavior before this branch existed. Production sets it from
`cloudbuild.yaml` (`_RIG_NONHUMAN_URL`, the `model-rig-nonhuman` service URL)
on every deploy, because that file's `--set-env-vars` replaces the whole env
set; a value added by hand with `gcloud run services update` would be wiped by
the next build. `GET /health` reports `nonhuman_worker_configured`.

The silhouette test is a guess: a sword is tall and symmetric, and a T-posed
human is wider than tall. So a request may name a `subject` (`humanoid` or
`creature`), which the platform's rig preflight
([`api/_lib/rig-preflight.js`](../../api/_lib/rig-preflight.js)) reads from the
words the model was made from; when present it decides the branch instead of
the silhouette ([`rig_route.py`](rig_route.py), tested by `test_rig_route.py`,
which needs no numpy). Objects never reach this worker: the preflight refuses
them before any call. When Google's front end refuses this service (internal-only
ingress, or the service removed), the platform answers `503 rig_offline`
instead of a retryable failure and pauses the `rig` lane for 30 minutes, the
same pause the `GET /api/forge?health=1` probe sets, so later requests do not
reach for the worker until it is reconfigured. With no `GCP_UNIRIG_URL` set
(and no Replicate rigger), the platform answers `501 rig_unconfigured` with
`retryable: false` before it downloads anything, and the catalog marks
`tools.rig.available: false` so the Forge page hides the Rig button.

## API

Identical to the previous rig worker so `api/_providers/gcp.js` needs no code
change:

```
POST /rig        { mesh_gcs_url, template?, blendshapes?, job_id?, subject? }
                 -> 202 { task_id, status: "queued" }        (Bearer API_KEY)
GET  /tasks/:id  -> { task_id, status, rigged_gcs_url?, error?, elapsed_ms? }
GET  /health     -> { ok, model, gpu_available, gpu_name, model_loaded, queued }
```

Every task runs under a hard timeout (`TASK_TIMEOUT_S`, default 420 s): a task
finishes or fails, it can never sit in `running` forever. Task state is
in-memory by design; run with `min-instances = max-instances` so pollers reach
the owning instance (a restart 404s the poll and the platform fails the job
cleanly).

## Deploy

One-time asset staging (2.2 GiB of checkpoints from Hugging Face, the Mixamo
bone templates, and the baked ARKit template; ~2.3 GB total under
`gs://three-ws-model-weights/make-it-animatable/`):

```bash
bash workers/rig/stage-assets.sh
```

Build + deploy (Cloud Build pins the `three-ws-build@` service account):

```bash
gcloud builds submit --config workers/rig/cloudbuild.yaml \
  --substitutions=SHORT_SHA=manual$(date +%s) .
```

Service: `model-rig`, us-central1, 1x L4 (`--no-gpu-zonal-redundancy`), one
warm instance against the per-region L4 quota in `docs/ops/gcp-credits-plan.md`.

`_MIN_INSTANCES` and `_MAX_INSTANCES` must stay equal. Task state is in this
service's memory, so a second instance lets Cloud Run route `GET /tasks/:id` to
an instance that does not own the task and 404 a job running fine on the other.
The config said `max = 2` until 2026-08-11; the live service picks the fix up on
its next deploy.

## Point the API at this service

Run this after a redeploy that changes the service URL, and after a project
move that drops the variable (as on 2026-12-07):

```bash
gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars GCP_UNIRIG_URL=$(gcloud run services describe model-rig \
      --region us-central1 --format='value(status.url)')
```

Verify end-to-end (a static humanoid in, canonical rigged GLB out):

```bash
curl -sX POST "https://three.ws/api/forge?action=rig" \
  -H 'content-type: application/json' \
  -d '{"glb_url":"https://three.ws/avatars/mannequin.glb"}'
# poll the returned job_id via /api/forge?job=... and inspect the GLB:
# skins=1, bones named mixamorig:* (canonicalized at ingest), morph targets
# with ARKit targetNames present.
```

The old `unirig` Cloud Run service is already retired, freeing one L4 toward
the quota ceiling.

## Local tests (no GPU needed)

The three Python suites need only `numpy scipy pygltflib trimesh Pillow` (a
subset of `requirements.txt`; no torch, no CUDA, no GCP), and must be run from
this directory because they import the worker modules by name:

```bash
cd workers/rig
python3 test_rig_glb.py     # skin authoring: skeleton, weights, morph targets
python3 test_blendshapes.py # ARKit transfer: head mask, alignment, falloff
python3 test_pipeline.py    # core path: the 52-bone Mixamo + ARKit-52 contract
python3 test_gltf_meshopt.py # the meshopt decode every input GLB passes through
npx vitest run tests/glb-canonicalize.test.js   # from the repo root
```

An input GLB saved with `EXT_meshopt_compression` (what `gltfpack` emits, and
what most three.ws avatars ship as) is transcoded to plain glTF by
[`gltf_meshopt.py`](./gltf_meshopt.py) as soon as it is fetched, because neither
trimesh nor pygltflib can decode that extension and rigging one used to fail
outright. The `gltfpack` binary is pinned by release tag and checksum in the
[`Dockerfile`](./Dockerfile); set `GLTFPACK_BIN` to point at your own copy when
running that path locally.

`test_pipeline.py` runs the two stages composed the way `main.py._rig_sync`
composes them and asserts what the platform consumes: the exact 52 Mixamo bone
names, their hierarchy, unit-sum skin weights, 52 ARKit morph targets on the
head primitive and none on the body, and the source texture surviving
byte-for-byte. `tests/glb-canonicalize.test.js` pins the same 52 names from the
JavaScript side, so a drift on either side fails a test.

## Licensing

Every component is commercially clean, worldwide: Make-It-Animatable (MIT),
ICT-FaceKit (MIT), and this service's own code. No SMPL/FLAME research
licenses, no Hunyuan territory carve-outs, in the rigging path.

## Environment

| Var | Default | Meaning |
|---|---|---|
| `API_KEY` | (secret) | shared bearer secret (`avatar-reconstruction-key`) |
| `GCS_BUCKET` | (required) | output bucket for rigged GLBs |
| `MIA_DIR` | `/app/mia` | Make-It-Animatable checkout |
| `ARKIT_TEMPLATE` | `/app/assets/arkit_template.npz` | baked ICT template |
| `MAX_CONCURRENT` | `1` | parallel rig jobs per instance |
| `TASK_TIMEOUT_S` | `420` | per-task hard timeout |
| `WEIGHTS_ROOT` | `/weights/make-it-animatable` | staged assets, read by `entrypoint.sh` |
| `RIG_NONHUMAN_URL` | (unset; `cloudbuild.yaml` sets it) | `workers/rig-nonhuman` service URL; non-humanoid meshes forward here when set, stay on this worker when unset |
| `RIG_NONHUMAN_API_KEY` | (secret) | bearer secret for the non-humanoid worker; deployed from the same `avatar-reconstruction-key` as `API_KEY` |
| `RIG_NONHUMAN_TIMEOUT_S` | `900` | hard timeout for a forwarded (non-humanoid) task |

`entrypoint.sh` copies the checkpoints and Mixamo templates from `WEIGHTS_ROOT`
(the FUSE-mounted weights bucket) onto local disk before serving, rather than
symlinking them: `torch.load` over gcsfuse does slow random reads and blew past
the startup probe.

## Failure modes

A task always reaches `done` or `failed`, never limbo. What a `failed` task
reports, and what to do about it:

| Reported `error` | Cause | Fix |
|---|---|---|
| `input is not a binary glTF...` | `mesh_gcs_url` returned something that is not a `.glb` (usually an error page) | fix the URL; the worker rejects it before touching the GPU |
| `input GLB contains no triangles...` | a point cloud or curves-only export | rig a surface mesh; the predictor cannot sample an empty face list |
| `rigging timed out after 420s` | `TASK_TIMEOUT_S` elapsed | retry, or raise the timeout for very dense meshes |
| `internal error (ref <id>)` | anything unexpected | grep the service logs for the correlation id; the full traceback is there |

Uploads of the finished GLB retry on transient network faults
(`DEFAULT_RETRY`); the default policy retries nothing without a generation
precondition, which once discarded a completed rig on a dropped connection.

## Fleet facts (2026-11-27)

Checked against the code and the `three-ws-api` service env for the Forge fleet audit (`docs/ops/gcp-model-workers.md`).

- **Serves:** Auto-rig (`GCP_UNIRIG_URL`, mode `rerig`); it calls `model-rig-nonhuman` itself for non-humanoid meshes.
- **Production:** Not wired since the 2026-12-07 project move. On 2026-12-08 `GET /api/forge?catalog=1` reported `tools.rig.available: false` and `/api/forge?health=1` reported the Auto-rig worker unconfigured, so `GCP_UNIRIG_URL` is unset on `three-ws-api` in `aerial-vehicle-466722-p5` and no Replicate rigger is set either. Restoring it is row 97 of `prompts/finish/_context/production-100-OWNER-ACTIONS.md`.
- **GPU and memory:** 1 x NVIDIA L4, 4 vCPU, 16 GiB.
- **Cold start:** The lifespan loads MIA's six checkpoints and the ARKit template before the port answers (TCP startup probe, 60 s period). Not timed on 2026-11-27: timing it would wake the GPU. Repo default `_MIN_INSTANCES` is "1"; the live floor is 0 since the owner's 2026-11-25 spend cut, so pass `--substitutions=_MIN_INSTANCES=0` on a redeploy unless the owner has approved a warm floor.
- **Deploy:** `gcloud builds submit --config workers/rig/cloudbuild.yaml .` (see Deploy above).
