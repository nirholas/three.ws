# texture

Paints textures on GLB models from a text prompt. One HTTP service with three jobs:

| Job | What it does | Needs |
|---|---|---|
| `/texture` | Paints a whole model | An NVIDIA GPU |
| `/retexture_region` | Repaints the part of a texture marked by a mask | A GPU, or a Hugging Face Space |
| `/tile` | Makes a seamless tile with a normal map. Needs no model | An NVIDIA GPU |

The pictures come from Stable Diffusion XL (SDXL). **Its licence has use restrictions that you must pass on to your users**, see [Licences](#licences).

## What was tested

The tests run without a GPU, with stand-ins for SDXL and for the Space. The Docker images have not been built, and neither SDXL nor the Space has been run with this version. Expect to check the first run yourself.

## Run it without a GPU

This version only repaints regions. It sends the texture, the mask and the prompt to a Hugging Face Space, by default the public [`diffusers/stable-diffusion-xl-inpainting`](https://huggingface.co/spaces/diffusers/stable-diffusion-xl-inpainting). **That is someone else's server, so do not send private textures there.** The Space has a [daily GPU quota](https://huggingface.co/docs/hub/spaces-zerogpu). With `HF_TOKEN` the use counts towards your own account, and a paid account can be billed beyond its quota.

```bash
docker build --target space -t texture-space workers/texture
docker run --rm -p 8080:8080 -e API_KEY=dev -v texture-data:/data texture-space
```

It is ready when `curl http://localhost:8080/health` answers. This paints the left half of a duck's texture:

```bash
curl http://localhost:8080/retexture_region \
  -H 'Authorization: Bearer dev' -H 'Content-Type: application/json' \
  -d '{
    "mesh": "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Duck/glTF-Binary/Duck.glb",
    "mask_b64": "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR42mP4zwAAAgEBAKEeXHUAAAAASUVORK5CYII=",
    "prompt": "worn red paint",
    "color": "#b02020",
    "texture_size": 1024
  }'
```

```json
{ "task_id": "2f1c...", "status": "queued" }
```

Ask for the result until `status` is `done`, then download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o painted.glb http://localhost:8080/files/textures/TASK_ID.glb
```

Without Docker, use Python 3.12:

```bash
cd workers/texture
pip install -r requirements.txt
BACKEND=space API_KEY=dev FILES_DIR=./results uvicorn main:app --port 8080
```

## Run it with a GPU

You need Linux, an NVIDIA GPU and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The memory needed has not been measured.

```bash
docker build -t texture workers/texture

# Once: download about 17 GB of model files into a volume
docker run --rm -v texture-models:/models texture python download_weights.py

docker run --rm --gpus all -p 8080:8080 -e API_KEY=dev \
  -v texture-models:/models -v texture-data:/data texture
```

Then all three jobs work:

```bash
curl http://localhost:8080/tile \
  -H 'Authorization: Bearer dev' -H 'Content-Type: application/json' \
  -d '{"prompt": "mossy cobblestone", "size": 1024}'
```

## API

| Endpoint | What it does |
|---|---|
| `POST /texture`, `/retexture_region`, `/tile` | Start a job. The answer is `202` with a `task_id` |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /files/...` | A result. Needs no key |
| `GET /health` | The backend, the jobs it can do and the number of unfinished ones. Needs no key |

`mesh` is the public `https://` address of a GLB up to 128 MB, or the `result_url` of an earlier job. A file host must send it uncompressed, without `Content-Encoding`. The same goes for `mask`.

### `POST /texture`

| Field | Default | Meaning |
|---|---|---|
| `mesh`, `prompt` | required | |
| `negative_prompt` | a short list | What to avoid |
| `num_views` | `8` | `4` or `8` sides to paint the model from |
| `texture_size` | `2048` | `512`, `1024` or `2048`. Also the size each view is painted at. SDXL was trained at 1024, and larger views take longer |
| `material_class` | none | `person`, `metal`, `wood`, `fabric`, `plastic` or `glass`. Adds words to the prompt and sets metalness and roughness |

The result is one mesh with one new material. The old materials are lost. A model with a skeleton, animations or morph targets is refused, because it would lose them. The limit is 500,000 faces. Draco compression is not supported.

New UVs are made when the old ones are missing or parts of the model share them, as mirrored halves do. That can take minutes for a detailed model, and is given up after 30 minutes.

No view looks from straight above or below. Faces that point straight down, and with `num_views: 4` also those that point straight up, are filled with nearby colours.

### `POST /retexture_region`

| Field | Default | Meaning |
|---|---|---|
| `mesh` | required | |
| `mask_b64` or `mask` | one is required | A PNG, JPEG or WebP up to 8 MB, as base64 or as an address. It covers the texture image, not a view of the model. White is repainted, transparent is not |
| `prompt`, `color` | one is required | `color` looks like `#b02020` |
| `negative_prompt` | a short list | What to avoid |
| `texture_size` | `2048` | `512`, `1024` or `2048`. A larger texture is rounded up to the next of these sizes, and one above 2048 is reduced to it |
| `strength` | `0.85` | How far to move from the old picture, `0.2` to `1` |
| `feather` | `24` | Width of the soft edge around the white part, in pixels of the texture, `1` to `128` |
| `seed` | `0` | Only with a GPU |

Only the colour texture changes. The skeleton, animations, UVs and compressed geometry stay as they are. The model needs UVs. If it has several materials, one is painted: the part with the most vertices among those with a colour texture. The finished task says which in `material`. KTX2 textures are not supported.

If the material multiplies its texture by a colour, the new paint is tinted by it too. In a model with compressed geometry the old picture stays in the file unseen, so the file grows with each edit.

### `POST /tile`

| Field | Default | Meaning |
|---|---|---|
| `prompt` | required | |
| `negative_prompt` | a list for tiles | What to avoid |
| `size` | `1024` | `512`, `1024` or `2048`. It is always painted at 1024 |
| `axes` | `both` | `x` repeats left to right only, `y` top to bottom only |
| `seed` | random | |
| `steps`, `guidance_scale` | `30`, `7` | `10` to `50`, `1` to `15` |
| `material_class` | none | As above |

The finished task has the tile in `result_url`, `normal_url`, `preview_url` (the tile repeated 2 by 2), `roughness` and `metallic`. The normal map is a guess from the brightness of the picture. `seam` compares the step across each edge with the steps inside the picture: near 1 is seamless. If the first try is above the limit, one more is made with the next seed.

### Errors

A failed task has `error` and `error_kind`: `input` (something in the request or its files), `quota` (the Space's GPU quota is used up) or `internal`. Bad files and dead links are reported there, not on the `POST`.

The status is `400` or `422` for wrong fields, `401` without the right key, `404` for an unknown task, `413` for a request over 12 MB, `429` when too many jobs are waiting, `501` for a job that needs a GPU and `503` when storage cannot be read.

If the service is killed, unfinished jobs are lost and their status stays `queued`. Send them again.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `BACKEND` | `gpu` | `gpu` or `space`. Set in each image |
| `HF_TOKEN` | not set | Your Hugging Face token. Sent only to Hugging Face and the Space |
| `INPAINT_SPACE` | `diffusers/stable-diffusion-xl-inpainting` | Another Space with the same interface, such as your own copy |
| `INPAINT_STEPS` | `30` | Steps on the Space. The default Space allows at most 30 |
| `MAX_CONCURRENT` | `1` | Jobs running at once. SDXL still paints one picture at a time |
| `MAX_WAITING` | `20` | Unfinished jobs before new ones are refused |
| `JOB_TIMEOUT_S` | `3600` | A job over this time is reported as failed. It keeps its place until it ends |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | The address of `/files` as callers see it, used in `result_url` |
| `FILES_DIR` | `/data` in the image | Where results are kept |
| `FILES_TTL_HOURS` | `72` | Older results are deleted, checked at most once an hour when a file is requested |
| `GCS_BUCKET` | not set | Keep results in this Google Cloud Storage bucket instead |
| `SDXL_MODEL`, `CONTROLNET_MODEL`, `SDXL_INPAINT_MODEL` | see [Licences](#licences) | Other models of the same kind, with `fp16` safetensors files |
| `HF_HOME` | `/models` in the image | Where model files are kept |
| `GLTFPACK_BIN`, `GLTFPACK_TIMEOUT_S` | `gltfpack`, `120` | Reads compressed models for `/texture` |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so anyone who has the link can read the result. To allow that, grant `allUsers` the role `roles/storage.legacyObjectReader` on the bucket. Do not use Storage Object Viewer (`roles/storage.objectViewer`): it also lets anyone [list the bucket](https://cloud.google.com/storage/docs/access-control/making-data-public) and so find every result and task record, which are in the same bucket.

## Safety

Anyone with a result link can open it; the link contains a random id. The service downloads files from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

They need neither a GPU nor torch. Five tests of the wrap-around convolutions are skipped without torch, some others without [gltfpack](https://github.com/zeux/meshoptimizer/releases), and those of `/texture` need EGL (on Debian: `libegl1 libegl-mesa0 libgl1 libgles2 libopengl0`). The image build runs the tests too.

## Licences

The code is Apache-2.0. The models are not in the image; they download to `/models`:

| Model | Licence |
|---|---|
| [`stabilityai/stable-diffusion-xl-base-1.0`](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | CreativeML Open RAIL++-M |
| [`diffusers/controlnet-depth-sdxl-1.0`](https://huggingface.co/diffusers/controlnet-depth-sdxl-1.0) | CreativeML Open RAIL++-M |
| [`diffusers/stable-diffusion-xl-1.0-inpainting-0.1`](https://huggingface.co/diffusers/stable-diffusion-xl-1.0-inpainting-0.1) | CreativeML Open RAIL++-M |
| [`madebyollin/sdxl-vae-fp16-fix`](https://huggingface.co/madebyollin/sdxl-vae-fp16-fix) | MIT |

Open RAIL++-M allows commercial use, but forbids the uses in its Attachment A. If you offer this service to others, you must bind them to the same restrictions. [Read it](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md) first.

diffusers, transformers and accelerate are Apache-2.0. PyTorch is BSD-3-Clause and its wheels include NVIDIA's CUDA libraries, which have their own terms. trimesh, pyrender, xatlas and gltfpack are MIT.
