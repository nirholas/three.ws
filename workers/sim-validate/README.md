# sim-validate

Checks that a physics-ready OpenUSD asset behaves in a simulator. It drops the asset 20 cm onto a floor in seven poses with the open-source [Newton](https://github.com/newton-physics/newton) engine. Every drop must land, come to rest, stay above the floor and never gain energy. When one does not, the report says what is likely wrong with the file.

## Run it

No GPU is needed. The build runs the tests, including real drops, so it takes several minutes.

```bash
docker build -t sim-validate workers/sim-validate
```

If you have no asset at hand, write a sample box:

```bash
docker run --rm sim-validate python fixtures.py > box.usda
```

Check a file from the command line:

```bash
docker run --rm -v "$PWD:/work:ro" sim-validate python simulate.py /work/box.usda
```

The report is printed as JSON. A simple box takes about 15 seconds on a CPU. The exit code is `0` when the asset passed, `1` when it failed, and `2` when nothing was checked.

Or run it as a service:

```bash
docker run --rm -p 127.0.0.1:8080:8080 -e API_KEY=dev -v sim-reports:/data sim-validate

curl http://localhost:8080/check/file -H 'Authorization: Bearer dev' --data-binary @box.usda
# {"check_id":"<id>","status":"queued",...}

curl http://localhost:8080/checks/<id> -H 'Authorization: Bearer dev'
```

## What the file needs

- Z up, in metres and kilograms: `upAxis = "Z"` and `metersPerUnit = 1`
- A default prim with `RigidBodyAPI` and an authored `physics:mass`, and no scale on it
- Mesh colliders
- No second rigid body inside it, such as a hinged lid

Files that break one of these rules are refused with the reason, because the engine would load them and give a wrong answer. Center of mass and inertia are optional. The asset must be one file, so package textures and references as USDZ.

## API

Every request except `/health` needs `Authorization: Bearer <API_KEY>`.

| Endpoint | Send | Returns |
|---|---|---|
| `POST /check/file?seed=0` | The raw `.usd`, `.usda`, `.usdc` or `.usdz` file, up to 128 MB | A record with `check_id` |
| `POST /check` | `{ "usd_url": "https://...", "seed": 0 }` | The same |
| `GET /checks/{check_id}` | | The record |
| `GET /health` | | Versions and the storage in use |

`seed` picks the last two of the seven poses. Checks run one at a time. The record's `status` goes from `queued` to `running` to `done` or `error`. Sending the same file and seed again returns the stored record.

When the record is `done`, `simulation` holds the report:

| `simulation.status` | Meaning |
|---|---|
| `passed` | Every drop passed |
| `failed` | At least one drop failed. `causes` and `advice` say why. |
| `not_applicable` | There is nothing to drop: no rigid body, or one moved by animation |
| `unavailable` | The engine could not run, and `reason` says why. Send the file again to retry. |

`error` means the file could not be judged. A request is refused with `400` for something that is not a USD file or a URL that is not allowed, `401` without the right key, `413` above 128 MB and `422` for a bad `seed`.

## Limits a drop is judged by

| Limit | Value |
|---|---|
| Must come to rest within | 6 s, for at least half a second |
| Speed that counts as rest | 0.05 m/s and 0.05 rad/s |
| Depth below the floor at rest | 1 cm, or 10% of the thinnest side if that is less, but at least 2 mm |
| Depth below the floor at any moment | A quarter of the thinnest side |
| Energy gained | 10% |

They are in [checks.py](checks.py) with the reason for each value, and every report repeats them. A ball or a wheel can fail because it keeps rolling, which is correct physics.

A pass means the asset behaved in Newton. Other engines can treat the same file differently.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `FILES_DIR` | `/data` in the image | Folder for the reports |
| `GCS_BUCKET` | none | Store reports in this Google Cloud Storage bucket instead |
| `CHECK_TIMEOUT_SECONDS` | `600` | Time allowed for one check |
| `CHECK_MEMORY_BYTES` | 8 GiB | Memory allowed for one check |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. This mode is tested against a stand-in for the bucket, not a real one.

The first check on a processor other than the one the image was built on can take a few minutes, because Warp compiles its code for that processor. Newton uses an NVIDIA GPU if the container has one. That path has not been tested.

## Privacy

Uploaded files are deleted after the check. Reports are kept until you delete them, hold no meshes, and can only be read with the key. The service speaks plain HTTP, so put it behind a proxy with HTTPS before you expose it.

## Safety

The service checks one file at a time, each in its own process with limits on memory and time. A file that pulls in other files from the server is refused. Run the service in its container, not on a machine with files you care about.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

The first run takes a few minutes, because it compiles Newton's code for your processor.

## Licences

| Package | Licence |
|---|---|
| [Newton](https://github.com/newton-physics/newton) and `newton-usd-schemas` | Apache-2.0 |
| [Warp](https://github.com/NVIDIA/warp) | Apache-2.0. The PyPI wheel also contains NVIDIA libraries (libmathdx, NVRTC) under NVIDIA's own licences, which are included in the wheel. |
| [OpenUSD](https://github.com/PixarAnimationStudios/OpenUSD) (`usd-core`) | Tomorrow Open Source Technology License 1.0, based on Apache-2.0 |
| SciPy and NumPy | BSD-3-Clause |

They are installed from PyPI when you build the image.
