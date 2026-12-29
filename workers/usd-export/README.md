# usd-export

Converts a GLB model to OpenUSD with collision shapes, mass, friction and semantic labels, then checks the result with two validators. Use it as a command line tool or as an HTTP service. It runs on the CPU.

## Command line

Tested with Python 3.12.

```sh
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python export.py chair.glb out --prompt "wooden dining chair"
```

This writes into `out/`:

| File | Contents |
|---|---|
| `asset.usd` | the stage in binary form |
| `asset.usda` | the same stage as text |
| `asset.usdz` | one file with the stage and its textures |
| `asset.zip` | `asset.usd`, `asset.usda` and `textures/` |
| `textures/` | PNG and JPEG textures |
| `report.json` | object class, scale, physics values, statistics, warnings and validator results |

Files with the same names are overwritten. Everything else in the folder is left alone.

| Option | Meaning |
|---|---|
| `--prompt` | a description of the object; picks its class, density, friction and typical size |
| `--category` | `avatar`, `creature`, `vehicle`, `accessory` or `scene`; used when the prompt names nothing known |
| `--label` | sets the class label; a known name such as `building` also sets the physics |
| `--size-m` | longest side in meters |
| `--density` | density in kg/m³ |
| `--hull-vertex-limit` | most vertices per convex collision hull; 64 is what physics engines commonly use |
| `--no-validate` | skips both validators |

The exit code is 0 on success, 1 if a validator reports an error and 2 if the input cannot be converted.

GLB files compressed with `EXT_meshopt_compression` need the [gltfpack](https://github.com/zeux/meshoptimizer) program on `PATH`, or its location in `GLTFPACK_BIN`. The Docker image includes it.

## What it does

- **Coordinates.** The stage is Z-up in meters. The model stands on the ground at the origin.
- **Scale.** If the native size is not plausible for the object's class, the model is rescaled to a typical size. The report says which rule was used. `--size-m` overrides it.
- **Materials.** glTF PBR materials become `UsdPreviewSurface`. WebP textures become PNG. Features that cannot be represented are listed in the report under `unmapped_material_features`.
- **Moving objects.** The mesh is split into convex hulls with CoACD and gets a rigid body, mass, center of mass and inertia. Mass is volume times the density of the class, so treat it as an estimate unless you set the density.
- **Static objects.** Buildings, trees and terrain get one exact triangle mesh collider and no rigid body.
- **Skeletons.** Skins, blend shapes and animations become `UsdSkel`, sampled at 30 frames per second for at most 120 seconds. The body is kinematic.
- **Hinges.** In a static asset, a glTF node with the extras below becomes a separate rigid body on a revolute joint. `axis` is in the node's own frame, the node's origin is the hinge point, and the limits are degrees from the pose in the file.

```json
{"threews_physics": {"joint": "revolute", "axis": [0, 1, 0], "lower_deg": -70, "upper_deg": 20, "label": "door", "density": 500}}
```

The class, density and size tables are in `semantics.py`.

Draco compression, external buffers, external images and unknown required extensions are refused with a message.

## Service

```sh
docker build -t usd-export .
docker run --rm -p 8080:8080 -e API_KEY=change-me -v usd-data:/data usd-export
```

The build runs the tests, so it takes a few minutes. The container runs as an unprivileged user (uid 10001). If you mount a host folder at `/data` instead of a named volume, that user must be able to write to it.

```sh
curl -X POST http://localhost:8080/export \
  -H "Authorization: Bearer change-me" -H "Content-Type: application/json" \
  -d '{"glb_url": "https://example.com/chair.glb", "prompt": "wooden dining chair"}'

curl http://localhost:8080/tasks/TASK_ID -H "Authorization: Bearer change-me"
```

To convert a file on your machine with the image:

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" usd-export \
  python export.py /work/chair.glb /work/out --prompt "wooden dining chair"
```

### API

| Route | Key needed | Result |
|---|---|---|
| `POST /export` | yes | 202 with a task record, or 200 with the finished record if the same request was exported before |
| `GET /tasks/{task_id}` | yes | the task record |
| `GET /files/{task_id}/{path}` | no | a finished file, with local storage only |
| `GET /health` | no | exporter and OpenUSD versions |

Fields of `POST /export`:

| Field | Meaning |
|---|---|
| `glb_url` | required; an https address of a GLB of at most 96 MiB |
| `prompt`, `category`, `label` | as on the command line |
| `size_m` | above 0.01, at most 500 |
| `density_kg_m3` | above 1, at most 25000 |
| `hull_vertex_limit` | 8 to 255 |
| `creation_id` | your own id for the model, stored in the asset |

A task record has `task_id`, `status` (`queued`, `running`, `done` or `error`) and `stage`. A finished one adds `files` (links to `usd`, `usda`, `usdz`, `zip` and `report`) and `summary`. A failed one adds `error`.

The task id is a hash of the request and the exporter version. The same address is not downloaded again after a successful export, even if the file behind it changed.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | none, required | the secret callers send as a bearer token |
| `FILES_DIR` | `/data` in the image | folder for finished files and task records |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | address of `GET /files` as callers see it, used in the returned links |
| `GCS_BUCKET` | none | store in this Google Cloud Storage bucket instead of `FILES_DIR` |
| `MAX_CONCURRENT` | `2` | exports that run at the same time |
| `ALLOW_LOCAL_URLS` | off | `1` accepts http addresses and addresses on this machine or its network |
| `GLTFPACK_BIN` | `gltfpack` | the gltfpack program |
| `GLTFPACK_TIMEOUT_S` | `120` | time limit for decoding a compressed GLB |

Outside Docker, set `API_KEY` and `FILES_DIR` and run `uvicorn main:app --port 8080`.

### Before you put it online

- Finished files can be read by anyone who has the link. They are never deleted, so clean up the folder yourself.
- Leave `ALLOW_LOCAL_URLS` off. With it on, callers can make the service read addresses inside your network.
- Large models need a lot of memory. Set a limit with `docker run --memory`.
- Query strings and passwords in `glb_url` are left out of the asset, the report and the task record.

### Google Cloud Storage

Only needed if you set `GCS_BUCKET`. Build with `docker build --build-arg WITH_GCS=1 -t usd-export .`, or install `requirements-gcs.txt`, and provide Google application default credentials. The returned links are plain object addresses, so they work only if the bucket is publicly readable. The task records are in the same bucket.

## Tests

```sh
python test_export.py
python test_hull_limit.py
python test_local_storage.py
python test_input_safety.py
python test_newton_checks.py
pip install -r requirements-dev.txt && python test_preview.py
```

The first four also run in the Docker build. None of them use the internet.

Two optional checks load an exported file into the [Newton](https://github.com/newton-physics/newton) physics engine. Install `requirements-newton.txt` in a separate environment first.

```sh
python drop_test.py out/asset.usd    # drops a rigid body on the floor
python hinge_test.py out/asset.usd   # opens and closes the hinges of a building
```

`render_preview.py` draws the source, the USD meshes and the collision shapes side by side. It needs `requirements-dev.txt`.

```sh
python render_preview.py --glb chair.glb --usd out/asset.usdz --out preview.png
```

The tests cover the validators and Newton only. Check exports in your target simulator.

## Licenses of the main dependencies

| Package | License |
|---|---|
| usd-core (OpenUSD) | Tomorrow Open Source Technology License 1.0, a modified Apache 2.0 |
| omniverse-asset-validator | Apache-2.0 |
| coacd, trimesh, rtree | MIT |
| numpy, scipy, networkx | BSD |
| Pillow | MIT-CMU |
| fastapi, pydantic | MIT |
| starlette, uvicorn, httpx | BSD-3-Clause |
| gltfpack (Docker image) | MIT |
| google-cloud-storage (optional) | Apache-2.0 |
| matplotlib (preview only) | matplotlib license, based on the PSF license |
| newton, warp-lang (optional checks) | Apache-2.0 |
