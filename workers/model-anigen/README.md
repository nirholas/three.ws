# model-anigen

Turns one picture into a rigged 3D model: a GLB with a mesh, a skeleton, skin weights and vertex colours, ready to animate. A small service around [AniGen](https://github.com/VAST-AI-Research/AniGen).

AniGen as published also loads code that may only be used non-commercially. This worker removes that code or replaces it. See [Licences](#licences).

It needs an NVIDIA GPU. AniGen's authors ask for at least 18 GB of GPU memory, and the normal model used here comes on top of that.

## Run it

Download the checkpoints, about 11 GB:

```bash
cd workers/model-anigen
pip install huggingface_hub==2.8.0
python download_weights.py weights
```

Build and start the service. The build compiles PyTorch3D, which takes a while and needs up to 3 GB of memory per compile job. Lower the number of jobs with `--build-arg MAX_JOBS=4`.

```bash
docker build -t model-anigen .
docker run --rm --gpus all -p 8080:8080 -e API_KEY=dev \
  -v "$PWD/weights:/weights:ro" -v anigen-data:/data model-anigen
```

The model is loaded when `curl http://localhost:8080/health` shows `"ready": true`. Send a picture:

```bash
{ printf '{"images":["data:image/jpeg;base64,'; base64 < photo.jpg | tr -d '\n'; printf '"]}'; } |
  curl http://localhost:8080/infer \
    -H 'Authorization: Bearer dev' \
    -H 'Content-Type: application/json' \
    --data-binary @-
```

```json
{ "task_id": "4da2...", "status": "queued" }
```

Ask for the result until `status` is `done`, then download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o rigged.glb http://localhost:8080/results/TASK_ID.glb -H 'Authorization: Bearer dev'
```

The image is built for A100, RTX 30 and 40, A10 and L4 cards. For another card, add its [architecture number](https://developer.nvidia.com/cuda-gpus): `--build-arg TORCH_CUDA_ARCH_LIST="7.5"`.

## API

Every endpoint except `/` and `/health` needs `Authorization: Bearer <API_KEY>`.

| Endpoint | What it does |
|---|---|
| `POST /infer` | Starts a job. Body: `images`, a list, and optionally `seed` (0 to 4294967295, default 42) |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /results/{task_id}.glb` | The model. Local storage only |
| `GET /health` | `ready`, `gpu`, `load_error`. Status 503 when the model could not be loaded |
| `GET /` | The service name and its endpoints |

An image is a PNG, JPEG or WebP up to 16 MB and 50 megapixels, as a `data:image/...;base64,` URI or a public `https://` URL. AniGen uses one picture. You can send up to six, but only the first is used. If the picture has a transparent background, that is the cutout. If not, the background is removed first. Fully transparent pictures are refused, and so are those with a side under 8 pixels once the long side is reduced to 2048.

A finished task has `result_url`, `joint_count`, `bytes` and `elapsed_ms`. A failed one has `error`. Bad pictures and dead links are reported on the task, not on `POST /infer`.

`POST /infer` answers `401` without the right key, `413` when the request is over 24 MB, `422` when it is malformed, `429` when too many jobs are waiting and `503` when the model could not be loaded.

Jobs run one at a time. A restart loses the jobs that were not finished. Their status stays as it was, so send them again.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `FILES_DIR` | `/data` in the image | Where tasks and results are kept |
| `FILES_TTL_HOURS` | `72` | Older files are deleted, checked at most once an hour when a result is saved. `0` keeps them |
| `GCS_BUCKET` | not set | Keep tasks and results in this Google Cloud Storage bucket instead |
| `WEIGHTS_DIR` | `/weights` | The folder that holds `ckpts/` |
| `PORT` | `8080` | The port to listen on |
| `MAX_QUEUED` | `8` | Unfinished jobs allowed at once |
| `IMAGE_FETCH_TIMEOUT_S` | `60` | Time limit for downloading a picture |
| `MODEL_LOAD_ATTEMPTS` | `4` | Tries before a failed model load is final |
| `MODEL_LOAD_RETRY_BASE_S`, `MODEL_LOAD_RETRY_CAP_S` | `15`, `120` | First and longest wait between those tries |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so the bucket must allow public reads.

## What is changed in AniGen

`patch_anigen.py` edits a pinned AniGen checkout during the build. It stops the build if AniGen's code is not what it expects. You can use it on its own checkout too: `python patch_anigen.py ANIGEN_CHECKOUT`. AniGen then needs `normal_estimator.py` on its Python path.

- **nvdiffrast** is not installed. AniGen uses it to bake a texture and to fill holes, so the model has vertex colours, not a texture.
- **DSINE**, which estimates surface normals, is replaced by [Marigold normals](https://huggingface.co/prs-eth/marigold-normals-lcm-v0-1). `normal_estimator.py` converts its output to the axes AniGen expects. AniGen was not trained with Marigold, so results can differ from the original.
- **Inria's Gaussian Splatting code** is replaced by stubs. Making a mesh does not use it.
- **pymeshfix** and **igraph** are not installed. Only the hole filling used them.
- **Vertex colours** are moved to the simplified mesh. Without this, AniGen drops them and the model is white.

## Safety

The service downloads pictures from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well. There is no time limit on a run once it is on the GPU.

The checkpoints include Python code and pickle files. `download_weights.py` pins their exact versions.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

They need no GPU and no checkpoints: a stand-in replaces AniGen. Three tests need torch, two of them AniGen too, so they are skipped outside the image. A fourth tests the patch on a real AniGen checkout: set `ANIGEN_SRC` to its folder. The image build runs all but that one, and also skips tests that need the NVIDIA driver when there is none.

## Licences

| Part | Licence |
|---|---|
| [AniGen](https://github.com/VAST-AI-Research/AniGen/blob/main/LICENSE) code and [weights](https://huggingface.co/VAST-AI/AniGen) | MIT |
| FlexiCubes, inside AniGen | Apache 2.0 |
| [DINOv2](https://github.com/facebookresearch/dinov2) code and weights | Apache 2.0 |
| [Marigold normals](https://huggingface.co/prs-eth/marigold-normals-lcm-v0-1) | Apache 2.0, says its model card. It is made from Stable Diffusion 2, whose own licence (CreativeML Open RAIL++-M) limits some uses |
| [rembg](https://github.com/danielgatis/rembg) | MIT |
| [BiRefNet](https://github.com/ZhengPeng7/BiRefNet#commercial-use-of-the-released-weights), the background removal model | MIT. Its author allows commercial use, although some training data is for non-commercial use |
| PyTorch3D, xFormers | BSD |
| spconv, diffusers, transformers | Apache 2.0 |
| [plyfile](https://pypi.org/project/plyfile/), imported by AniGen | **GPL 3.0 or later** |
| ffmpeg program inside the [imageio-ffmpeg](https://pypi.org/project/imageio-ffmpeg/) package, which AniGen lists | **GPL 3.0 or later** (the package's own code is BSD) |
| [easydict](https://pypi.org/project/easydict/), imported by AniGen | LGPL 3.0 |

The GPL allows commercial use, but has conditions if you pass the image on to others.

These parts of the original AniGen are **not for commercial use**, and are not in the image:

- [nvdiffrast](https://github.com/NVlabs/nvdiffrast/blob/main/LICENSE.txt)
- [DSINE](https://github.com/hugoycj/DSINE-hub/blob/main/LICENSE)
- Two Gaussian Splatting files with an Inria licence header
- `extensions/CUBVH`, used only for training

If you update AniGen, check its licences again. The base image is NVIDIA's CUDA image, which has [its own terms](https://docs.nvidia.com/cuda/eula/index.html).

AniGen's licence text is in [NOTICE](NOTICE).
