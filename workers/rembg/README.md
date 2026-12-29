# rembg

Removes the background from a picture and returns a transparent PNG. A small service around [rembg](https://github.com/danielgatis/rembg). It runs on the CPU.

**Check the [model licences](#licences) before commercial use.** The default model has no clear permission for it.

## Run it

```bash
docker build -t rembg-worker workers/rembg
docker run --rm -p 8080:8080 -e API_KEY=dev -v rembg-data:/data rembg-worker
```

It is ready when `curl http://localhost:8080/health` answers. Send a picture:

```bash
{ printf '{"image":"data:image/jpeg;base64,'; base64 < photo.jpg | tr -d '\n'; printf '"}'; } |
  curl http://localhost:8080/remove \
    -H 'Authorization: Bearer dev' \
    -H 'Content-Type: application/json' \
    --data-binary @-
```

```json
{ "task_id": "2f1c...", "status": "queued", "model": "isnet-general-use" }
```

Then ask for the result until `status` is `done`, and download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o cutout.png http://localhost:8080/files/rembg/TASK_ID.png
```

## API

| Endpoint | What it does |
|---|---|
| `POST /remove` | Starts a job. Body: `image`, and optionally `model` |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /files/rembg/{task_id}.png` | The result. Needs no key |
| `GET /health` | The models loaded and available. Needs no key |

`image` is a PNG, JPEG or WebP up to 16 MB, as a `data:image/...;base64,` URI or a public `https://` URL. The result has the same size as the picture.

A finished task has `result_url`, `width`, `height` and `elapsed_ms`. A failed one has `error`. If the model found no subject, or kept the whole picture, the task fails with `reason` set to `empty` or `whole_frame`.

Bad pictures and dead links are reported on the task, not on `POST /remove`. The status is `401` without the right key, `404` for an unknown task and `503` when storage cannot be read.

A restart loses the jobs that were not finished. Their status stays `queued`, so send them again.

## Models

| `model` | Notes |
|---|---|
| `isnet-general-use` | The default |
| `u2net` | General use, faster |
| `birefnet-general-lite` | Several times slower. Give the container 8 GB of memory |
| `silueta` | A smaller `u2net` |
| `u2net_human_seg` | For people |

The first three are in the image. The other two download when first used, and again in each new container unless you mount a volume at `/models`. `isnet` and `birefnet` work as short names. Any other name runs the default model, and the response says which model that is.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `MODEL` | `isnet-general-use` | The model used when a request does not name one |
| `MAX_CONCURRENT` | `4` | Jobs running at once. `birefnet-general-lite` always runs one at a time |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | The address of `/files` as callers see it, used in `result_url` |
| `FILES_DIR` | `/data` in the image | Where results are kept |
| `FILES_TTL_HOURS` | `72` | Older files are deleted, checked at most once an hour when a file is requested |
| `GCS_BUCKET` | not set | Keep results in this Google Cloud Storage bucket instead |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so the bucket must allow public reads.

To run more than one copy, give them the same bucket or `FILES_DIR`. Any copy can then answer for a finished task.

## Safety

Anyone with a result link can open it; the link contains a random id. The service downloads pictures from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well.

## Tests

```bash
pip install -r requirements.txt
python -m pytest test_worker_security.py   # needs pytest
python test_rembg_policy.py
python test_task_store.py
python test_result_store.py
python test_input_checks.py
python test_result_checks.py
python test_task_routes.py   # runs the default model
python test_rembg_smoke.py   # runs the first three models
```

The image build runs them all except the first. The last two download the models if they are missing.

## Licences

rembg is MIT, but [its licence does not cover the models](https://github.com/danielgatis/rembg/issues/837). Each model has its own terms:

| Model | Licence | Commercial use |
|---|---|---|
| [`birefnet-general-lite`](https://github.com/ZhengPeng7/BiRefNet#commercial-use-of-the-released-weights) | MIT | Allowed, says the author, although some of the training data is for non-commercial use |
| [`u2net`](https://github.com/xuebinqin/U-2-Net) and `silueta`, made from it | Apache 2.0, [says the author](https://github.com/xuebinqin/U-2-Net/issues/208), who also asks you to check the terms of the training data ([DUTS](http://saliencydetection.net/duts/), which says only "all rights reserved") | Not ruled out, but check the training data first |
| `u2net_human_seg` | The same | **Its training data, [Supervisely Persons](https://github.com/supervisely-ecosystem/persons#license), is for non-commercial use only** |
| [`isnet-general-use`](https://github.com/xuebinqin/DIS) | The code is Apache 2.0. The model has no stated licence | **Not cleared.** The authors' DIS5K dataset is for non-commercial use only, and [requests for permission](https://github.com/xuebinqin/DIS/issues/150) had no answer when this was written |

To avoid the default model, set `MODEL=birefnet-general-lite` or `MODEL=u2net`. Callers can still ask for the others by name.
