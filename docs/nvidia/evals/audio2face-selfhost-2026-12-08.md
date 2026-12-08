# Eval: self-hosted Audio2Face-3D (workers/model-a2f), 2026-12-08

**Status:** built and tested, not deployed. The worker, the API lane behind
`A2F_SELFHOST_URL`, the streamed digital-human rescue and the lane probe are
all committed. The deploy, and the cold, warm and parity measurements that need
the deployed service, are owner steps: this was written by an unattended runner
session, and those sessions may not submit a Cloud Build or create a Cloud Run
service. The one command that produces every measured number is in
[Measurements](#measurements). Until the service answers real visitors, the
Audio2Face-3D SDK and TensorRT are **under evaluation** everywhere we describe
them.

Work order: 871 (nvidia 21). Design: [../builds/871-self-hosted-audio2face.md](../builds/871-self-hosted-audio2face.md).
Worker: [workers/model-a2f/README.md](../../../workers/model-a2f/README.md).

## Why: the hosted lane, measured today

`https://three.ws/api/nvidia/stats`, read 2026-12-08 06:20 UTC, lane `audio2face`
(NVIDIA's hosted Audio2Face-3D function over NVCF gRPC):

| Window | Probes | Answered | Availability |
|---|---|---|---|
| 7 days | 24 | 0 | 0% |
| 30 days | 115 | 8 | 7% |

The last probe (2026-12-04) got no answer inside its timeout. A fresh warm-up
from a local server on 2026-12-08 (`GET /api/a2f?warm=1`) timed out after
8253 ms with the pinned function `945ed566-a023-4677-9a49-61ede107fd5a` listed
`ACTIVE` by NVCF. The lane is far below the protection bar (20 or more probes
at 85% or better), so it is the thing being fixed. It still keeps first
position: promotion is the owner's call.

## Licenses (read 2026-12-08, quoted)

**SDK:** `github.com/NVIDIA/Audio2Face-3D-SDK`, commit
`1ca0f02535ed774f5dbcd724a31cd486368dc783`, `LICENSE.txt`, MIT:

> Permission is hereby granted, free of charge, to any person obtaining a
> copy of this software and associated documentation files (the "Software"),
> to deal in the Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, sublicense,
> and/or sell copies of the Software

**Model:** `huggingface.co/nvidia/Audio2Face-3D-v2.3.1-James`, revision
`327d000d9f76e370014a9b7467b23ea36846b680`. Model card:

> This model is ready for commercial/non-commercial use.

> Use of this model is governed by the NVIDIA Open Model License

**NVIDIA Open Model License** (nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/):

> Subject to the terms of this Agreement, NVIDIA confirms that: Models are
> commercially usable. You are free to create and distribute Derivative
> Models. NVIDIA does not claim ownership to any outputs generated using the
> Models or Derivative Models.

> Subject to the terms and conditions of this Agreement, NVIDIA hereby grants
> to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free,
> revocable (as stated in Section 2.1) license to publicly perform, publicly
> display, reproduce, use, create derivative works of, make, have made, sell,
> offer for sale, distribute (through multiple tiers of distribution) and
> import the Model.

Conditions that apply to us: use must follow NVIDIA's Trustworthy AI terms; the
license terminates if a Guardrail in the model is bypassed (the worker runs the
model as shipped); and a redistribution of the model carries the notice
"Licensed by NVIDIA Corporation under the NVIDIA Open Model License". We do not
redistribute the weights (they stay in our bucket), and the worker README
carries the notice anyway.

**Not used:** `nvidia/Audio2Emotion-v2.2` is gated on Hugging Face (`gated:
auto`, a license click). The worker does not need it: emotion arrives as an
explicit input, the way the hosted lane already takes it from `/api/a2f`.

## What the SDK produces (from the source, not memory)

From the SDK's `docs/README.md` at the pinned commit:

- Both model families output skin geometry, tongue geometry, jaw anchor points
  and eye rotation. ARKit weights come from a **blendshape solve** on top of the
  geometry (`IBlendshapeSolver`, a GPU and a CPU version). The worker loads
  the SDK's regression blendshape bundle for skin only, with the CPU solver,
  against the model's own ARKit skin rig, so the output is blendshape weights,
  not raw vertex motion. The network itself runs on the GPU through TensorRT.
- Requirements: CUDA 12.8 or newer below 13, TensorRT 10.13 or newer below 11,
  4 GB or more of GPU memory recommended. The worker image builds on
  `nvidia/cuda:12.9.1` with TensorRT pinned to `10.13.*+cuda12.9`.
- Networks ship as ONNX and are converted to TensorRT engines with `trtexec`
  using each model's `trt_info.json`. An engine is only trusted on the GPU
  model and TensorRT version that built it, so the worker's cache key is
  exactly `<gpu>-trt<version>-<model>` and a cached engine that will not load
  is rebuilt, not trusted (`workers/model-a2f/engine_cache.py`). The build
  time on an L4 is not measured yet; the first request after the first deploy
  pays it once and writes the engine back to the bucket.

## Variant: regression v2.3.1 James, not diffusion v3.0

Both are open (v3.0 is also ungated). The choice was made on what the SDK
documents about each. It has not been measured head to head, because the GPU
that would measure it is the deploy this session may not make:

| | Regression (v2.3.1 James) | Diffusion (v3.0) |
|---|---|---|
| Inference | One frame per window at any frame rate, random access into the audio | 60 frames per one-second window, 30 kept, half-second steps |
| State | Stateless per frame | "each inference must be run sequentially", previous state passed to the next |
| Emotion | Explicit emotion vector per call, which is what `/api/a2f` already sends | Emotion data must exist for every kept frame before an inference runs |
| Identities | One per model (James) | Several in one network, selected by index |
| Output | PCA coefficients reconstructed to deltas, then the blendshape solve | Vertex deltas, then the same blendshape solve |

Regression maps directly onto the hosted contract (16 kHz in, 30 fps ARKit
weights out, one explicit emotion per clip) with no state to carry between
requests on a scale-to-zero service. Diffusion is the candidate to measure next
only if the regression parity numbers below come back poor; it would be a
second model folder and a second engine key, not a change to the API contract.

## The contract the browser consumes

`src/voice/a2f-player.js` plays `{ fps: 30, blendShapeNames, frames: [{ t, w }] }`
with `t` in seconds and `w` in 0..1, plus an optional `emotion` track. The
hosted function answers 55 channels: the 52 ARKit shapes, then `HeadRoll`,
`HeadPitch`, `HeadYaw`. The worker's names are reordered into that exact list
by `alignToHostedNames` in `api/_lib/a2f-selfhost.js`. Any hosted channel the
skin solve does not produce holds 0: the three head channels always (the SDK
does not output head rotation, a known parity gap), and any shape the rig
lacks. The response carries
`source: "selfhost"` so a reader can tell which lane animated a line. The
player needs no change, which `tests/a2f-selfhost-lane.test.js` pins.

## Lane order

1. The hosted function, unless its breaker is open.
2. Ours, only after the hosted call failed, returned an unusable track, or was
   skipped because its breaker is open or it has no key. A breaker-open
   request goes straight to ours without waiting for a hosted timeout.
3. The amplitude track computed from the audio, exactly as before.

With `A2F_SELFHOST_URL` unset the lane does not exist for a request: the
"behaves exactly as before" block in `tests/a2f-selfhost-lane.test.js` and the
digital-human suite prove it, including that the hosted lane gets the same
request it always got.

## Measurements

Not taken yet. The service does not exist in the project
(`gcloud run services describe three-ws-a2f --region europe-west4` answers
"Cannot find service"), the `a2f-worker-key` secret does not exist, and the
weights are not staged. After the owner runs the first-deploy steps 1 to 3 in
the worker README, one command measures everything this eval needs:

```bash
A2F_SELFHOST_URL=$(gcloud run services describe three-ws-a2f --region europe-west4 \
    --project aerial-vehicle-466722-p5 --format='value(status.url)') \
A2F_SELFHOST_KEY=$(gcloud secrets versions access latest --secret a2f-worker-key \
    --project aerial-vehicle-466722-p5) \
node scripts/nvidia-a2f-selfhost-eval.mjs
```

It writes `docs/nvidia/evals/audio2face-selfhost-<date>.json` (every sample)
and `docs/nvidia/evals/audio2face-selfhost-<date>-results.md` (the tables):

- **Cold:** 5 requests, each on a new revision made by a config-only
  `--update-env-vars` bump, so each one starts an instance; a sample only
  counts when the worker reports it as its first request.
- **Warm:** 30 sequential requests each on 2, 8 and 20 second clips (p50, p95,
  max, and the worker's own inference time).
- **Parity:** 12 NVIDIA Magpie clips through the hosted function and ours,
  per-channel Pearson correlation and mean absolute difference over the 55
  hosted channels, with mouth and jaw channels reported apart. Clips where the
  hosted function does not answer are listed and excluded; at today's hosted
  availability the run may need repeating to collect ten answered clips.
- **Cost per request** from the measured busy seconds at the europe-west4 list
  prices, including Cloud Run's billed idle tail.

What a visitor gets on a cold request: the API gives our lane whatever is left
of a 55 second window (`selfhostBudgetMs`). If the instance start, model load
and engine copy take longer than that, that one line plays the amplitude mouth
and the next line, on the now warm instance, gets real animation. No
minimum-instance floor and no keep-warm call are added.

The lane probe (`audio2face_selfhost`, every 360 minutes) animates a real
Magpie clip through the worker, so on a scaled-to-zero service most probes pay
a cold start; the probe detail says when one did. At the list prices in the
eval script (L4 plus 4 vCPU and 16 GiB, instance-based billing) a cold probe
with Cloud Run's 15 minute idle tail is roughly 960 billed seconds, about
$0.28, so four probes a day are about $1.10 a day of GCP credit.

## Serving ours first: the change, for the owner to approve or not

Not applied. With both lanes configured, this skips the hosted call and lets
ours serve every line (the hosted lane then only answers if ours is unset), in
`api/a2f.js`:

```diff
-	const useA2f = animate && a2fBreaker.allow();
+	const useA2f = animate && !a2fSelfhostConfigured() && a2fBreaker.allow();
```

and, for the one-shot JSON path in the same file:

```diff
-	if (!a2fBreaker.allow()) {
+	if (a2fSelfhostConfigured() || !a2fBreaker.allow()) {
```

Approve it on the measured numbers: warm p95 under the hosted lane's per-clip
budget, cold starts the visitor can live with, and mouth-channel correlation
close enough that a switch mid-conversation is not visible.

## Verified in this session

- Worker suite (GPU-free, the native process replaced by a protocol-identical
  double): 39 passed. API suites `tests/a2f-selfhost-lane.test.js`,
  `tests/digital-human-stream-selfhost.test.js`,
  `tests/nvidia-lane-a2f-selfhost.test.js`, `tests/a2f-parity.test.js`: 39
  passed. `npm run check:vendored`: OK.
- A local server built from this tree answers `/api/nvidia/stats` with
  `audio2face_selfhost` beside `audio2face` (model
  `audio2face-3d-v2.3.1-james`, kind `gpu`, cadence 360, "not probed yet").
- `/demos/audio2face` in Chromium with the variable unset: the hosted warm-up
  timed out, the face played the amplitude track, no console errors.
