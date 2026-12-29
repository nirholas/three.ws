# model-panodepth

Turns one 360 degree photo into a depth map in metres and a 3D shell you can look around in. A small service around [MoGe-2](https://github.com/microsoft/MoGe), a Microsoft model that estimates depth from a single picture.

**The model weights are for non-commercial use only** (CC BY-NC-SA 4.0). See [Licences](#licences).

For each photo you get three files:

| File | What it is |
|---|---|
| `scene.glb` | A mesh around the camera with the photo as its texture. It is cut open where the depth jumps, so moving off centre shows gaps instead of stretched surfaces |
| `scene.ply` | A coloured point cloud |
| `depth.exr` | The distance from the camera to each pixel in metres, as 32-bit floats. 0 means the model found no surface |

All three use metres. The mesh and the points have the camera at the origin, +Y up, and the centre of the photo towards -Z.

## Run it

You need an NVIDIA GPU, the [NVIDIA Container Toolkit](https://github.com/NVIDIA/nvidia-container-toolkit) and Docker with BuildKit. The build downloads the 1.3 GB of weights from Hugging Face.

```bash
docker build -t model-panodepth workers/model-panodepth
docker run --rm --gpus all -p 127.0.0.1:8080:8080 -e API_KEY=dev -v depth:/data model-panodepth
```

Send the address of a panorama. This one is [CC0, from Poly Haven](https://polyhaven.com/a/brown_photostudio_02):

```bash
curl http://localhost:8080/infer \
  -H 'Authorization: Bearer dev' \
  -H 'Content-Type: application/json' \
  -d '{"image_url": "https://dl.polyhaven.org/file/ph-assets/HDRIs/exr/2k/brown_photostudio_02_2k.exr"}'
# {"task_id":"a672..."}
```

Ask for the result until `status` is `succeeded` or `failed`, then download the files:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -O http://localhost:8080/files/depth/TASK_ID/scene.glb
```

The first photo also waits for the model to load. Joining the views into one depth map runs on the CPU, and can take minutes.

## API

| Endpoint | What it does |
|---|---|
| `POST /infer` | Starts a task and returns its `task_id` |
| `GET /tasks/{task_id}` | `status` (`queued`, `running`, `succeeded` or `failed`), `stage`, `progress` from 0 to 1, then `result` or `error` |
| `GET /files/depth/{task_id}/{file}` | A result file. Needs no key |
| `GET /health` | Whether there is a GPU, and whether the weights are present and loaded. Needs no key |

`POST /infer` takes:

| Field | Default | Meaning |
|---|---|---|
| `image_url` | required | A public `https` address of a JPEG, PNG or OpenEXR file up to 200 MB. The picture must be an equirectangular panorama: twice as wide as high, within 2%, and 1024 to 16384 pixels wide |
| `mesh` | `true` | `false` skips `scene.glb` |
| `max_points` | 2000000 | Limit for `scene.ply`, 1000 to 8000000 |
| `max_faces` | 1500000 | Limit for `scene.glb`, 10000 to 4000000 |
| `job_id` | none | Your own name for the task, returned with it |

`result` has `glb_url`, `ply_url`, `depth_url` and `stats`. Some of the numbers in `stats`:

- `median_depth_m`: the median distance.
- `valid_fraction`: the share of the picture where the model found a surface.
- `sky_fill_radius_m`: pixels without a surface, such as sky, are placed on a dome of this radius in the mesh. They are left out of the point cloud.
- `license`: the licence of the weights.

A failed task has `error.code`: `unsafe_url`, `fetch_failed`, `image_too_large`, `unsupported_image`, `not_equirect`, `no_depth` or `internal`.

`POST /infer` answers `401` without the right key, `413` for a request body over 64 KB, `422` for a bad field, `400` for an address that is not allowed and `429` when too many photos are waiting. `GET /tasks` answers `404` for an unknown task and `503` when storage cannot be read.

A restart loses the tasks that were not finished. Their status stays as it was, so send them again.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `FILES_DIR` | `/data` in the image | Folder for the results |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | Address of `/files` as callers see it, used in the result links |
| `FILES_TTL_HOURS` | `72` | Older results are deleted, checked at most once an hour when a task is sent. `0` keeps them |
| `GCS_BUCKET` | none | Keep results in this Google Cloud Storage bucket instead |
| `MAX_CONCURRENT` | `1` | Photos processed at once, at least 1 |
| `MAX_QUEUE` | `32` | Unfinished tasks accepted before `429` |
| `WEIGHTS_PATH` | `/weights/moge-2-vitl-normal/model.pt` | The MoGe-2 checkpoint |
| `PANODEPTH_DEVICE` | `cuda` if there is one | `cuda` or `cpu` |
| `PANODEPTH_BATCH_SIZE` | `4` | Views per model run. Lower it if the GPU runs out of memory |
| `PANODEPTH_VIEW_RESOLUTION` | `768` | Pixels per side of each view |
| `PANODEPTH_MERGE_WIDTH` | `1920` | Width of `depth.exr`. Smaller is faster |
| `PANODEPTH_SPLIT_WIDTH` | `4096` | Width the photo is resized to before it is split |

For a bucket, build with `--build-arg WITH_GCS=1` and run as a service account that can write to it. Links are signed and last 7 days; without a key file, the account needs the Service Account Token Creator role on itself. Nothing in the bucket is deleted for you. This mode has not been tested against a real bucket.

## Use the parts from Python

`shell_mesh.py` needs only numpy and works with a 360 degree distance map from any source:

```python
import numpy as np
from shell_mesh import build_shell, write_glb

distance = np.full((512, 1024), 3.0, dtype=np.float32)  # metres, twice as wide as high
valid = np.ones_like(distance, dtype=bool)
shell = build_shell(distance, valid, max_faces=200_000)
write_glb("scene.glb", shell, open("panorama.jpg", "rb").read())
```

`EDGE_RATIO` and `DEPTH_JUMP` in that file decide where the mesh is cut open.

## How it works

MoGe-2 expects normal pictures, so the panorama is split into 12 overlapping views of 90 degrees. The model runs on each view, and MoGe's own panorama code joins the distances into one map. That step loses the overall scale, so the service compares the joined map with the views, which are in metres, and corrects it.

The distances are estimates, not measurements.

## Safety

- Anyone with a result link can open it. The link contains a random id.
- The service downloads pictures from addresses callers choose. It refuses private addresses, but a name can change its address between the check and the download, so run it without access to your internal network as well.
- It speaks plain HTTP. Put it behind a proxy with HTTPS before you expose it.
- Give it enough memory: decoding the largest OpenEXR file it accepts (16384 x 8192, four 32-bit channels) took 4.3 GB, before any depth work.

## Tests

They need Python 3.12, but no GPU, PyTorch or weights. A made-up room stands in for the model's output.

```bash
cd workers/model-panodepth
pip install -r requirements-dev.txt
pip install --no-deps -r requirements-moge.txt
python -m pytest
```

The image build runs them too, and loads the real weights once.

## Licences

| Part | Licence |
|---|---|
| [MoGe-2 weights](https://huggingface.co/microsoft/moge-2-vitl-normal) | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): **non-commercial use only**, with attribution, and changed versions under the same licence |
| [MoGe](https://github.com/microsoft/MoGe) code | MIT, with DINOv2 parts under Apache 2.0 |
| [utils3d-moge](https://github.com/EasternJournalist/utils3d-moge) | MIT |
| [OpenEXR](https://github.com/AcademySoftwareFoundation/openexr) | BSD-3-Clause |
| [PyTorch](https://github.com/pytorch/pytorch/blob/v2.8.0/LICENSE) and [torchvision](https://github.com/pytorch/vision/blob/v0.23.0/LICENSE) | BSD-3-Clause |
| [OpenCV](https://github.com/opencv/opencv/blob/4.12.0/LICENSE) | Apache 2.0. Its Python wheel also contains FFmpeg and other libraries under their own licences, listed in the wheel's `LICENSE-3RD-PARTY.txt` |
| [Pillow](https://github.com/python-pillow/Pillow/blob/13.0.0/LICENSE) | MIT-CMU |

The model card also says that several of the training datasets have non-commercial or research-only terms. It asks users to follow those as well, and carries this notice:

> This model was made using the Waymo Open Dataset, provided by Waymo LLC under the Waymo Dataset License Agreement for Non-Commercial Use, available at https://waymo.com/open/terms, and your access and use of such work are governed by the terms and conditions therein.

The weights are not in this repository, but the image you build contains them. Their terms apply if you pass the image on. The base image is NVIDIA's CUDA image, which has [its own licence](https://docs.nvidia.com/cuda/eula/index.html).
