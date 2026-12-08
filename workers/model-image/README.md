# model-image

three.ws's own reference-image engine: one open-weights text-to-image model on
one NVIDIA L4, on Cloud Run in `us-east4`, scaled to zero.

It is the **last** rung of the Forge reference-image ladder
(`api/_mcp3d/text-to-image.js`). The ladder calls it only after every hosted
rung has failed, and only when `MODEL_IMAGE_URL` is set on `three-ws-api`.
With that variable unset the code path does not exist: no rung, no breaker
key, no shadow, and `/api/nvidia/stats` reports the lane `unconfigured`.

When set, a small sampled **shadow run** (5% of successful ladder generations
by default, `IMAGE_ENGINE_SHADOW_RATE`) sends the same prompt to the engine in
the background, after the caller already has its image. A shadow may wake a
sleeping engine; that is how real cold starts get measured, and the row says
whether it was cold. Shadow images are stored under their own prefix,
scored with the ladder's blank-frame check, recorded in `forge_lane_probes`
under `image_selfhost_shadow`, and never served. `/nvidia` shows the result as
"Shadow 7d / Image ok / Gen p50" on the `image_selfhost` card.

The evaluation that picked the model and the measured numbers:
[`docs/nvidia/evals/image-engine-2026-12-08.md`](../../docs/nvidia/evals/image-engine-2026-12-08.md).

## API

All routes except `/` and `/health` need `Authorization: Bearer $API_KEY`.
This is the shared worker key (Secret Manager `avatar-reconstruction-key`),
which three-ws-api holds as `GCP_RECONSTRUCTION_KEY`.

### `POST /generate`

```json
{ "prompt": "a brass desk lamp, studio lighting", "aspect_ratio": "1:1", "seed": 42, "shadow": false }
```

| field | rule |
| --- | --- |
| `prompt` | 1 to 2000 characters; control characters are stripped |
| `aspect_ratio` | `1:1` 1024x1024, `16:9` 1344x768, `9:16` 768x1344, `4:3` 1152x896, `3:4` 896x1152, `3:2` 1216x832, `2:3` 832x1216 |
| `seed` | integer 0 to 4294967295; omitted means a fresh one, which is returned |
| `shadow` | stores the PNG under `reference-images/selfhost/shadow/` instead of `served/` |

```json
{
  "image_url": "https://storage.googleapis.com/three-ws-avatar-reconstructions/reference-images/selfhost/served/2026/12/08/<uuid>.png",
  "model": "sana-sprint-1.6b", "seed": 42, "width": 1024, "height": 1024, "steps": 2,
  "gen_ms": 640, "cold": false, "load_ms": null, "vram_peak_mb": 11234, "revision": "model-image-00001-abc"
}
```

`cold` is true on the first image an instance serves, and `load_ms` then
carries that instance's process-start-to-ready time.

Errors: `401` wrong key, `422` bad input, `503` with `Retry-After: 30` while
the weights load (the ladder's rung breaker parks for exactly that wait),
`503` without `Retry-After` when the load failed (the reason is on `/health`),
`500` when one generation fails.

**Determinism.** The generator is seeded per request on the GPU. The same
prompt, ratio, seed, model and revision give the same image. The bench checks
this by regenerating three prompts and comparing the PNG hashes.

### `GET /health`

`ok`, `model`, `hf_repo`, `hf_revision`, `license`, `gpu_name`, `ready`,
`load_error`, `weights_loader` (`runai` or `stage`), `streamer_error`,
`ready_s`, `served`, `revision`. The `image_selfhost` probe reads it only
while Cloud Monitoring shows a running instance, so the probe never wakes the
engine.

## Models

`IMAGE_MODEL` picks one per deployment (`engine_policy.py`):

| key | model | steps | license |
| --- | --- | --- | --- |
| `sana-sprint-1.6b` (default) | NVIDIA SANA-Sprint 1.6B 1024px | 2 | Apache-2.0; text encoder Gemma-2-2B-IT under the Gemma Terms of Use |
| `flux2-klein-4b` | Black Forest Labs FLUX.2 [klein] 4B | 4, guidance 1.0 | Apache-2.0 |

Weights are read from `gs://three-ws-model-weights/image/<key>/` at the
commit `engine_policy.py` pins. The NVIDIA Run:ai Model Streamer streams them
straight onto the GPU (`runai_weights.py`). If that fails, an 8-way parallel
staged download is used instead, then the GCS FUSE mount. They are never
fetched from the Hub at boot or on a request (`HF_HUB_OFFLINE=1`).

## Deploy (owner)

These commands are owner-gated (Cloud Build and deploy). The exact sequence is
also in `prompts/finish/_context/production-100-OWNER-ACTIONS.md`.

```bash
# 1. Stage each candidate's weights (idempotent; skips when REVISION matches).
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit --no-source \
  --config workers/model-image/cloudbuild.weights.yaml --project aerial-vehicle-466722-p5 \
  --substitutions=_MODEL=sana-sprint-1.6b,_HF_REPO=Efficient-Large-Model/Sana_Sprint_1.6B_1024px_diffusers,_HF_REVISION=19683c58b7ea290e55cedd8950ae1d86ada7ef96
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit --no-source \
  --config workers/model-image/cloudbuild.weights.yaml --project aerial-vehicle-466722-p5 \
  --substitutions=_MODEL=flux2-klein-4b,_HF_REPO=black-forest-labs/FLUX.2-klein-4B,_HF_REVISION=e7b7dc27f91deacad38e78976d1f2b499d76a294

# 2. Build, test in the image, and deploy (us-east4, L4, min 0, max 1).
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit \
  --config workers/model-image/cloudbuild.yaml --project aerial-vehicle-466722-p5 \
  --substitutions=SHORT_SHA=$(git rev-parse --short HEAD),_IMAGE_MODEL=sana-sprint-1.6b .
```

Then run the bench (`node scripts/nvidia-image-engine-bench.mjs`, see the
eval doc). Only after that, point the API at the engine with a config-only
change:

```bash
gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars=MODEL_IMAGE_URL=https://model-image-640161447216.us-east4.run.app
```

Never raise the minimum instances above 0, and never add a keep-warm call.
The engine is a last resort and a shadow, and it pays for itself only by
sleeping.

## Tests

```bash
cd workers/model-image
python3 -m unittest test_engine_policy test_runai_weights test_tracing   # any machine
python3 test_app_contract.py                                            # inside the image (torch, diffusers, FastAPI)
```

The Cloud Build runs both against the built image before it pushes.
`worker_security.py`, `tracing.py`, `test_tracing.py`, `runai_weights.py` and
`test_runai_weights.py` are vendored byte-identical (`npm run check:vendored`).
