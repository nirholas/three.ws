# pointcloud-ingest

CPU Cloud Run worker for the [Reality Capture](https://three.ws/reality-capture) page. It turns scanner point clouds into a streamable COPC file and extracts a room's structure for the floor plan vectorizer.

- `POST /upload-session` `{ filename, size, origin? }` returns a GCS resumable upload session the browser PUTs to in chunks.
- `POST /ingest` `{ source, in_srs?, out_srs?, denoise?, voxel? }` reads LAS, LAZ, E57 or PLY with PDAL, reprojects, removes noise and writes COPC to GCS.
- `POST /extract` `{ source, up?, pixel_m? }` fits floor, ceiling and wall planes with Open3D RANSAC and returns a wall-occupancy raster (see `structure.py`).
- `GET /health`.

Every POST needs `Authorization: Bearer $API_KEY`. `source` is an https URL (SSRF-checked by the vendored `worker_security.py`, checked by `npm run check:vendored`) or a `gs://` URI inside `pointclouds/` of the worker's bucket.

Env: `API_KEY` (secret `avatar-reconstruction-key`), `GCS_BUCKET` (`three-ws-pointclouds`, public read, CORS for Range, 14 day lifecycle), `MAX_CONCURRENT` (1).

The API reaches it through `GCP_POINTCLOUD_INGEST_URL` and `GCP_RECONSTRUCTION_KEY` (see `api/reality-capture.js`).

Tests: `docker build` runs `test_ingest.py` and `test_structure.py` as a gate. Locally: `docker build -t pc-ingest workers/pointcloud-ingest`.

Deploy: `gcloud builds submit --config workers/pointcloud-ingest/cloudbuild.yaml --substitutions=SHORT_SHA=$(git rev-parse --short HEAD) <context>` where the context holds `workers/pointcloud-ingest`. Scales to zero.

Full documentation: [docs/reality-capture-twin.md](../../docs/reality-capture-twin.md).
