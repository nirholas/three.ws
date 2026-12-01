# product-shot worker

GPU worker behind Product Shots (`/product-shots`, `POST /api/x402/product-shot`, MCP `product_shot`).
It paints a scene around a hero product and puts the real product pixels back, so the product is never hallucinated.

## What it does

`POST /generate` takes three PNG passes rendered in the browser with three.js, all at one size:

- `beauty_b64`: RGBA, the product alone. Alpha is the mask.
- `depth_b64`: scene depth (product plus blocking geometry), near is bright.
- `edges_b64`: the lit scene on flat grey. A Canny pass is traced from it.

Pipeline: SDXL base 1.0 conditioned by two SDXL ControlNets (depth and canny) paints the surroundings.
`compose.hero_lock` then pastes the beauty pixels inside the mask bit for bit, relights only the pixels outside
it (cast and contact shadows tinted from the generated ring colour), and an optional copy line is set in the
free band above or below the product. SSIM inside the mask is measured on the decoded output PNG against the clean
render. Below 0.98 the request fails with `422 fidelity_below_threshold` and nothing is returned.

Sizes are multiples of 8 with the long side 512 to 1344.

## Models and licences

- `stabilityai/stable-diffusion-xl-base-1.0`: OpenRAIL++-M, commercial use allowed.
- `diffusers/controlnet-depth-sdxl-1.0` and `diffusers/controlnet-canny-sdxl-1.0`: Apache-2.0.
- `madebyollin/sdxl-vae-fp16-fix`: MIT.

FLUX.1 schnell is not used: the available FLUX control weights are non-commercial, so there is no commercially
licensed control path. FLUX dev is excluded. See `docs/product-shots.md`.

## Environment

`API_KEY` (bearer, required), `WEIGHTS_DIR`, `SDXL_MODEL`, `DEPTH_CONTROLNET`, `CANNY_CONTROLNET`, `VAE_MODEL`,
`PRODUCT_SHOT_DEVICE` (`cuda` or `cpu`), `MAX_CONCURRENT`, `PRELOAD`, `USE_FP16_FILES`.
The API side reads `GCP_PRODUCT_SHOT_URL` and `GCP_RECONSTRUCTION_KEY`.

## Tests

```
python -m pytest -q
```

`test_compose.py` covers the lock, relight, fidelity and copy line. `test_app_contract.py` covers auth,
validation and the response with a deterministic test double for the diffusion step only.

## Deploy

New standalone service, min instances 0, L4 GPU, pinned build service account:

```
gcloud builds submit --config workers/product-shot/cloudbuild.yaml workers/product-shot \
  --project aerial-vehicle-466722-p5 --region us-central1 --substitutions=SHORT_SHA=$(git rev-parse --short HEAD)
gcloud run services update three-ws-api --region us-central1 --update-env-vars GCP_PRODUCT_SHOT_URL=<service url>
```

`worker_security.py` and `tracing.py` are vendored byte-identical (`npm run check:vendored`).
