# model-trellis2

Turns one picture into a textured 3D model (GLB). A small HTTP service around [Microsoft TRELLIS.2](https://github.com/microsoft/TRELLIS.2). It needs an NVIDIA GPU.

**Check the [licences](#licences) before commercial use.** TRELLIS.2 is MIT, but the image encoder it needs, DINOv3, has its own licence from Meta.

## What you need

- Linux with Docker and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).
- A GPU with at least 24 GB of memory. That is what TRELLIS.2 asks for.
- More than 32 GB of system memory for sizes above 512. See [Sizes](#sizes).
- 17 GB of disk for the model weights, and more for the image.
- A Hugging Face account. DINOv3 is gated: accept Meta's licence on [its page](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m) and wait for access.

## Run it

Build the image. This compiles CUDA code and can take an hour. The default is for RTX 40 cards and the L4. For another GPU, add for example `--build-arg TORCH_CUDA_ARCH_LIST=8.6`: use `8.0` for the A100, `8.6` for RTX 30 cards and the A10, and `9.0` for the H100.

```bash
docker build -t model-trellis2 workers/model-trellis2
```

Download the weights once, with a [Hugging Face token](https://huggingface.co/settings/tokens):

```bash
docker run --rm -e HF_TOKEN=hf_... -v trellis2-weights:/weights \
  model-trellis2 ./download_weights.sh
```

Start the service:

```bash
docker run --rm --gpus all -p 8080:8080 -e API_KEY=dev \
  -v trellis2-weights:/weights:ro -v trellis2-data:/data model-trellis2
```

It is ready when `curl http://localhost:8080/health` shows `"ready": true`. If the model cannot load, `load_error` says why.

Send a picture. One object, seen whole, works best:

```bash
{ printf '{"images":["data:image/jpeg;base64,'; base64 < photo.jpg | tr -d '\n'; printf '"]}'; } |
  curl http://localhost:8080/infer \
    -H 'Authorization: Bearer dev' \
    -H 'Content-Type: application/json' \
    --data-binary @-
```

```json
{ "task_id": "2f1c...", "status": "queued" }
```

Ask for the result until `status` is `done`, then download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o model.glb http://localhost:8080/results/TASK_ID.glb -H 'Authorization: Bearer dev'
```

## API

| Endpoint | What it does |
|---|---|
| `POST /infer` | Starts a job |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /results/{task_id}.glb` | The model, with local storage only |
| `GET /health` | State, sizes and sampler defaults. Needs no key. The status is `503` if the model could not load, or if the GPU stopped working. Restart the service then |

Fields of `POST /infer`:

| Field | Meaning |
|---|---|
| `images` | Required. 1 to 6 pictures, but TRELLIS.2 uses **only the first**. Each is a `data:image/...;base64,` URI or a public `https://` URL of a PNG, JPEG or WebP up to 16 MB and 64 megapixels. A server that sends the picture with a `Content-Encoding` such as gzip is refused |
| `resolution` | `512`, `1024` (default) or `1536`. Other numbers go to the nearest one |
| `tier` | `draft` (512), `standard` or `high` (1024), `max` (1536). Used when `resolution` is not set |
| `seed` | 0 to 2^63-1. Default `42` |
| `texture_size` | 512 to 4096 pixels, rounded down to a power of two. Default 2048 at 512, else 4096 |
| `decimation_target` | Number of faces to aim for, 50000 to 2000000. Default 300000, 1000000 or 1500000, by resolution |
| `sampler` | Settings for the stages `sparse_structure`, `shape_slat` and `tex_slat`: `steps` (1 to 50) and `guidance_strength` (0 to 15). Example: `{"shape_slat": {"steps": 20}}` |

Numbers outside a range are moved to its nearest end, except `seed`, which gives `422`.

If the picture has transparent parts, they mark the background. Otherwise the background is removed for you.

A finished task has `result_url`, `resolution_served`, `alpha_mode`, `packed`, `bytes`, `params` (the settings that were used), and the times `queue_ms`, `gpu_ms` and `elapsed_ms`. A failed one has `error`. Bad pictures and dead links are reported on the task, not on `POST /infer`.

Other answers: `401` without the right key, `404` for an unknown task, `413` above 24 MB, `422` for a malformed request, `429` when the queue is full, and `503` when the model or the storage is not available.

A restart loses the jobs that were not finished. Three minutes later their status becomes `failed`, so send them again.

### The GLB

It has base colour, metallic and roughness textures. Glass and other translucent parts set `alpha_mode` to `BLEND`.

The file is compressed, so your viewer must support `EXT_meshopt_compression`, `KHR_mesh_quantization` and `EXT_texture_webp`. In three.js, call `GLTFLoader.setMeshoptDecoder`. If compression failed, `packed` is `false`.

### Sizes

The service may run a job at a smaller size than you asked for. `resolution_served` is the size that was used.

- **System memory.** On a machine or container with 32 GB or less, every job runs at 512. With 32 GB, size 512 uses about 27 GB, and 1024 and 1536 run out of memory.
- **GPU memory.** If a job does not fit, it is tried again one size down.
- **Dense objects.** At 1536, TRELLIS.2 itself lowers the size in steps of 128, down to 1024 at the least.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `WEIGHTS_DIR` | `/weights` in the image | The folder `download_weights.sh` filled |
| `OUTPUT_DIR` | `/data` in the image | Where tasks and models are kept |
| `GCS_BUCKET` | not set | Keep them in this Google Cloud Storage bucket instead |
| `MAX_RESOLUTION` | `1536` | The largest size to run |
| `MAX_QUEUED` | `8` | Jobs accepted at once, the running one included |
| `IMAGE_FETCH_TIMEOUT_S` | `60` | Time limit for downloading a picture. Looking up the host name cannot be cut off |
| `MEMORY_RECYCLE_FRACTION` | not set | For example `0.8`: stop the service between jobs once this share of the memory is in use. The mesh libraries keep some memory after each job. Use it only with a restart policy: replace `--rm` in the start command with `--restart unless-stopped`, because Docker does not accept both |
| `BAKE_RASTER_BACKEND` | `torch` | `nvdiffrast` bakes textures with NVIDIA's library. See [Licences](#licences) |
| `BAKE_RASTER_CANDIDATE_BUDGET` | `4194304` | Lower it if the `torch` baker runs out of GPU memory |
| `GLTFPACK_BIN`, `GLTFPACK_TIMEOUT_S` | `gltfpack`, `300` | The compression program and its time limit in seconds |

One job runs at a time, because TRELLIS.2 moves its models in and out of GPU memory during a job. For more, run one container per GPU.

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so anyone who has the link can read the model. To allow that, grant `allUsers` the role `roles/storage.legacyObjectReader` on the bucket. Do not use Storage Object Viewer (`roles/storage.objectViewer`): it also lets anyone [list the bucket](https://cloud.google.com/storage/docs/access-control/making-data-public) and so find every model and task record, which are in the same bucket.

The container runs as user 10001. If you mount a host folder at `/data` or `/weights` instead of a named volume, that user needs access to it.

## Safety

- The service downloads pictures from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well.
- Finished models are never deleted. Clean up `/data` yourself.
- BiRefNet's weights include Python code that runs when the model loads. The download script pins every repository to a fixed revision.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

They need no GPU and no weights, and stand-ins replace TRELLIS.2, so they do not show that a model can be generated. `test_bake_raster.py` is skipped without PyTorch, and two tests without `gltfpack`. The image build runs all of them except the comparison with nvdiffrast, which needs a GPU.

To check a built image on a GPU machine:

```bash
docker run --rm --gpus all model-trellis2 python3 check_imports.py
```

## Licences

| Part | Licence | Commercial use |
|---|---|---|
| [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) code and [weights](https://huggingface.co/microsoft/TRELLIS.2-4B), and one decoder from [TRELLIS-image-large](https://huggingface.co/microsoft/TRELLIS-image-large) | MIT | Allowed |
| [DINOv3](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m) weights | DINOv3 License | Not excluded, but the licence has conditions. It forbids military, weapons, nuclear and espionage uses, among others, and you must pass it on with the weights. **Read it first** |
| [BiRefNet](https://huggingface.co/ZhengPeng7/BiRefNet) weights | MIT | Allowed, [says the author](https://github.com/ZhengPeng7/BiRefNet#commercial-use-of-the-released-weights), although some of the training data is for non-commercial use |
| [CuMesh](https://github.com/JeffreyXiang/CuMesh), [FlexGEMM](https://github.com/JeffreyXiang/FlexGEMM), [gltfpack](https://github.com/zeux/meshoptimizer) | MIT | Allowed |
| [nvdiffrast](https://github.com/NVlabs/nvdiffrast), not installed by default | Nvidia Source Code License (1-Way Commercial) | **Not allowed.** Research and evaluation only |

Two parts of the original TRELLIS.2 setup are replaced because their licences do not allow commercial use:

- **RMBG-2.0**, which removes the background, by BiRefNet. `pipeline_config.py` does this.
- **nvdiffrast**, which bakes the textures, by the PyTorch code in `bake_raster.py`. To use nvdiffrast for research, build with `--build-arg WITH_NVDIFFRAST=1` and set `BAKE_RASTER_BACKEND=nvdiffrast`.

The image also contains PyTorch and xformers (BSD), transformers, kornia, timm and OpenCV (Apache 2.0), easydict (LGPL 3.0), **plyfile (GPL 3.0)**, which TRELLIS.2 imports, and NVIDIA's CUDA base image, which has [its own terms](https://docs.nvidia.com/cuda/eula/index.html). This matters if you pass the image on to others.
