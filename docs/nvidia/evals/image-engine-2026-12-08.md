# Self-hosted reference-image engine: evaluation, 2026-12-08

Status: **built, tested, not yet deployed.** The worker, the ladder rung, the
shadow run, the `/nvidia` lane and the bench are in the tree. The L4 numbers
below are pending. They come from one owner-run command, because Cloud Build
and Cloud Run deploys are owner-gated for the session that built this. No
number in this file is estimated: every empty cell is filled by the bench's
`image-engine-2026-12-08-results.md`, which is written next to this file.

Order: `prompts/awaiting-owner/870-nvidia-20-self-hosted-image-engine.md`.

## Why

Text to 3D in Forge is two steps: a reference image, then the mesh. The mesh
step runs on our own GPUs. The image step ran entirely on other people's
quota: Vertex Imagen 403 (billing hold), the Hugging Face routes 402
(credits), NVIDIA NIM FLUX timing out, no Replicate token, and a keyless rung
that allows about one image per 45 seconds for the whole site (measured
2026-11-26). An open-weights model on one of our own NVIDIA L4s removes that
dependency.

## State on 2026-12-08 (step 0)

- Production `three-ws-api` reported version 1.5.2 at commit `0167aacb7`.
- `/api/nvidia/stats` answered, with its lane probes last written on
  2026-12-04. No image lane existed on it.
- No image worker existed under `workers/` (`ls workers | grep -iE "image|flux|sana"` was empty).
- The ladder (`api/_mcp3d/text-to-image.js`): Vertex, NIM FLUX.2 klein,
  Hugging Face fal-ai and WaveSpeed, Livepeer (dark), Pollinations (keyless,
  protected in position), Replicate (no token). One shared budget,
  `TEXT_TO_IMAGE_BUDGET_MS`, default 60 s.

## Candidates

Both repos are ungated, so the weights sync needs no Hub token. Each is pinned
to a commit in `workers/model-image/engine_policy.py`.

### A. NVIDIA SANA-Sprint 1.6B, 1024 px (chosen, pending the bench)

- Repo: `Efficient-Large-Model/Sana_Sprint_1.6B_1024px_diffusers` at
  `19683c58b7ea290e55cedd8950ae1d86ada7ef96`. Published by NVIDIA (NVlabs and
  MIT Han Lab).
- License, quoted from the model card: "License: Apache License 2.0.
  Additional Information: Gemma Terms of Use ... for Gemma-2-2B-IT, Gemma
  Prohibited Use Policy". The diffusion transformer and VAE are Apache-2.0,
  which permits commercial hosted use. The text encoder is Google's
  Gemma-2-2B-IT, which is under the Gemma Terms of Use. Those terms allow
  commercial use and hosting, and they carry a prohibited-use policy that our
  existing content-safety lane already enforces on prompts.
- License check, 2026-12-08, at the pinned commit: the repo's `README.md`
  front matter says `license: apache-2.0` and its `LICENSE` file is the
  Apache License 2.0 text. NVIDIA's NSCL v2-custom license, flagged in
  `docs/nvidia-showcase-research.md`, covers the original SANA checkpoints,
  not this SANA-Sprint diffusers release.
- Pipeline: `SanaSprintPipeline` (`SanaTransformer2DModel`, `AutoencoderDC`,
  `SCMScheduler`, `Gemma2Model`), 2 steps, about 9.7 GB of weights in bf16.
  This leaves most of the L4's 24 GB free.

### B. Black Forest Labs FLUX.2 [klein] 4B

- Repo: `black-forest-labs/FLUX.2-klein-4B` at
  `e7b7dc27f91deacad38e78976d1f2b499d76a294`.
- License, quoted from the model card: "Open weights available for commercial
  use under the Apache 2.0 license", and "The FLUX.2 [klein] 4B model fits in
  ~13GB VRAM". The 9B sibling is non-commercial and was not considered.
- Pipeline: `Flux2KleinPipeline` (`Flux2Transformer2DModel`,
  `AutoencoderKLFlux2`, `Qwen3ForCausalLM` text encoder), distilled
  (`is_distilled: true`): 4 steps, guidance 1.0. About 16 GB in diffusers
  form. The duplicate root single-file checkpoint and the sample JPEGs are not
  synced. This is the model family the hosted NIM rung serves, so it is the
  like-for-like comparison.

### Considered and not run

- FLUX.1 [dev]: non-commercial license. Dropped.
- FLUX.1 [schnell]: Apache-2.0, but 12B parameters plus the T5 encoder is
  tight on 24 GB without offload, and klein 4B supersedes it.
- `nvidia/Cosmos-Predict2-2B-Text2Image`: NVIDIA Open Model License, which
  permits commercial use. It is a world-model checkpoint tuned for physical
  scenes, not for a single clean subject on a plain background, so SANA-Sprint
  is the NVIDIA candidate.

### The choice

**SANA-Sprint 1.6B** is the deployed default (`IMAGE_MODEL=sana-sprint-1.6b`):

- it is NVIDIA-published;
- it is the smaller download, so it gives the shortest cold load;
- it draws a 1024 px image in two steps, so it should give the shortest warm
  time;
- its license qualifies.

This is provisional. If the bench shows klein 4B with a judge score more than
10 points higher at a warm p50 under 10 s, klein is the better engine. Then
switch with one config-only command:
`gcloud run services update model-image --region us-east4 --update-env-vars IMAGE_MODEL=flux2-klein-4b`.
The decision, and the reason for it, goes in the Results section below.

## Where it runs, and why it cannot starve TRELLIS

- Cloud Run service `model-image` in **`us-east4`**, one L4, minimum instances
  0, maximum 1, no zonal redundancy, 8 vCPU, 32 GiB, concurrency 4
  (`workers/model-image/cloudbuild.yaml`).
- The protected `trellis_selfhost` lane runs in `us-central1`. Cloud Run GPU
  allocation is counted per region, so a service in `us-east4` cannot take
  TRELLIS's L4. On 2026-12-08 the project's L4 quota in `us-east4` was 8 with
  0 in use (`gcloud compute regions describe us-east4`).
- At most one instance, so the worst case is one L4 billed while it serves.
  It scales to zero after Cloud Run's idle window. No keep-warm call exists.
- Weights are read from `gs://three-ws-model-weights/image/<model>/` (synced
  once by `cloudbuild.weights.yaml`), streamed to the GPU by the NVIDIA
  Run:ai Model Streamer, and never fetched from the Hub (`HF_HUB_OFFLINE=1`).

## How it is wired (shipped)

- **Last rung, behind the keyless one.** `textToImage` reaches the engine
  only after the walk threw and the keyless rung was part of it: it failed,
  or it was parked on a wait it stated. Even then it runs only while the
  budget left holds the engine's start-up. A warm engine needs 15 s
  (`WARM_NEED_MS`). A cold one needs `IMAGE_ENGINE_COLD_START_MS` (default
  150 s, to be replaced by the measured cold p95 below), so a cold engine is
  skipped on the default 60 s budget instead of holding the caller.
  Warmth is read from Cloud Monitoring and from a ten-minute marker after
  each success.
- **Unset means absent.** With `MODEL_IMAGE_URL` unset there is no rung, no
  breaker key, no shadow, and `imageLadderRungs()` lists exactly the rungs it
  listed before (`tests/text-to-image-selfhost-rung.test.js`, 13 tests,
  including "keyless says wait 45 s, the engine answers" and the unchanged
  rung order).
- **Shadow.** 5% of served prompts (`IMAGE_ENGINE_SHADOW_RATE`) are replayed
  on the engine in the background with the same prompt and seed. The images
  are stored under `reference-images/selfhost/shadow/`, checked for blank
  frames, and recorded as `forge_lane_probes` rows under
  `image_selfhost_shadow`. They are never served.
- **Visible.** The `image_selfhost` lane on `/api/nvidia/stats` and `/nvidia`
  shows the health probe (read only while an instance is up, so it never
  wakes the engine), shadow success over 7 days, the image-ok rate and the
  generation p50 (`tests/nvidia-lane-image-selfhost.test.js`).

## Method

`node scripts/nvidia-image-engine-bench.mjs` (prompts, seeds and scoring:
`scripts/lib/image-engine-bench.mjs`, unit tested in
`tests/image-engine-bench.test.js`):

- **Prompts.** 30 fixed prompts in Forge's shapes: 8 characters, 8 props,
  7 creatures and 7 vehicles. Each has its own fixed uint32 seed. Every
  prompt is passed through `enhanceFluxPrompt`, exactly as the ladder does
  before any rung sees it.
- **Cold.** Five per candidate. Each sample bumps the revision with a
  config-only env update, waits until Cloud Monitoring shows no instance for
  four minutes, then sends one request. It records the caller's round trip,
  the instance's own process-start-to-ready time (`load_ms`), and whether the
  worker flagged the answer `cold`.
- **Warm.** The 30 prompts in order on the same instance: GPU generation
  time, round trip and peak VRAM.
- **Quality.** Each image goes through the ladder's own two checks:
  `isBlankFrame`, then the reference-image judge `validateForgeImage`, which
  asks the vision lane for one clean, centred subject. Score is usable over
  judged. A judge that failed open is counted as unjudged, never as usable.
- **Determinism.** The first three prompts are generated again. Same seed,
  same model and same revision must give identical PNG bytes.
- **Keyless side by side.** The same 30 enhanced prompts with the same seeds,
  folded to the keyless rung's 31-bit range, are sent to the keyless rung's
  own request (`image.pollinations.ai`, model `flux`, 1024x1024). The calls
  are paced 46 s apart to respect its free tier, honour its `Retry-After`,
  and are judged the same way.

## Results

Pending the owner run (the commands are under "To finish" below). The bench
writes `image-engine-2026-12-08.json` and `image-engine-2026-12-08-results.md`
beside this file. The results file holds these tables:

- **Per candidate on the L4.** Columns: cold round trip p50 and max, instance
  load p50, warm generation p50 and p95, warm round trip, VRAM peak, success,
  judge score, determinism.
- **Side by side with the keyless rung.** Round trip, success and judge score
  for each lane.
- **Per prompt.** Every one of the 30 prompts, with each lane's verdict and
  time.

After the run, copy the two summary tables here and record the choice. Then
set the measured cold p95 as the admission number:
`gcloud run services update three-ws-api --region us-central1 --update-env-vars=IMAGE_ENGINE_COLD_START_MS=<cold p95 ms>`.

## Shadow results

Pending the API deploy with `MODEL_IMAGE_URL` set. Once it has run for a
week, `/api/nvidia/stats` (lane `image_selfhost`) carries:

- shadow runs over 7 days;
- the success rate;
- the share of images that were not blank;
- the generation p50.

Record them here with the date read.

## Promotion: the owner's decision, not applied

Today the engine is taken only after the keyless rung failed or stated a wait.
To try it **ahead** of the keyless rung, whenever it is admitted (warm, or
with enough budget for a cold start), insert this one line in `walkLadder` in
`api/_mcp3d/text-to-image.js`, directly above the
`// ── Pollinations, keyless ─` comment:

```js
	if (imageEngineUrl() && (await imageEngineAdmission(remaining() - reserve)).admit) { const served = await attemptRung('selfhost', IMAGE_RUNG_KEYS.selfhost, () => imageEngineGenerate(prompt, { aspectRatio, seed: hasSeed ? seed : undefined, timeoutMs: remaining() - reserve })); if (served) return served; }
```

The patched file parses (`node --check`). If the engine fails, the walk falls
through to the keyless rung, which keeps its reserved slice of the budget.

Promote only if all three hold:

- the warm judge score is at least the keyless rung's;
- shadow success is 95% or better over a week;
- the cold p95 fits the budget the callers pass.

Promoting also means moving the engine's entry in `imageLadderRungs()` (in
`api/_lib/image-rung-breaker.js`) above `pollinations`. It also means
updating the rung-order tests that pin the current order.

## To finish (owner)

The same commands are in
`prompts/finish/_context/production-100-OWNER-ACTIONS.md`.

1. Sync both candidates' weights with `cloudbuild.weights.yaml` (commands in
   `workers/model-image/README.md`).
2. Build, test in the image, and deploy with `cloudbuild.yaml`
   (`SHORT_SHA=$(git rev-parse --short HEAD),_IMAGE_MODEL=sana-sprint-1.6b`).
3. Run the bench: `node scripts/nvidia-image-engine-bench.mjs` (about three
   hours of wall clock, mostly waiting for scale to zero).
4. Point the API at the engine:
   `gcloud run services update three-ws-api --region us-central1 --update-env-vars=MODEL_IMAGE_URL=https://model-image-640161447216.us-east4.run.app`.
5. Live check, at most three generations: park the keyless rung on a stated
   wait, then submit one text-to-3D job in `/forge`. The reference image
   should come from `selfhost` and the job should finish with a GLB.
