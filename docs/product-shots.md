# Product Shots: generative scenes around a product that is never redrawn

**Page:** [/product-shots](https://three.ws/product-shots) · **Free preview:** `POST /api/product-shot` · **Paid:** `POST /api/x402/product-shot` · **MCP tool:** `product_shot`

Image generators redraw the product. The label drifts, the stitching changes, a
logo turns into a plausible smudge, and a listing built on that image is false
advertising. Product Shots paints the scene and never the product: the real
render of your GLB is put back through its mask, bit for bit, and the image is
refused if a single product pixel moved.

## How it works

1. **Compose.** Your browser loads the GLB with three.js and places it in one of
   four layouts that carry blocking geometry (tabletop, podium, shelf, floor).
   It renders three passes with one camera at one size: the beauty pass (the
   product alone, RGBA, alpha is the mask), a depth pass (near is bright) and a
   lit scene on flat grey that the edge pass is traced from.
2. **Generate.** The worker paints the surroundings with SDXL base conditioned
   by a depth ControlNet and a Canny ControlNet, so the table, wall and plinth
   land where the blocking geometry says and the product keeps its footprint.
3. **Hero lock.** Pixels inside the hard mask (alpha at or above 0.5) are the
   clean beauty render. The relight (contact and cast shadows tinted from the
   generated surroundings) and the optional copy line only touch pixels outside
   the mask.
4. **Measure.** SSIM is computed inside the mask on the decoded output PNG
   against the clean render. Below 0.98 the request fails with
   `422 fidelity_below_threshold` and nothing is returned or charged.

SSIM is about 1.0 by construction. That is the point: the check is an end to end
guard on the decoded file, so a future change to the compositor, the encoder or
the relight cannot silently start touching the product.

## Using it

Open [/product-shots](https://three.ws/product-shots), drop a GLB (or use the
sample), pick a layout, angle and size, describe the scene and press **Free
preview**. The Product, Depth and Edges tabs show exactly what the model will be
conditioned on before anything is generated. **Full render** is the paid lane.

Sizes come from the [Use it anywhere](https://three.ws/gallery) studio so a shot
matches a platform: 1:1 at 1024 by 1024, 4:5 at 896 by 1120, 16:9 at 1344 by 768
and 9:16 at 768 by 1344.

### Batch CSV

Paste or load a CSV with a `prompt` column and optional `aspect` (or
`aspect ratio`) and `copy_line` columns, up to 24 rows. Each row is rendered as
its own shot from the same product. Example:

```
prompt,aspect,copy_line
a sunlit marble kitchen counter,1:1,Fresh start every morning
a mossy forest floor in dappled light,4:5,Made for the outdoors
a minimalist concrete studio with a soft shadow,16:9,Quiet design
a night street with neon reflections,9:16,After dark
a warm wooden shelf in a bookstore,1:1,Take it home
```

The copy line is set in the free band above or below the product. If the product
fills the frame, or the line is longer than 90 characters, the shot is refused
with a message instead of drawing over the product.

## API

Free preview, watermarked, at most 512 pixels on the long side, rate limited:

```
POST /api/product-shot
{ "prompt": "...", "beauty": "<base64 png>", "depth": "<base64 png>", "edges": "<base64 png>",
  "seed": 7, "copy_line": "Fresh start", "source_sha256": "<sha256 of the glb>", "source_name": "mug.glb" }
```

Full size, $0.08 USDC per image over x402 (Solana first, Base also accepted):

```
POST /api/x402/product-shot      same body, steps 10 to 40 (default 28)
```

The handler runs before settlement, so a rejected or failed render is never
charged. A request without a payment header returns the standard `402` challenge
(the scheme, price and accepted networks) and nothing else. The response carries
the master PNG, derived webp and jpeg, the measured fidelity and the credential.

The passes must share one size, a multiple of 8 with the long side from 512 to
1344. Anything else is a `400 invalid_request` that names the fix.

## Content credentials

Every paid image is signed. The credential is keyed by the sha256 of the final
PNG bytes and its lineage names the source asset (`source-glb:sha256:<hash>`
and `source-name:<name>`). It is stored and verified by the same provenance
system as every other three.ws asset: `GET /api/provenance?hash=<sha256>` and the
`verify_provenance` MCP tool, or drop the downloaded PNG on the **Verify** panel
of the page, which hashes it in your browser and asks the API.

## MCP

`product_shot` takes the same fields as the paid endpoint and is priced at $0.08
in the tool price table. An agent has no browser, so it must supply the three
rendered passes; the studio page is the place to render them. The result is the
image, the fidelity and the credential.

## Models, and why not FLUX

- SDXL base 1.0 (OpenRAIL++-M, commercial use allowed).
- Depth and Canny SDXL ControlNets (Apache-2.0).
- The fp16-fix VAE (MIT).

FLUX.1 schnell is Apache-2.0 but there is no commercially licensed depth or edge
control path for it: the control weights that exist are non-commercial. A lane
that sells images cannot sit on them, and FLUX dev is excluded outright. SDXL
with two Apache-2.0 ControlNets is the commercially clean combination, so that
is what ships. If a licensed FLUX control path appears it is a drop-in change of
`SDXL_MODEL` and the two ControlNet ids.

## Running and deploying the worker

The worker lives in [workers/product-shot](../workers/product-shot/README.md) as
its own Cloud Run service (L4 GPU, minimum instances 0, pinned build service
account). The API reads `GCP_PRODUCT_SHOT_URL` and `GCP_RECONSTRUCTION_KEY`; when
they are unset the preview endpoint answers `503 unconfigured` and the page says
so. Deploy:

```
gcloud builds submit --config workers/product-shot/cloudbuild.yaml workers/product-shot \
  --project aerial-vehicle-466722-p5 --region us-central1 --substitutions=SHORT_SHA=$(git rev-parse --short HEAD)
gcloud run services update three-ws-api --region us-central1 --update-env-vars GCP_PRODUCT_SHOT_URL=<service url>
```

Credential issuance needs `ATTEST_AGENT_SECRET_KEY` and object storage on the API
service; without them the image is still returned and the response says no
credential was issued.

## Measured results (2026-12-02)

Twenty real generations on the deployed Cloud Run GPU worker (`product-shot-service`,
L4, device `cuda`): five hero products (a toy car, sunglasses, a cowboy hat, hoop
earrings, a knit beanie) times the four layouts (tabletop, podium, shelf, floor),
seeds 1001 to 1020, 1024x1024, 30 steps.

- All 20 returned HTTP 200. SSIM inside the product mask is 1.0 on every one
  (threshold 0.98). Each downloaded PNG was re-measured outside the worker: the
  largest per-channel difference between the final image and the beauty render
  inside the mask is 0, over 212,849 mask pixels on the car.
- The 1.0 is by construction: the lock copies the beauty pixels back through the
  mask. The measurement is the end-to-end guard on the decoded output, so a later
  step that touched those pixels would fail the shot with `422`.
- The scene is genuinely generated. Outside the mask the mean absolute difference
  from the source render (transparent areas read as black) is 122 to 160 on a 0 to
  255 scale.
- Generation takes 22 to 28 seconds per image on the L4 once warm (the first call
  also paid the cold start, 56 s end to end).
- The page batch ran the five-row sample CSV in a real browser against the same
  worker: 5 of 5 sets returned in 330 s (the browser renders each row's passes in
  software GL, which dominates). The free preview is 512 px and watermarked.
- Content credential: a full-tier render's PNG, saved to disk, hashes to a
  credential that `GET /api/provenance?hash=` reports as `verified`, with the
  prompt, model and lineage (`source-glb:sha256:`, `source-name:`). A copy with a
  single byte changed returns `unknown`. This proof used a throwaway issuer key and
  an S3-compatible emulator, not the production issuer.
- Not measured: how good the generated scene looks to a person. The lock
  guarantees the product, not the taste of the background.

## Tests

`npm test -- tests/product-shot.test.js tests/product-shots-batch-csv.test.js tests/product-shots-pay-text.test.js`
for the API and the CSV parser, and `python -m pytest -q` inside
`workers/product-shot` for the compositor, the lock, the copy line and the HTTP
contract.
