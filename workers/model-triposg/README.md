# model-triposg

Turns one photo, or a sketch with a short prompt, into a 3D mesh. A small service around [TripoSG](https://github.com/VAST-AI-Research/TripoSG). The result is a GLB with geometry only: no colours or textures.

Check the [licences](#licences) of the background removal model before commercial use.

## Run it

You need an NVIDIA GPU, Docker with the NVIDIA container toolkit, and about 13 GB for the weights. TripoSG asks for more than 8 GB of GPU memory. Loading both the photo and sketch models may need more memory.

Download the weights. The second set is only for sketches:

```bash
pip install huggingface_hub
hf download VAST-AI/TripoSG --local-dir weights/triposg
hf download VAST-AI/TripoSG-scribble --local-dir weights/triposg-scribble
```

Photos also need the [rembg](../rembg) worker, which removes the background. Build both and start them on one network, with the same key:

```bash
docker build -t rembg-worker workers/rembg
docker build -t triposg-worker workers/model-triposg
docker network create mesh
docker run -d --name rembg --network mesh \
  -e API_KEY=dev -e PUBLIC_FILES_BASE=http://rembg:8080/files rembg-worker
docker run --rm --gpus all --network mesh -p 8080:8080 \
  -e API_KEY=dev -e REMBG_SERVICE_URL=http://rembg:8080 \
  -v "$PWD/weights:/weights:ro" -v triposg-data:/data triposg-worker
```

It is ready when `curl http://localhost:8080/health` shows `"ready":true`. Send a photo:

```bash
{ printf '{"images":["data:image/jpeg;base64,'; base64 < photo.jpg | tr -d '\n'; printf '"]}'; } |
  curl http://localhost:8080/infer \
    -H 'Authorization: Bearer dev' \
    -H 'Content-Type: application/json' \
    --data-binary @-
```

```json
{ "task_id": "2f1c...", "status": "queued", "model": "triposg", "mode": "image", "updated_at": 1767000000.0 }
```

Ask for the result until `status` is `done`, and download it:

```bash
curl http://localhost:8080/tasks/TASK_ID -H 'Authorization: Bearer dev'
curl -o mesh.glb http://localhost:8080/files/triposg/TASK_ID.glb
```

For a sketch, dark lines on white, add a mode and say what it shows. This does not use the rembg worker:

```json
{ "images": ["data:image/png;base64,..."], "mode": "scribble", "prompt": "an owl" }
```

## API

| Endpoint | What it does |
|---|---|
| `POST /infer` | Starts a job |
| `GET /tasks/{task_id}` | `status` is `queued`, `running`, `done` or `failed` |
| `GET /files/triposg/{task_id}.glb` | The result. Needs no key |
| `GET /health` | Whether the model is loaded. Needs no key |
| `GET /` | The service name, modes and endpoints. Needs no key |

Fields of `POST /infer`:

| Field | Default | Meaning |
|---|---|---|
| `images` | required | A list of 1 to 6 pictures. Only the first is used |
| `mode` | `image` | `image` or `scribble`. Any other value runs `image`; the response says which ran |
| `prompt` | empty | What the sketch shows, up to 1000 characters. Required in scribble mode, ignored in image mode |
| `scribble_confidence` | `0.4` | How closely to follow the sketch, 0 to 1 |
| `target_polycount` | not set | Reduce the mesh to this many faces, 100 to 1,000,000 |
| `seed` | `0` | Another seed gives another mesh |

A picture is a PNG, JPEG or WebP up to 16 MB and 50 megapixels, as a `data:image/...;base64,` URI or a public `https://` URL that downloads within 60 seconds. Pictures over 2000 pixels on a side are made smaller. A picture that already has a transparent background is used as it is, without the rembg worker.

A finished task has `result_url` and `elapsed_ms`. A failed one has `error`. Problems with a picture are reported on the task, not on `POST /infer`.

`POST /infer` answers `401` without the right key, `413` over 24 MB, `422` for a bad field and `429` when too many jobs are waiting. `GET /tasks` answers `404` for an unknown task and `503` when storage cannot be read.

If `ready` stays `false` and `load_error` is set, the model did not load. The log has the details, and every job fails with that reason.

Jobs run one at a time. A restart loses the unfinished ones, and 30 minutes after their last change they are reported as `failed`.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send. The rembg worker must have the same one |
| `REMBG_SERVICE_URL` | not set | Address of the rembg worker. Without it, photos need a transparent background |
| `REMBG_MODEL` | `birefnet-general-lite` | The model it runs. Give that container 8 GB of memory for the default |
| `REMBG_TIMEOUT_S` | `120` | Time allowed for removing one background |
| `WEIGHTS_DIR` | `/weights/triposg` | Weights for photos |
| `SCRIBBLE_WEIGHTS_DIR` | `/weights/triposg-scribble` | Weights for sketches, loaded with the first sketch |
| `MAX_QUEUED` | `10` | Unfinished jobs accepted before a `429` |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | The address of `/files` as callers see it, used in `result_url` |
| `FILES_DIR` | `/data` in the image | Where results are kept |
| `FILES_TTL_HOURS` | `72` | Older results and task records are deleted, checked at most once an hour when a file is requested |
| `GCS_BUCKET` | not set | Keep results in this Google Cloud Storage bucket instead |

If the rembg worker keeps its results locally, its `PUBLIC_FILES_BASE` must start with the value of `REMBG_SERVICE_URL`, as in the example.

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. `result_url` is then the object's public address, so the bucket must allow public reads. Give `allUsers` the role Storage Legacy Object Reader. Storage Object Viewer would also let anyone list the bucket and so find every result.

To run more than one copy, give them the same bucket or `FILES_DIR`. Any copy can then answer for a task. One limit: a job that waits or runs for over 30 minutes is reported as `failed` by the other copies until it finishes.

## Safety

Anyone with a result link can open it; the link contains a random id. The service downloads pictures from addresses callers choose. It refuses private addresses, but run it without access to your internal network as well.

## Tests

They need Python 3.11 or later, but no GPU or weights. On Debian and Ubuntu, MeshLab needs `apt install libgl1 libopengl0 libglib2.0-0`.

```bash
pip install -r requirements-dev.txt
python -m pytest
```

The tests replace PyTorch and TripoSG with stand-ins, so they do not check the quality of a mesh. The image build checks that the real TripoSG code can be imported.

## Licences

| Part | Licence | Limits |
|---|---|---|
| [TripoSG code](https://github.com/VAST-AI-Research/TripoSG/tree/a2fce33522cebc080247ad35ab811aeeedc19581) | MIT. Parts adapted from Hugging Face Diffusers are Apache 2.0, says its [NOTICE](https://github.com/VAST-AI-Research/TripoSG/blob/a2fce33522cebc080247ad35ab811aeeedc19581/NOTICE) | |
| Weights: [TripoSG](https://huggingface.co/VAST-AI/TripoSG), [TripoSG-scribble](https://huggingface.co/VAST-AI/TripoSG-scribble) | MIT, say the model pages | |
| [MeshLab](https://github.com/cnr-isti-vclab/PyMeshLab), for `target_polycount` | GPL 3 | Applies if you pass on the image |
| Background removal | See [rembg](../rembg#licences) | Depends on the model |

TripoSG's own scripts remove backgrounds with RMBG-1.4, which needs a paid licence for commercial use. This service does not download or load it.

TripoSG also has an optional faster decoder, FlashVDM. The image leaves it out and the service never turns it on. Its [licence](https://github.com/VAST-AI-Research/TripoSG/blob/a2fce33522cebc080247ad35ab811aeeedc19581/triposg/flashvdm/LICENSE) gives no rights in the EU, the UK and South Korea, and it needs [diso](https://github.com/SarahWeiii/diso/blob/main/LICENSE), which is for non-commercial use only. Versions of TripoSG before the one pinned here always import both.
