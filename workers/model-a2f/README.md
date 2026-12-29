# model-a2f

Turns speech into face animation. Send a clip of someone talking and get weights for the 52 ARKit face shapes, 30 times per second. It runs NVIDIA's [Audio2Face-3D v2.3.1 James](https://huggingface.co/nvidia/Audio2Face-3D-v2.3.1-James) model on your own GPU, through the open [Audio2Face-3D SDK](https://github.com/NVIDIA/Audio2Face-3D-SDK) and TensorRT.

**Read the [licences](#licences) before commercial use or before you share the image.**

## Run it

You need Linux, Docker with the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), and an NVIDIA GPU of the Turing generation (2018) or newer. NVIDIA recommends 4 GB of GPU memory or more.

Download the model, about 220 MB. This needs only Python 3.10 or newer and no account:

```bash
python3 workers/model-a2f/download_weights.py weights
```

Build and start the service:

```bash
docker build -t model-a2f workers/model-a2f
docker run --rm --gpus '"device=0"' -p 127.0.0.1:8080:8080 -e API_KEY=dev \
  -v "$PWD/weights:/weights:ro" -v a2f-engines:/engines model-a2f
```

The first start builds a TensorRT engine for your GPU, which takes minutes. It is kept in the `a2f-engines` volume, so later starts skip that. The service is ready when this shows `"phase":"ready"`:

```bash
curl http://localhost:8080/health
```

Send speech. Here `ffmpeg` converts a file to the format the model needs:

```bash
{ printf '{"audio":"'
  ffmpeg -v error -i speech.wav -t 60 -f s16le -ac 1 -ar 16000 - | base64 | tr -d '\n'
  printf '","emotion":{"joy":0.8}}'; } |
  curl http://localhost:8080/animate \
    -H 'Authorization: Bearer dev' \
    -H 'Content-Type: application/json' \
    --data-binary @- -o track.json
```

## API

| Endpoint | What it does |
|---|---|
| `POST /animate` | Speech to animation. Needs `Authorization: Bearer <API_KEY>` |
| `GET /health` | `200` when the model is loaded. `503` while it loads, or when it could not be loaded or restarted. Needs no key |

`POST /animate` takes JSON:

| Field | Meaning |
|---|---|
| `audio` | 16-bit little-endian mono PCM at 16 kHz, as base64. From 0.1 to 60 seconds |
| `sampleRateHz` | Optional. Only `16000` is accepted |
| `emotion` | Optional. Any of `amazement`, `anger`, `cheekiness`, `disgust`, `fear`, `grief`, `joy`, `outofbreath`, `pain` and `sadness`, each from 0 to 1. Other names, and values that are not numbers, are ignored |

The answer, shortened and with example values:

```json
{
  "ok": true,
  "fps": 30,
  "blendShapeNames": ["eyeBlinkLeft", "..."],
  "frames": [{ "t": 0.0, "w": [0.01, "..."] }],
  "durationSec": 2.0,
  "model": "audio2face-3d-v2.3.1-james",
  "gpu": "NVIDIA L4",
  "tensorrt": "10.13.3",
  "engine": { "key": "nvidia-l4-trt10.13.3-james-v2.3.1", "source": "cache", "buildMs": null, "cacheWrite": null },
  "timings": { "inferenceMs": 12.5, "totalMs": 20, "waitedForEngineMs": 0 },
  "instance": { "requests": 1, "uptimeSec": 37 }
}
```

`t` is in seconds. `w` has one weight from 0 to 1 for each name in `blendShapeNames`, in the same order. Match shapes by name, because other tools use another order. The eight `eyeLook...` shapes and `tongueOut` are always 0, because the model's own settings turn them off. `engine.source` is `built` when this start had to build the engine.

Errors look like `{"ok": false, "error": "bad_audio", "message": "..."}`:

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_request`, `bad_audio`, `bad_sample_rate`, `audio_too_short` | Fix the request |
| 408 | `upload_timeout` | The request took over 60 seconds to arrive |
| 413 | `audio_too_long` | Over `A2F_MAX_SECONDS` |
| 502 | `inference_failed` | The model failed on this clip. The next request still works |
| 503 | `busy` | `A2F_MAX_PENDING` requests are already waiting |
| 503 | `engine_starting` | The model is still loading after `A2F_ENGINE_WAIT_S` |
| 503 | `engine_unavailable` | The model could not be loaded, or it stopped and could not be started again. The log says why. After a failed load, fix it and restart the service; after a failed restart, each request tries again |

A wrong or missing key gives `401` with a `detail` field.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `A2F_MAX_SECONDS` | `60` | The longest clip accepted, at most 120 |
| `A2F_MAX_PENDING` | `8` | Requests accepted at once. They run one at a time |
| `A2F_INFERENCE_TIMEOUT_S` | `120` | Time allowed for one clip |
| `A2F_ENGINE_WAIT_S` | `900` | How long a request waits for the model to load |
| `A2F_TRT_BUILD_TIMEOUT_S` | `1800` | Time allowed for an engine build |
| `A2F_WEIGHTS_DIR` | `/weights` | The downloaded model. It is only read |
| `A2F_ENGINE_CACHE_DIR` | `/engines` | Where built engines are kept |
| `A2F_RUN_DIR` | `/tmp/a2f-run` | Working folder. Must not be the weights folder |
| `A2F_SERVE_BIN` | `/opt/a2f/bin/a2f-serve` | The native program |

## How it works

- [main.py](main.py) is the HTTP service.
- [native/a2f_serve.cpp](native/a2f_serve.cpp) loads the model once with NVIDIA's SDK and answers over stdin and stdout. The protocol is described at the top of the file.
- [native_proc.py](native_proc.py) talks to it. If it crashes, it is restarted and the request is tried once more. If it does not start again, `/health` answers `503` until a later request starts it. If it hangs, it is killed and the next request starts it again.
- [engine_cache.py](engine_cache.py) builds TensorRT engines and keeps one per GPU model, TensorRT version and model version. An engine that does not load is rebuilt.

Give the container one GPU, as above. The cache is keyed by the first GPU it sees. Containers with the same kind of GPU can share one `/engines` folder. The container user has the id 10001. It must be able to read the weights folder, and to write a host folder mounted at `/engines`. If it cannot write there, the service still works but builds the engine at every start.

The service speaks plain HTTP, so put it behind a proxy with HTTPS before you expose it. Clips are not stored.

## Tests

```bash
cd workers/model-a2f
pip install -r requirements-dev.txt
python -m pytest
```

They need no GPU and no model. A small Python program ([testdata/fake_a2f_serve.py](testdata/fake_a2f_serve.py)) stands in for the native one, so the tests do not cover the model, TensorRT or the image build.

## Licences

| Part | Licence |
|---|---|
| Audio2Face-3D SDK | MIT, Copyright (c) 2025 NVIDIA Corporation. `a2f_serve.cpp` is based in part on its samples; the text is in [native/LICENSE-Audio2Face-3D-SDK.txt](native/LICENSE-Audio2Face-3D-SDK.txt) |
| Audio2Face-3D v2.3.1 James model | [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/). Commercial use is allowed under its terms. If you pass the model on, include the licence and the notice it asks for |
| CUDA and TensorRT | Not open source. They come under NVIDIA's own terms ([CUDA](https://docs.nvidia.com/cuda/eula/index.html), [TensorRT](https://docs.nvidia.com/deeplearning/tensorrt/latest/reference/sla.html)), which limit how you may redistribute them. The image contains both, so read them before you publish it |

The model is not in this repository or in the image.
