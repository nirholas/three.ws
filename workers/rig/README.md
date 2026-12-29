# rig

Adds a skeleton, skin weights and face blendshapes to a humanoid GLB. The skeleton has 52 bones with Mixamo names, fingers included. The 52 blendshapes have Apple ARKit names. Materials and textures stay as they are.

There are two ways to use it:

- **As a service.** [Make-It-Animatable](https://github.com/jasongzy/Make-It-Animatable) predicts the bones and weights. Needs an NVIDIA GPU.
- **As Python modules.** `rig_glb.py` writes any skeleton and weights into a GLB, and `blendshapes.py` copies face shapes to any head. No GPU.

**Read [Licences](#licences) before commercial use.** The model was trained on Adobe Mixamo files, and Adobe's Mixamo FAQ says its content may not be used to train machine-learning models.

## Python modules

Tested with Python 3.11 and 3.12.

```sh
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
```

This makes a box figure, gives it three bones and writes `rigged.glb`. Save it as `example.py` in this folder:

```python
import numpy as np
import trimesh
from rig_glb import build_rigged_glb, validate_input_mesh

body = trimesh.creation.box(extents=(0.5, 1.8, 0.3)).subdivide().subdivide()
glb = trimesh.Scene(body).export(file_type="glb")

mesh = validate_input_mesh(glb)  # raises InvalidMeshError with the reason
joints = np.array([[0, -0.9, 0], [0, 0, 0], [0, 0.9, 0]])
distance = np.abs(mesh.vertices[:, None, 1] - joints[None, :, 1])
weights = np.maximum(0, 1 - distance / 0.9)  # one row per vertex, one column per joint

rigged = build_rigged_glb(
    glb, mesh, joints,
    parents=[-1, 0, 1],
    weights=weights,
    joint_names=["Hips", "Spine", "Head"],
)
open("rigged.glb", "wb").write(rigged)
```

`mesh` can be anything with `vertices`: each vertex in the file takes the weights of the nearest one. Joints are in world space. Only the four strongest joints of each vertex are kept. If your joints have Mixamo leg names (`LeftUpLeg`, `RightUpLeg`, `LeftLeg` and so on, with or without a prefix such as `mixamorig:`), the leg weights are divided again: each vertex follows the leg it is closer to.

For face shapes, build the template once from [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit):

```sh
git clone --depth 1 https://github.com/ICT-VGL/ICT-FaceKit
python build_arkit_template.py --facekit ICT-FaceKit --out arkit_template.npz
```

Then pass the result of `transfer_blendshapes()` as `blendshape_data`:

```python
from blendshapes import head_mask_from_weights, load_template, transfer_blendshapes

mask = head_mask_from_weights(weights, names, head_bone="Head")
shapes = transfer_blendshapes(load_template("arkit_template.npz"), mesh.vertices, mask)
```

## Service

**This version has not been run on a GPU with the real model, and the image has not been built.** The tests use made-up bones instead. Expect to check the first build yourself.

You need an NVIDIA GPU with the [container toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), and a [Hugging Face token](https://huggingface.co/settings/tokens) of an account that has access to the [Mixamo bone files](https://huggingface.co/datasets/jasongzy/Mixamo). Ask for access on that page.

With the token in the variable `HF_TOKEN`:

```sh
docker build -t rig .
docker run --rm -e HF_TOKEN -v rig-human-models:/models rig python download_assets.py   # once, 2.3 GB
docker run --rm --gpus all -p 8080:8080 -e API_KEY=change-me \
  -v rig-human-models:/models -v rig-human-data:/data rig
```

It answers once the model is loaded. Send it a model, then ask for the result until `status` is `done`:

```sh
curl -X POST http://localhost:8080/rig \
  -H "Authorization: Bearer change-me" -H "Content-Type: application/json" \
  -d '{"glb_url": "https://example.com/person.glb"}'

curl http://localhost:8080/tasks/TASK_ID -H "Authorization: Bearer change-me"
curl -o rigged.glb http://localhost:8080/files/rigged/TASK_ID.glb
```

### API

| Route | Key needed | Result |
|---|---|---|
| `POST /rig` | yes | 202 with `task_id`, 429 when too many tasks are unfinished, or 413 for a request over 16 KB |
| `GET /tasks/{task_id}` | yes | `status` is `queued`, `running`, `done` or `failed` |
| `GET /files/rigged/{task_id}.glb` | no | the result, with local storage only |
| `GET /health` | no | the GPU, whether the model is loaded, and the number of unfinished tasks |

| Field of `POST /rig` | Meaning |
|---|---|
| `glb_url` | required; an https address of a GLB of at most 64 MiB |
| `blendshapes` | `false` leaves out the face shapes; default `true` |
| `subject` | `humanoid` or `creature`, if you know; see [Other shapes](#other-shapes) |

A finished task has `result_url` and `elapsed_ms`. A failed one has `error`. If the file is at fault, `error` says why. Otherwise it is `internal error (ref ...)`, and the log has the details under that reference.

Tasks are kept in memory for an hour after they finish. Run one copy of the service. After a restart, send unfinished models again.

### What works best

- One standing person, Y up, facing +Z. The face shapes assume that direction.
- A model without a skeleton. An old skeleton stays in the file, unused.
- At most 1,000 parts (glTF primitives, counted each time they are drawn).
- The face shapes are copied from the nearest point of a template head. Hair and hats fade out. Expect an approximation, above all on stylised heads. `tongueOut` exists but does nothing.
- If the head is part of a mesh with other parts, those parts get blendshapes too, because glTF requires it. A separate head mesh gives a smaller file.
- Files with `EXT_meshopt_compression` are decompressed first. This can join separate meshes into one and drops the names of nodes, so a separate head may no longer be separate. Draco compression, quantized or sparse geometry and links to other files are refused.

### Other shapes

The model only knows people. If `RIG_NONHUMAN_URL` names a second service with the same `POST /rig` and `GET /tasks/{task_id}`, models that do not look human are sent there. This service waits for the answer, and you keep polling the same task. `result_url` then points to the other service.

The choice is a guess from the shape: tall or with arms out, and symmetric. A sword can pass for a person. Send `subject` to decide it yourself. Without a second service, everything is rigged as a person.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | none, required | the key callers must send |
| `FILES_DIR` | `/data` in the image | folder for the results |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | address of `/files` as callers see it, used in `result_url` |
| `FILES_TTL_HOURS` | `72` | older results are deleted, checked at most once an hour when a file is requested |
| `GCS_BUCKET` | none | store in this Google Cloud Storage bucket instead |
| `TASK_TIMEOUT_S` | `420` | time limit for rigging one model |
| `MAX_QUEUED` | `16` | unfinished tasks accepted |
| `MAX_VERTICES` | `500000` | largest model accepted; the limit for triangles is four times this |
| `RIG_NONHUMAN_URL`, `RIG_NONHUMAN_API_KEY` | none | the service for other shapes, and its key |
| `RIG_NONHUMAN_TIMEOUT_S` | `1500` | how long to wait for it |
| `ALLOW_LOCAL_URLS` | off | `1` accepts http addresses and addresses on this machine or its network |
| `MIA_DIR` | `/app/mia` | the Make-It-Animatable checkout |
| `ARKIT_TEMPLATE` | `/models/arkit_template.npz` in the image | the face template |
| `GLTFPACK_BIN`, `GLTFPACK_TIMEOUT_S` | `gltfpack`, `120` | the program that decompresses meshopt files, and its time limit |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so the bucket must allow public reads.

### Safety

- Anyone with a result link can open it. The link contains a random id.
- Each model is downloaded and checked in a process of its own with limits on time and memory. Neither process is given the key, but both run as the same user as the service, so this does not protect the key from code that takes one of them over. The GPU process has no memory limit, and a job that takes too long is killed with it. Loading the model again delays the next job.
- The service refuses private addresses, but run it without access to your internal network as well. Leave `ALLOW_LOCAL_URLS` off.

## Tests

```sh
pip install -r requirements-dev.txt
python test_rig_glb.py
python test_blendshapes.py
python test_pipeline.py
python test_glb_checks.py
python test_gltf_meshopt.py
python test_mesh_classify.py
python test_rig_route.py
python test_download_assets.py
python test_service.py
```

They need no GPU, no model files and no internet, and the image build runs them all. `test_service.py` runs the whole service with made-up bones instead of the model. With [gltfpack](https://github.com/zeux/meshoptimizer) on `PATH`, two of them also decode a compressed file.

The tests do not call Make-It-Animatable.

## Licences

The code in this folder is Apache-2.0. What it downloads is not:

| Part | Licence | Note |
|---|---|---|
| Make-It-Animatable code | MIT | |
| Make-It-Animatable weights | Apache-2.0, says its [model page](https://huggingface.co/jasongzy/Make-It-Animatable) | **Trained on Mixamo characters and animations.** Adobe's [Mixamo FAQ](https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775) says its content may not be used to train machine-learning models |
| `bones.fbx`, `bones_vroid.fbx` | None on its page | From a dataset of Mixamo files. The same FAQ forbids passing on raw Mixamo files, so do not publish an image or volume that contains them |
| ICT-FaceKit | MIT, Copyright (c) 2020 USC Institute for Creative Technologies | Keep the notice if you pass on `arkit_template.npz` |
| Blender as a Python module (`bpy`) | GPL-3.0 | Used by Make-It-Animatable at start. If you pass on the image, the GPL applies to it |
| plyfile | GPL-3.0-or-later | Used by Make-It-Animatable |
| PyTorch, PyTorch3D | BSD-3-Clause | The PyTorch3D wheel is a [third-party build](https://github.com/MiroPsota/torch_packages_builder), pinned by checksum |
| CUDA base image and libraries | NVIDIA's own terms | |
| torch-cluster, trimesh, pygltflib, gltfpack, fastapi, pydantic | MIT | |
| numpy, scipy, starlette, uvicorn, httpx | BSD-3-Clause | |
| Gradio, google-cloud-storage (optional) | Apache-2.0 | |

Get legal advice before you use the service commercially. The Python modules do not use the model, Mixamo files or Blender.
