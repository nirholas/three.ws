# pointcloud-ingest

Turns laser scans into files a web page can use. It converts LAS, LAZ, E57 and PLY to [COPC](https://copc.io), a LAZ file that a browser can load piece by piece. From a scan of one room it also finds the floor, ceiling and walls, and draws a top-down wall map with real measurements.

## Run it

The image is for x86-64 only and takes about 5 GB of disk. It needs no GPU.

```bash
docker build -t pointcloud-ingest workers/pointcloud-ingest
docker run --rm -p 127.0.0.1:8080:8080 -e API_KEY=dev -v scans:/data pointcloud-ingest
```

If you have no scan at hand, make a sample room of 4 x 3 x 2.5 m:

```bash
docker run --rm pointcloud-ingest python fixtures.py > room.ply
```

Upload a scan, then use the `source` it returns:

```bash
curl -T room.ply http://localhost:8080/scans/room.ply -H 'Authorization: Bearer dev'
# {"source":"local:pointclouds/uploads/<id>/room.ply","bytes":1597274}

SOURCE='local:pointclouds/uploads/<id>/room.ply'

curl http://localhost:8080/ingest -H 'Authorization: Bearer dev' \
  -H 'Content-Type: application/json' -d "{\"source\": \"$SOURCE\"}"

curl http://localhost:8080/extract -H 'Authorization: Bearer dev' \
  -H 'Content-Type: application/json' -d "{\"source\": \"$SOURCE\"}" -o room.json
```

This draws the wall map as an image:

```python
import base64, json
r = json.load(open("room.json"))["raster"]
open("walls.pgm", "wb").write(b"P5 %d %d 255\n" % (r["width"], r["height"]) + base64.b64decode(r["gray_b64"]))
```

## API

Every request except `/health` needs `Authorization: Bearer <API_KEY>`.

| Endpoint | Send | Returns |
|---|---|---|
| `PUT /scans/{filename}` | The raw file, up to 8 GB | `source` |
| `POST /ingest` | `source`, and optionally `in_srs`, `out_srs`, `denoise`, `voxel` | `copc_url`, `source`, `num_points`, `bounds`, `srs`, `bytes` |
| `POST /extract` | `source`, and optionally `up`, `pixel_m` | `up_axis`, `floor`, `ceiling`, `ceiling_height_m`, `wall_planes`, `floor_footprint`, `raster` |
| `GET /files/{path}` | | A stored file, with `Range` support |
| `GET /health` | | Versions and the storage in use |

- `source` is an `https` URL, or the value an upload or an ingest returned.
- `in_srs` is the coordinate system of the scan as an EPSG code, such as `EPSG:32631`, and replaces the one in the file. `out_srs` converts to another one.
- `denoise` is on by default and removes stray points.
- `voxel` keeps one point per cube of this size, in the units of the result.
- `up` is `auto`, `x`, `y` or `z`.
- `pixel_m` is the size of one map pixel in metres, from 0.005 to 0.25. The default is 0.02.

In `raster`, `gray_b64` holds one byte per pixel, row by row: 0 is wall, 255 is empty. `origin_h1` and `origin_h2` are the scan coordinates of the first pixel.

`/extract` expects a scan in metres of one floor, with a ceiling 1.8 to 6 m above it. Requests wait until the work is done, which can take minutes for a large scan.

Errors look like `{ "error": "bad_request", "message": "..." }`:

| Status | Reason |
|---|---|
| 400 | A bad value, an unsupported format, or a URL that is not allowed or could not be downloaded |
| 401 | Missing or wrong key |
| 404 | No stored scan or file with this name |
| 413 | The scan is over 8 GB, or its map would be over 4096 pixels wide |
| 422 | The scan could not be read, or no room was found in it |
| 504 | The job took longer than `JOB_TIMEOUT_SECONDS` |

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `FILES_DIR` | `/data` in the image | Folder for uploads and results |
| `PUBLIC_FILES_BASE` | `http://localhost:8080/files` | Address of `/files` as callers see it, used in `copc_url` |
| `PUBLIC_RESULTS` | off | `1` lets anyone who has a `copc_url` read it without the key |
| `MAX_CONCURRENT` | `1` | Jobs running at once |
| `JOB_TIMEOUT_SECONDS` | `3600` | Time allowed for a download, and for each PDAL run |
| `GCS_BUCKET` | none | Store files in this Google Cloud Storage bucket instead |

For a bucket, build with `--build-arg WITH_GCS=1` and give the container Google credentials. Uploads then go through `POST /upload-session` with `filename` and `size`, which returns an `upload_url` to PUT the file to. This mode is tested against a stand-in for the bucket, not a real one.

## Keeping scans private

A scan shows the inside of someone's home or workplace.

- Uploads and results can only be read with the key. Browser viewers that cannot send a header need `PUBLIC_RESULTS=1`, which opens the results but never the uploads.
- The service speaks plain HTTP. Put it behind a proxy with HTTPS before you expose it, and use a long random `API_KEY`.
- Anyone with the key can read every scan whose address they know. Run one instance per customer if they must not share.
- With `GCS_BUCKET`, the bucket's own rules decide who can open `copc_url`. Keep the bucket private and hand out signed URLs.
- Nothing is deleted for you. Remove old folders under `pointclouds/` in the volume or bucket.

## Safety

- A scan can hide addresses for the converter to open. PDAL therefore runs without network access and without the service's settings ([no_network.py](no_network.py)), and E57 files whose XML could open other files are refused.
- `source` URLs must be public https addresses.
- A large scan needs a lot of memory. Set a limit with `docker run --memory`.

## Tests

The image build runs them. To run them again:

```bash
docker run --rm pointcloud-ingest sh -c 'python test_ingest.py && python test_structure.py && python test_api.py'
```

They need PDAL, so the image is the easiest place to run them.

## Licences

[PDAL](https://github.com/PDAL/PDAL) is BSD-3-Clause and [Open3D](https://github.com/isl-org/Open3D) is MIT. They are downloaded when you build the image. The `pdal/pdal` base image also contains LGPL and GPL libraries, which matters if you pass the built image on to others.
