# model-sam3d-body: one photo to MHR body parameters (SAM 3D Body)

FastAPI inference service that runs [SAM 3D Body](https://github.com/facebookresearch/sam-3d-body)
(Meta, SAM License) on a single photo and returns, per person, the parameters of
the Apache-2.0 [MHR](https://github.com/facebookresearch/MHR) parametric human
(shape, scale, pose, camera) plus a posed body-local GLB. Order 896 (avatar
reconstruction) calls it to fit a template to a real body shape.

Upstream is pinned to commit `b5c765a0d89d789985e186d396315e7590887b94`
(`SAM3D_BODY_COMMIT` in the Dockerfile). The MHR to SMPL converter is never
called and no SMPL-family code ships (see `docs/realism/licences.md`).

## Status: off until the owner stages weights

The checkpoints are gated on Hugging Face by manual approval under the SAM
License, and upstream hard-requires CUDA. Until the owner does the three steps
below the service answers `503 model_unavailable` on `/v1/body` and `/readyz`.

1. Accept the SAM License and request access: <https://huggingface.co/facebook/sam-3d-body-dinov3> (and `-vith` if you want that variant). Approval is manual.
2. `HF_TOKEN=... npm run stage:sam3d-body -- --accept-sam-license` (add `--dry-run` first). The script proves the token by downloading a real file (the gated tree listing answers 200 to anyone, so it proves nothing); 401 or 403 means the licence is not accepted for that account. It copies the checkpoint, the ViTDet-H detector, MoGe-2 and the licence texts to `gs://three-ws-model-weights/sam3d-body/` and creates the `model-sam3d-body` Artifact Registry repo.
3. `gcloud builds submit --config workers/model-sam3d-body/cloudbuild.yaml --substitutions=SHORT_SHA=manual$(date +%s) .`

Then point the caller at the service URL (`--update-env-vars`, never `--set-env-vars`). The shared `avatar-reconstruction-key` secret is the bearer key.

## HTTP contract

All JSON routes except `/healthz` and `/readyz` need `Authorization: Bearer $API_KEY`.

### POST /v1/body (synchronous)

Request:

```json
{
  "image_url": "https://example.com/photo.jpg",
  "image_base64": "...",
  "box": [0.2, 0.05, 0.8, 0.98],
  "person_index": 0,
  "max_people": 4,
  "include_mesh": true,
  "include_keypoints_3d": false
}
```

- Exactly one of `image_url` (https only, private and loopback hosts refused) or `image_base64` (raw base64 or a `data:` URL, at most 32 MiB decoded).
- `box` (optional): `[x0, y0, x1, y1]` as fractions of the image. Skips the detector and treats that rectangle as the person. At least 4% of each side and 0.2% of the area.
- `person_index` (optional, 0 to 64): pick one detected person, 0-based, left to right. Mutually exclusive with `box`.
- `max_people` (default 4, max 8): more people detected than this is an error unless `box` or `person_index` names one.
- `include_mesh` (default true): write a GLB per person. `include_keypoints_3d` (default false): add the 70 3D keypoints.

Response 200:

```json
{
  "request_id": "6d1c...-uuid",
  "model": "sam3d-body",
  "model_variant": "dinov3",
  "output": "mhr",
  "image": { "width": 1024, "height": 1536, "original_width": 3024, "original_height": 4032 },
  "people": [
    {
      "index": 0,
      "bbox": [x0, y0, x1, y1],
      "detection_score": 0.97,
      "focal_length_px": 1180.4,
      "cam_t": [0, 0, 0],
      "global_rot": [0, 0, 0],
      "shape": [45 floats],
      "scale": [28 floats],
      "body_pose": [130 floats],
      "hand_pose": [108 floats],
      "expression": [72 floats],
      "keypoints_2d": [[x, y] x 70],
      "keypoints_3d": [[x, y, z] x 70],
      "vertex_count": 18439,
      "face_count": 36874,
      "glb_url": "/v1/results/<request_id>-p0.glb",
      "glb_bytes": 1234567,
      "glb_gcs_url": "gs://.../raw-meshes/sam3d-body/<request_id>-p0.glb"
    }
  ],
  "skipped": [{ "index": 1, "bbox": [..], "code": "person_too_small", "reason": "..." }],
  "timing_ms": { "fetch": 0, "decode": 0, "detect": 0, "infer": 0, "mesh": 0, "total": 0 },
  "gpu_peak_memory_mb": 0
}
```

Notes for callers:

- `bbox` and `keypoints_2d` are in the pixel space of `image` (the decoded, possibly downscaled photo), not the original; `original_width/height` give the scale.
- The model emits no per-keypoint confidences. `detection_score` (from the detector) is the only confidence; it is `null` when `box` was given.
- `expression` is returned but is zero in the released checkpoints.
- `keypoints_3d` is present only with `include_keypoints_3d`; `glb_url`, `glb_bytes` and `glb_gcs_url` only with `include_mesh` (`glb_gcs_url` only in GCS mode).
- The GLB is MHR native: y-up, body-local, meters, one named node per person, no camera applied. Fetch it with `GET /v1/results/<request_id>-p<n>.glb` (same bearer key).
- `skipped` lists detected people dropped for quality. If every candidate is dropped the request fails with that person's code and the same list in `skipped`.

### Errors

Every error is `{"error": {"code", "message", ...}}`.

- 401 `unauthorized`; 404 `not_found`; 422 `invalid_request` (bad field, both or neither of the image fields, `box` with `person_index`).
- 422 `image_unreachable` (URL refused as unsafe, non-2xx, or unreachable after retries), `image_unreadable` (not PNG, JPEG or WebP), `image_too_small` (a side under 128 px).
- 422 `no_person_found`; `too_many_people` and `person_index_out_of_range` (both carry `detected_count`).
- 422 `person_too_small` (person under 96 px tall) and `image_too_blurry` (sharpness under 25, calibrated below).
- 503 `model_unavailable` with `Retry-After: 30` (weights missing or still loading); 503 `out_of_memory` (retry).
- 500 `inference_failed`, 500 `invalid_model_output` (the output failed the MHR dimension and finiteness checks, so nothing wrong is ever returned as a body).

### GET /healthz, GET /readyz

`/healthz` is 200 while the process is up. `/readyz` is 200 once weights are loaded and warmed up, else 503 with the reason (for example the missing file).

## Environment

`API_KEY`, `GCS_BUCKET` (empty means local `OUTPUT_DIR`, default `/output`; the image sets `/app/results`), `WEIGHTS_DIR` (default `/app/checkpoints`), `SAM3D_BODY_VARIANT` (`dinov3` default, or `vith`), `SAM3D_BODY_SRC` (default `/app/sam-3d-body`), `DETECTION_THRESHOLD` (default 0.8), `IMAGE_FETCH_TIMEOUT_S`, `MODEL_LOAD_ATTEMPTS`, `MODEL_LOAD_RETRY_BASE_S`, `MODEL_LOAD_RETRY_CAP_S`. The container also needs `WEIGHTS_ROOT` (the gcsfuse mount, `/weights/sam3d-body`), which `entrypoint.sh` copies to local disk. Set `TMPDIR` to a path with room if the host's `/tmp` is small.

## Calibration

The size and blur gates were measured on real photos, not guessed: `python measure_sharpness.py <image>` prints the variance-of-Laplacian at native size and after blurs of sigma 1.5, 3 and 6. A crisp repo photo scores 509, sigma 1.5 gives 100, sigma 3 gives 7.6 and sigma 6 gives 1.1, so the gate of 25 rejects clearly soft photos and keeps ordinary ones. The table is in the `image_quality.py` docstring.

## Dependencies and licences

- SAM 3D Body code and checkpoints: SAM License (gated). Built with SAM 3D Body (Meta, SAM License). The SAM License text is staged next to the weights and copied into the container at `/app/checkpoints/SAM_LICENSE`. Anyone who receives the checkpoints receives them under the same agreement; research publications must acknowledge it; Trade Controls apply.
- MHR: Apache-2.0. Contains the Momentum Human Rig (MHR) by Meta Platforms, Inc., licensed under the Apache License 2.0.
- ViTDet-H cascade Mask R-CNN person detector and detectron2 (`a1ce2f9`): Apache-2.0.
- MoGe-2 ViT-L (`74fbce0`, camera field of view): MIT.
- DINOv3 backbone code (`6876159`, fetched with `torch.hub` upstream, baked into `$TORCH_HOME/hub/facebookresearch_dinov3_main`): DINOv3 License. Code only; no DINOv3 weights are used (the checkpoint carries its own backbone).
- No SMPL, SMPL-X, FLAME, MANO or STAR code or weights. `MOMENTUM_ENABLED=0` makes MHR load from the TorchScript `assets/mhr_model.pt`, so the `momentum` and `mhr` pip packages are not needed.

## GPU class and cost

`cloudbuild.yaml` defaults to `nvidia-rtx-pro-6000` (20 CPU, 80Gi) like the sibling workers; the 840M `dinov3` variant, ViTDet-H and MoGe-2 also fit an L4 at batch 1 (`_GPU_TYPE=nvidia-l4 _CPU=8 _MEMORY=32Gi`). Concurrency is 1 and a process lock keeps batch size 1. Min instances is 0, so a cold start copies the weights from the bucket and warms up on a neutral frame before `/readyz` goes green. A warm floor is a spend decision for the owner. Per-request timing and `gpu_peak_memory_mb` are in every response so real cost can be measured once it is live.

## Tests

CPU-only, no weights, no GPU (the Dockerfile runs them at build time):

```
cd workers/model-sam3d-body
pip install -r requirements.txt
python -m pytest -q -p no:cacheprovider
```

They run the real no-weights path (`/readyz` 503, `/v1/body` 503) and the request, image-quality, storage and MHR output-schema logic. They do not claim model output: inference is proven only once weights are staged and the worker is built.
