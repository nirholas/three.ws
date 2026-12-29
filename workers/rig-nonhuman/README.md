# rig-nonhuman

Adds a skeleton and skin weights to a GLB model of an animal, a creature or an object. It is a small service around two projects by VAST-AI-Research: [UniRig](https://github.com/VAST-AI-Research/UniRig) predicts the skeleton and [SkinTokens](https://github.com/VAST-AI-Research/SkinTokens) predicts the weights.

**The image contains GPL-3.0 code. Read [Licences](#licences) before you distribute it.**

## What was tested

The tests run without a GPU, with small scripts in place of UniRig and SkinTokens. This version of the Docker image and the real models have not been run, so expect to check the first build yourself.

## Run it

You need Linux, an NVIDIA GPU with at least 14 GB of memory (the figure SkinTokens gives) and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker build -t rig-nonhuman workers/rig-nonhuman

# Once: download 3.1 GB of model files into a volume
docker run --rm -v rig-models:/models rig-nonhuman python3 download_models.py

docker run --rm --gpus all -p 8080:8080 -e API_KEY=dev \
  -v rig-models:/models -v rig-data:/data rig-nonhuman
```

It is ready when `curl http://localhost:8080/health` answers. Send the address of a GLB:

```bash
curl http://localhost:8080/rig \
  -H 'Authorization: Bearer dev' -H 'Content-Type: application/json' \
  -d '{"glb_url": "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Fox/glTF-Binary/Fox.glb"}'
```

```json
{ "task_id": "2f1c...", "status": "queued" }
```

Ask for the result until `status` is `done`, then download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o rigged.glb http://localhost:8080/files/rigs/TASK_ID.glb
```

The joints have names like `bone_0`. They say nothing about anatomy.

## API

| Endpoint | What it does |
|---|---|
| `POST /rig` | Starts a job. Body: `glb_url`, a public `https://` address |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /files/rigs/{task_id}.glb` | The result. Needs no key |
| `GET /health` | The GPU's name and the number of unfinished jobs. Needs no key |

A finished task has `result_url` and `elapsed_ms`. A failed one has `error`. Problems with the file or its address are reported on the task, not on `POST /rig`.

The status is `401` without the right key, `404` for an unknown task, `413` when the request body is over 16 KB, `429` when too many jobs are waiting and `503` when storage cannot be read.

Jobs run one at a time, because SkinTokens uses a fixed port. A restart loses the jobs that were not finished. Those that were waiting keep the status `queued`, so send them again.

### What it accepts

A self-contained `.glb` with triangles: at most 64 MiB, 2 million triangles, 20,000 nodes, 1,000 images, 8192 x 8192 pixels per image and four times that for all images together. Files that take too much time or memory to check are refused as well. Images must be PNG, JPEG or WebP. `EXT_meshopt_compression` works. Draco does not. Files that point to other files are refused.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | The address of `/files` as callers see it, used in `result_url` |
| `FILES_DIR` | `/data` in the image | Where results are kept |
| `FILES_TTL_HOURS` | `72` | Older files are deleted, checked at most once an hour when a file is requested |
| `GCS_BUCKET` | not set | Keep results in this Google Cloud Storage bucket instead |
| `TASK_TIMEOUT_S` | `1200` | Time limit for one job, from download to result. The check of the file and each of the three model steps also have a limit of 600 seconds |
| `MAX_WAITING` | `20` | Unfinished jobs allowed before new ones are refused |
| `ALLOW_LOCAL_URLS` | off | `1` accepts http addresses and addresses on this machine or its network. For local testing only |
| `UNIRIG_DIR`, `SKINTOKENS_DIR` | `/app/unirig`, `/app/skintokens` | The two checkouts |
| `GLTFPACK_BIN` | `gltfpack` | The gltfpack program |
| `GLTFPACK_TIMEOUT_S` | `120` | Time limit for decoding a compressed GLB |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so the bucket must allow public reads.

## How it works

1. `mesh_check.py` checks the file and rewrites it without compression. `isolate.py` runs it in a process of its own, with at most 4 GB of memory.
2. UniRig predicts a skeleton and puts it into the model, without weights.
3. `skeleton_roots.py` joins the skeleton under one root, because SkinTokens refuses more than one.
4. `skin_seed.py` gives every joint a starting weight, because SkinTokens deletes joints that have none.
5. SkinTokens predicts the final weights. A result with fewer than two joints is reported as a failure.

`upstream_patches.py` changes two lines when the image is built. UniRig crashed on skeletons with fewer than four joints, and a helper of SkinTokens accepted code from the network.

Steps 3 and 4 only need numpy, so you can use them on their own. Both change the file in place:

```python
from pathlib import Path
from skeleton_roots import single_root_skeleton
from skin_seed import seed_skin_weights

model = Path("merged.glb")
print(single_root_skeleton(model), "extra roots joined")
print(seed_skin_weights(model), "joints have a starting weight")
```

`seed_skin_weights` replaces the weights in the file.

## When a job fails

| `error` | Meaning |
|---|---|
| `input ...` | The file cannot be rigged. The message says why |
| `refused to fetch glb_url ...`, `glb_url returned HTTP ...`, `could not fetch glb_url ...` | The address is not allowed or does not work |
| `glb_url took longer than ...` | The download was too slow |
| `response exceeded ... bytes`, `response too large ...` | The file is over 64 MiB |
| `no time left for ...` | The job reached `TASK_TIMEOUT_S` before this step |
| `unirig-skeleton ...`, `unirig-merge ...`, `skintokens-skin ...` | That step failed. The end of its output is included, and the log has more |
| `internal error (ref ...)` | Search the log for the reference |

## Safety

Anyone with a result link can open it; the link contains a random id. The service downloads files from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well. Blender opens the files, so keep it in its container. The engines run as the same user as the service, so code that took one of them over could read `API_KEY`: use a key that opens nothing else. Also set a memory limit with `docker run --memory`.

## Tests

Tested with Python 3.11 and 3.12 on Linux. The image uses 3.11.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
for t in test_*.py; do python "$t" || break; done
```

They need no GPU. The checks that decode a compressed file need [gltfpack](https://github.com/zeux/meshoptimizer) on `PATH` or in `GLTFPACK_BIN`, and are skipped without it. The image build runs all of them.

## Licences

The code in this folder is under the licence of this repository. Two test files contain short parts of UniRig and SkinTokens (MIT): see `LICENSE-UniRig.txt` and `LICENSE-SkinTokens.txt`.

What the image and the download add:

| Part | Licence |
|---|---|
| UniRig, code | MIT, except `src/model/michelangelo`, which is **GPL-3.0**, and `src/model/pointcept`, which is MIT by Pointcept |
| SkinTokens, code | MIT, says the project. It also has a `michelangelo` folder without a licence note. [The original](https://github.com/NeuralCarver/Michelangelo) is GPL-3.0 |
| Blender as a Python module (`bpy`) | **GPL-3.0** |
| UniRig and SkinTokens model files | MIT, say their pages on Hugging Face |
| Qwen3-0.6B, configuration file only | Apache-2.0 |
| flash-attn | BSD |
| spconv, diffusers, transformers, lightning, gradio | Apache-2.0 |
| open3d, trimesh, torch-scatter, torch-cluster, gltfpack | MIT |
| CUDA base image | [NVIDIA's own terms](https://docs.nvidia.com/cuda/eula/index.html) |

None of these licences forbids commercial use of the models. The GPL applies when you pass the image on to others. The training data is a separate question: UniRig's model was trained on [Articulation-XL2.0](https://huggingface.co/datasets/Seed3D/Articulation-XL2.0) (CC BY 4.0), and SkinTokens' on that plus models from VRoid Hub and ModelsResource, for which it states no terms.
