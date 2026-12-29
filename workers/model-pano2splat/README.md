# model-pano2splat

Turns 360 degree footage into a Gaussian splat scene. Send a stitched 360 video, a set of 360 photos or a raw Insta360 recording, and get back `scene.ply`, `scene.spz`, a preview video and a poster.

It runs three stages, which also work on their own from the command line:

| Stage | What it does | GPU |
|---|---|---|
| `pano_stitch` | Raw Insta360 `.insv` or `.insp` to a level equirectangular video or photo | Optional |
| `pano_sfm` | Picks sharp frames, splits each into 8 flat views and solves the camera path with COLMAP | Optional |
| `splat_train` | Trains the splat with gsplat | **NVIDIA GPU required** |

**What has been tested:** the service, `pano_stitch` and `pano_sfm` on a CPU, and the parts of `splat_train` that need no GPU. The Docker image, training itself and person masking (`--mask-operator`) have not been run.

**Read the [licences](#licences) before commercial use**, above all if you change `pano_sfm` to run on the GPU.

## Try it without a GPU

This makes a 360 video of an invented room and finds the path of the camera through it. It needs Python 3.12 and ffmpeg.

```bash
cd workers/model-pano2splat
python3 -m venv venv && . venv/bin/activate
pip install -r requirements-dev.txt

python sample_video.py room.mp4
python -m pano_sfm --input room.mp4 --out scene
```

`scene` is then a COLMAP dataset: 128 images, a camera for each, and about 10,000 points. `scene/sfm.json` describes the solve. It took under 3 minutes on 8 shared CPU cores. The warning about vertical lines is expected, because the room has only a random pattern on its walls.

Use a new folder for `--out`, or one from an earlier solve, whose result is then replaced. `pano_sfm` refuses a folder that has other `images`, `masks` or `sparse` folders in it.

With a GPU and the packages in `requirements.d/splat_train.txt`, train on that folder:

```bash
python -m splat_train --colmap scene --out splat --world-up +y --preview-video
```

Raw Insta360 files are stitched first:

```bash
python -m pano_stitch --input VID_00_001.insv,VID_10_001.insv --out stitched --level-horizon
```

`pano_stitch` accepts recordings from the ONE X, ONE X2, ONE R, ONE RS and the X2 to X6, and no other camera. Only X3 and X5 recordings have been stitched from real footage. The other cameras, and `.insp` photos from any of them, have not been tried with real footage.

Run any stage with `--help` for its options. A stage prints its progress as JSON lines. When it fails, the last line of stderr is `{"error", "message"}` and the exit code is 1 (internal error), 2 (unsupported input), 3 (damaged input) or 4 (the scene could not be reconstructed well enough).

## Run the service

You need Docker with the [NVIDIA Container Toolkit](https://github.com/NVIDIA/nvidia-container-toolkit).

```bash
docker build -t pano2splat workers/model-pano2splat
docker run --rm --gpus all -p 8080:8080 -e API_KEY=dev -v pano2splat-data:/data pano2splat
```

Start a job with the address of a video:

```bash
curl http://localhost:8080/infer \
  -H 'Authorization: Bearer dev' \
  -H 'Content-Type: application/json' \
  -d '{"task":"splat","source_kind":"equirect_video","source_url":"https://example.com/walk.mp4","quality":"preview"}'
```

```json
{ "task_id": "5d567696841d4806a2d45e34cd655646" }
```

Ask for the result until `status` is `succeeded`, then download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o scene.spz http://localhost:8080/files/TASK_ID/scene.spz -H 'Authorization: Bearer dev'
```

There is no upload endpoint. Sources must be on a public `https://` address that needs no login. For files on your own disk, use the stages from the command line.

## API

| Endpoint | What it does |
|---|---|
| `POST /infer` | Starts a job. Answers `202` with `task_id` |
| `GET /tasks/{task_id}` | `status`, `stage`, `progress` from 0 to 1, `queue_position` while it waits, then `result` or `error` |
| `DELETE /tasks/{task_id}` | Cancels the job and ends its processes |
| `GET /files/{task_id}/{name}` | A result file, with Range support |
| `GET /health` | Which stages, packages and GPU this machine has. Needs no key |

Fields of `POST /infer`:

| Field | Meaning |
|---|---|
| `task` | `splat`, or `stitch` to stop after stitching an Insta360 file |
| `source_kind` | `equirect_video` (MP4, MOV, WebM, MKV), `equirect_images` (JPEG, PNG), `insv` or `insp` |
| `source_url` or `source_urls` | One video, up to 1000 photos, or one `.insv` file per lens |
| `quality` | `preview`, `standard` (the default) or `high` |
| `trim` | `{"start_s": 5, "end_s": 60}`, times in the video |
| `job_id` | Any text of yours. It comes back with the task |

Videos and photos must be exactly twice as wide as they are tall. A single `.insp` photo can be stitched but not made into a splat.

| `quality` | Frames per second, at most | Training steps | Gaussians, at most |
|---|---|---|---|
| `preview` | 1, 120 | 7,000 | 3 million |
| `standard` | 2, 300 | 30,000 | 3 million |
| `high` | 3, 600 | 30,000 | 6 million |

A result has `ply_url`, `spz_url`, `preview_url` and `poster_url`, or `equirect_url` after stitching, with `stats` and `timings_s`. A splat from an Insta360 file has `equirect_url` as well.

Errors are `{"error", "message"}`: `400` for a bad request or address, `401` without the right key, `404` for an unknown task, `413` for a body over 8 MB and `429` when the queue is full. Problems found later, such as a dead link, are in `error` on the task.

One job runs at a time. A job cut off by a restart ends as `failed` with the code `worker_lost`; send it again.

`ok` in `/health` only means that the service answers. Look at `gpu_available` and `stages` to see if it can train.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `FILES_DIR` | `/data` in the image, otherwise required | Where results are kept |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | The address of `/files` as callers see it, used in result links |
| `PUBLIC_RESULTS` | not set | `1` lets anyone with a result link open it without the key |
| `GCS_BUCKET` | not set | Keep results in this Google Cloud Storage bucket instead |
| `SIGNING_SA` | the account it runs as | The service account that signs bucket links |
| `WORK_DIR` | the temp folder | Scratch space for downloads and frames. It must exist |
| `MAX_QUEUE` | `8` | Jobs that may wait |
| `MAX_SOURCE_BYTES` | 8 GiB | Download limit per job |
| `DOWNLOAD_TIMEOUT_S` | `3600` | Time allowed for the downloads of one job |
| `STAGE_TIMEOUT_PANO_STITCH_S`, `STAGE_TIMEOUT_PANO_SFM_S`, `STAGE_TIMEOUT_SPLAT_TRAIN_S` | `10800`, `10800`, `14400` | Time allowed for each stage |
| `PANO_SFM_VOCAB_TREE` | not set | Your copy of COLMAP's vocabulary tree |
| `PANO_SFM_CACHE` | `~/.cache/pano_sfm` | Where the downloaded tree is kept |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. Links are then signed and last up to 7 days. Several copies of the service can share a bucket or a `FILES_DIR`.

`pano_sfm` downloads the vocabulary tree from COLMAP's GitHub release on first use and checks its hash. It is used to notice when the camera comes back to a place. Without it the solve still runs, with a warning.

## Good to know

- Results are never deleted. Clean `FILES_DIR` or the bucket yourself.
- A stitched photo keeps its EXIF data, **including the GPS position** if the camera stored one.
- Scenes have no real-world scale: the camera farthest from the centre is 1 unit away.
- The service downloads from addresses callers choose. It refuses private addresses, and ignores proxy settings because it could not check them through a proxy. Run it without access to your internal network as well.
- It speaks plain HTTP. Put it behind something that adds HTTPS.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```

They need ffmpeg. Two tests are for packages that are optional here, `spz` and `google-cloud-storage`; `requirements-dev.txt` says how to add them. One trains for real and only runs when `SPLAT_TRAIN_TEST_DATASET` names a COLMAP dataset, on a GPU.

## Licences

This code is Apache-2.0. Parts are adapted from gsplat (Apache-2.0) and COLMAP (BSD-3-Clause); see [NOTICE](NOTICE). The test recordings have [their](tests/fixtures/insta360/LICENSES.md) [own](tests/fixtures/pano_sfm/README.md) terms.

| Used | Licence | Commercial use |
|---|---|---|
| [COLMAP](https://colmap.github.io/license.html), as `pycolmap` | BSD-3-Clause | Allowed, with the next row in mind |
| SiftGPU, inside the `pycolmap` packages | [Its own](https://github.com/colmap/colmap/blob/main/src/thirdparty/SiftGPU/LICENSE) | **Its licence covers educational, research and non-profit purposes only.** This code finds features on the CPU and does not call it, but the installed file contains it. If you install `pycolmap-cuda12`, the GPU path does use it |
| [gsplat](https://github.com/nerfstudio-project/gsplat), [torchmetrics](https://github.com/Lightning-AI/torchmetrics) | Apache-2.0 | Allowed |
| [spz](https://github.com/nianticlabs/spz) | MIT | Allowed |
| DeepLabV3 weights from [torchvision](https://github.com/pytorch/vision#pre-trained-model-license), which find the person holding the camera | None stated for the weights. torchvision says their terms may follow from the training data, here COCO | Check first. The service always uses them for splats. On the command line, leave out `--mask-operator` |
| Vocabulary tree from COLMAP's releases | None stated | Check first. Set `PANO_SFM_VOCAB_TREE` to a path that does not exist to do without it |

The image also contains NVIDIA's CUDA libraries and Ubuntu's ffmpeg, which have their own terms.

Insta360 is a trademark of its owner. This project is not affiliated with it.
