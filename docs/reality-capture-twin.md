# Reality capture to twin: stream a lidar scan, extract the plan, export IFC

**Page:** [/reality-capture](https://three.ws/reality-capture) · **API:** `POST /api/reality-capture` · **Code:** `src/pointcloud/` (COPC streaming), `src/reality/` (scan to plan, IFC), `src/reality-capture.js` (page), `workers/pointcloud-ingest/` (PDAL and Open3D worker)

Open a point cloud of any size in the browser, measure it, cut it with a section box, then turn a scanned room into a floor plan with walls and export GLB, OpenUSD or IFC.

## Using it

1. Pick a sample, paste a COPC or PLY URL, or drop a file. COPC and PLY open directly in the browser. LAS, LAZ and E57 are uploaded in resumable chunks and converted to COPC by the worker (needs a free account).
2. Display: colour, intensity, classification or height colouring, point size, point budget, eye-dome lighting.
3. Section box: six sliders cut the cloud to a box. Measure: click points, each click adds a segment with its length.
4. **Extract floor plan** fits the floor, ceiling and walls. The walls are traced by the same vectorizer as [Floor Plan to 3D](floor-plan-to-3d.md), with the scale taken from the scan, so the plan is in metres. Rooms and areas are listed and the walls are drawn on the scan (Z-up scans).
5. **IFC alongside the scan**: open an IFC (loaded with web-ifc), align it to the scan, set its opacity, and save it back. **Download IFC** writes the extracted walls as IfcWall and the rooms as IfcSpace in survey coordinates.
6. Export: GLB (walls, floors and optionally the scan as a decimated reference layer), IFC, or OpenUSD through the existing usd-export worker.

**Benchmark** orbits the cloud for 8 seconds and reports frames per second on your device.

## How it works

- **Streaming.** COPC stores an octree where each node holds the extra points for its cell. `copc-lod.js` picks nodes best-first by projected point spacing under a point budget, a Web Worker (`copc-worker.js`) range-reads and decodes nodes with laz-perf, and an LRU cache bounds memory. Only the header and the nodes the view needs are fetched.
- **Structure extraction** (`structure.py`). The cloud is voxel-thinned, Open3D RANSAC finds the floor and ceiling, and a wall raster marks cells that have points in at least 25 percent of the 10 cm slices between floor+0.25 m and ceiling-0.25 m and reach both the lower and upper 30 percent of that band. The raster is dilated to a 12 cm drawn thickness. A scan sees only the inner wall face, so traced walls sit on the face.
- **IFC writer** (`ifc-writer.js`) emits IFC4 text with project, site, building, storey, IfcWall (extruded rectangle on the centreline) and IfcSpace. Output is validated with IfcOpenShell in `tests/reality-capture.test.js` (skipped when ifcopenshell is not installed; `python3 scripts/reality-validate-ifc.py file.ifc` prints a JSON summary).
- SpatialLM and other gated learned structure models are deliberately not used.

## Accuracy against a reference

Data: the HoloLens 2 apartment scans of the Scan-to-BIM dataset, [Zenodo 10.5281/zenodo.24345251](https://doi.org/10.5281/zenodo.24345251), licence CC BY 4.0, CINTECX, University of Vigo. The reference is the IfcSpace extents of the dataset's own manually modelled IFC. Our number is the distance between the outermost long traced walls on each axis (`faceSpans`).

- bathRoom2: x 1.487 vs 1.50 m (1.3 cm), y 2.739 vs 2.75 m (1.1 cm)
- corridor: x 1.214 vs 1.24 m (2.6 cm), y 9.591 vs 9.55 m (4.1 cm)
- bedRoom2: x 3.540 vs 3.54 m (0.04 cm). The second axis is not scored because the scan never captured that wall.

These are pinned by tests (`tests/reality-capture.test.js`, tolerance 5 cm) on the worker's real output, committed under `tests/fixtures/reality/`.

## Datasets and licences

- Streaming demo: SoFi Stadium aerial lidar, 364,384,576 points, 2.03 GB COPC at `https://s3.amazonaws.com/hobu-lidar/sofi.copc.laz`. Courtesy of the US Army Corps of Engineers RSGIS and NCALM via copc.io; no licence text is published with the file, so it is streamed from its host and never copied or redistributed by us.
- Autzen Stadium classified COPC (10 million points), same host, from the PDAL project samples.
- Room samples: three HoloLens 2 rooms (CC BY 4.0, attribution above) shipped under `public/reality-samples/`.

## Performance

The viewer bounds frame cost with a point budget (1 to 10 million). The `Benchmark` button and `node scripts/reality-capture-browser-check.mjs` measure frames per second. The check on the development server ran on a software renderer (SwiftShader, no GPU), where 364 million points streamed and opened correctly but frame rate is not representative. Measure on a real GPU with the Benchmark button; the target is 30 fps at 2.5 million points on a mid-range laptop.

## Licences of what we use

web-ifc (MPL-2.0) is used unmodified, as an npm dependency. `copc` and laz-perf are MIT/Apache. PDAL (BSD) and Open3D (MIT) run only in the worker.

## Running the worker

See [workers/pointcloud-ingest/README.md](../workers/pointcloud-ingest/README.md). The API needs `GCP_POINTCLOUD_INGEST_URL` and `GCP_RECONSTRUCTION_KEY`; without them `/api/reality-capture` answers 503 and the page keeps the viewer, samples, COPC and PLY working.

## Live worker run (2026-12-02)

The deployed `pointcloud-ingest` service ingested the Autzen classified COPC (10,438,887 points, public domain-style open data from the same host as the SoFi file) in 164 s and wrote a 90.4 MB COPC to the bucket. The output answers anonymous ranged reads with CORS `*`, so the browser viewer streams it directly.
