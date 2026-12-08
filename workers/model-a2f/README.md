# model-a2f: self-hosted Audio2Face-3D (speech to facial animation)

Our own Audio2Face-3D service on a Cloud Run NVIDIA L4. It runs NVIDIA's open
[Audio2Face-3D SDK](https://github.com/NVIDIA/Audio2Face-3D-SDK) (MIT, pinned
at commit `1ca0f02535ed774f5dbcd724a31cd486368dc783`) with the
[Audio2Face-3D v2.3.1 James](https://huggingface.co/nvidia/Audio2Face-3D-v2.3.1-James)
regression model (revision `327d000d9f76e370014a9b7467b23ea36846b680`), and
answers 16 kHz speech with the same 30 fps ARKit blendshape track the hosted
NVIDIA function gives the browser.

It is the second lane behind the hosted function, not a replacement:
`api/a2f.js` and the digital-human stream call it only when
`A2F_SELFHOST_URL` is set and the hosted call failed or was skipped
(`api/_lib/a2f-selfhost.js`). With the variable unset nothing changes.

Licensed by NVIDIA Corporation under the NVIDIA Open Model License (the
model). The SDK is MIT. Eval, license quotes and the variant decision:
[docs/nvidia/evals/audio2face-selfhost-2026-12-08.md](../../docs/nvidia/evals/audio2face-selfhost-2026-12-08.md).

## API

`POST /animate`, `Authorization: Bearer <API_KEY>`

```json
{ "audio": "<base64 little-endian s16 mono PCM>", "sampleRateHz": 16000,
  "emotion": { "joy": 0.8, "amazement": 0.2 } }
```

`emotion` is optional (null or missing means the neutral default, all zeros,
which is what the SDK sample sends). Names are the network's ten explicit
emotions: amazement, anger, cheekiness, disgust, fear, grief, joy, outofbreath,
pain, sadness. Unknown names and non-numbers are ignored; values clamp to 0..1.

```json
{ "ok": true, "fps": 30, "blendShapeNames": ["eyeBlinkLeft", "..."],
  "frames": [{ "t": 0.0, "w": [0.01, "..."] }], "durationSec": 2.0,
  "model": "audio2face-3d-v2.3.1-james", "gpu": "NVIDIA L4", "tensorrt": "10.13.3",
  "engine": { "key": "nvidia-l4-trt10.13.3-james-v2.3.1", "source": "bucket",
              "buildMs": null, "cacheWrite": null },
  "timings": { "inferenceMs": 41.2, "totalMs": 59, "waitedForEngineMs": 0 },
  "instance": { "requests": 1, "uptimeSec": 37 } }
```

`instance.requests == 1` marks the request that started the instance (a cold
start). The API reorders `blendShapeNames` into the hosted 55-channel list.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_sample_rate`, `bad_audio`, `audio_too_short` | Refused before the GPU (under 0.1 s is too short) |
| 401 | | Missing or wrong bearer |
| 413 | `audio_too_long` | Over `A2F_MAX_SECONDS` (60) |
| 503 | `engine_starting` | The engine is still loading or building after `A2F_ENGINE_WAIT_S` |
| 503 | `engine_unavailable` | Boot failed; `message` carries the reason (and the rebuild's, when one was tried) |
| 502 | `inference_failed` | The SDK answered an error; the next request still works |

`GET /health` (and `/`) is 200 with the engine key once ready, 503 before.

## How it works

```
main.py (FastAPI)          request validation, emotion mapping, restart-on-crash
  engine_cache.py          run folder + TensorRT engine cache (below)
  native_proc.py           client for the long-lived native process
    a2f-serve (native/)    the SDK: regression bundle, skin solver on CPU, 30 fps
```

`native/a2f_serve.cpp` is loaded once per instance and speaks a line protocol
on stdin/stdout (documented at the top of the file): `READY` with the pose
names, then `ANIMATE <samples> <emotions> ...` followed by float32 PCM, answered
by `FRAMES` or `ERROR`. A process that dies mid-request is restarted and the
request retried once.

### Weights and the TensorRT engine cache

Weights are never downloaded on the request path or at boot. The bucket
`gs://three-ws-model-weights` is mounted with Cloud Storage FUSE at `/weights`:

```
gs://three-ws-model-weights/audio2face-3d/
  james-v2.3.1/              the model, staged once by cloudbuild.weights.yaml
  engines/<gpu>-trt<trt>-<model>/network.trt
                             e.g. engines/nvidia-l4-trt10.13.3-james-v2.3.1/
```

An engine only runs on the GPU model and TensorRT version that built it, so
the cache key is exactly those plus the model version. On boot the worker
links the model files into a local run folder and copies the cached engine in.
On a miss, or when the cached engine will not load, `trtexec` builds one from
`network.onnx` with the flags the model's own `trt_info.json` carries (about
150 s on an L4) and writes it back to the cache. A failed cache write is
reported in `engine.cacheWrite` and logged; it never fails the request.
Requests that arrive during a build wait for it (up to `A2F_ENGINE_WAIT_S`).

The bucket is in us-central1 and the service in europe-west4, so the boot
reads (about 200 MB of model plus the engine) cross regions once per cold
start. That is a deliberate trade for keeping one weights bucket.

### Why europe-west4

The protected self-hosted TRELLIS lane holds its L4 in us-central1
(`docs/ops/forge-protected-lanes.md`). This service never competes with it for
GPU quota.

## Environment

| Variable | Default | |
|---|---|---|
| `API_KEY` | | Bearer the API sends (secret `a2f-worker-key`) |
| `A2F_WEIGHTS_DIR` | `/weights/audio2face-3d/james-v2.3.1` | The staged model |
| `A2F_ENGINE_CACHE_DIR` | `/weights/audio2face-3d/engines` | Engine cache root |
| `A2F_RUN_DIR` | `/tmp/a2f-run` | Local run folder |
| `A2F_SERVE_BIN` | `/opt/a2f/bin/a2f-serve` | The native process |
| `A2F_MAX_SECONDS` | `60` | Longest clip accepted |
| `A2F_ENGINE_WAIT_S` | `900` | How long a request waits for a loading engine |
| `A2F_TRT_BUILD_TIMEOUT_S` | `1800` | trtexec ceiling |

## First deploy

All commands run from the repo root, project `aerial-vehicle-466722-p5`.

1. Stage the weights (idempotent, runs on Cloud Build, nothing lands locally):

   ```bash
   TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit --no-source \
     --config workers/model-a2f/cloudbuild.weights.yaml \
     --project aerial-vehicle-466722-p5 --region europe-west4
   ```

2. Create the shared key once:

   ```bash
   openssl rand -hex 32 | gcloud secrets create a2f-worker-key --data-file=- \
     --project aerial-vehicle-466722-p5
   gcloud secrets add-iam-policy-binding a2f-worker-key --project aerial-vehicle-466722-p5 \
     --member=serviceAccount:avatar-reconstruction-sa@aerial-vehicle-466722-p5.iam.gserviceaccount.com \
     --role=roles/secretmanager.secretAccessor
   gcloud secrets add-iam-policy-binding a2f-worker-key --project aerial-vehicle-466722-p5 \
     --member=serviceAccount:three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com \
     --role=roles/secretmanager.secretAccessor
   ```

3. Build and deploy (min 0, max 1, L4, europe-west4):

   ```bash
   TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit workers/model-a2f \
     --config workers/model-a2f/cloudbuild.yaml \
     --project aerial-vehicle-466722-p5 --region europe-west4 \
     --substitutions=SHORT_SHA=$(git rev-parse --short HEAD)
   ```

   The first request after the first deploy builds the engine and writes it to
   the cache; every later cold start copies it.

4. Measure (5 cold, 30 warm on 2, 8 and 20 s clips, parity on 12 clips) and
   write the results file the eval doc quotes:

   ```bash
   A2F_SELFHOST_URL=$(gcloud run services describe three-ws-a2f --region europe-west4 \
       --project aerial-vehicle-466722-p5 --format='value(status.url)') \
   A2F_SELFHOST_KEY=$(gcloud secrets versions access latest --secret a2f-worker-key \
       --project aerial-vehicle-466722-p5) \
   node scripts/nvidia-a2f-selfhost-eval.mjs
   ```

5. Wire the API to it:

   ```bash
   gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
     --update-env-vars A2F_SELFHOST_URL=<the URL from step 4> \
     --update-secrets A2F_SELFHOST_KEY=a2f-worker-key:latest
   ```

## Tests

GPU-free: the native process is replaced by `testdata/fake_a2f_serve.py`, a
protocol-identical double, so the engine cache, validation, emotion mapping,
crash restart and response shape are the real code.

```bash
cd workers/model-a2f
uvx --with fastapi==0.115.6 --with httpx==0.28.1 --with numpy --with pydantic --with pytest \
  pytest -q -p no:cacheprovider
```

The API side is covered by `tests/a2f-selfhost-lane.test.js`,
`tests/digital-human-stream-selfhost.test.js`,
`tests/nvidia-lane-a2f-selfhost.test.js` and `tests/a2f-parity.test.js`.

`worker_security.py` is vendored byte-identical from the other workers
(`npm run check:vendored`).
