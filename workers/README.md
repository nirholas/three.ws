# Workers

Small services for 3D files and documents. Each folder stands alone: build it with Docker and call it over HTTP.

| Worker | What it does | Needs a GPU |
|---|---|---|
| [markitdown](markitdown) | Office files, PDFs and Outlook messages to Markdown | No |
| [model-a2f](model-a2f) | Speech to face animation (52 ARKit shapes) | Yes |
| [model-anigen](model-anigen) | One picture to a rigged 3D model | Yes |
| [model-panodepth](model-panodepth) | One 360° photo to a depth map and a 3D shell. **Model weights are non-commercial only.** | Yes |
| [model-pano2splat](model-pano2splat) | A 360° video or photos to a 3D Gaussian splat scene. **Read its licences before commercial use.** | Yes |
| [model-trellis2](model-trellis2) | One picture to a textured 3D model, with TRELLIS.2 | Yes |
| [model-triposg](model-triposg) | A picture or a sketch to a 3D shape, with TripoSG | Yes |
| [pointcloud-ingest](pointcloud-ingest) | LiDAR and other scans to web-ready files and floor plans | No |
| [rembg](rembg) | Removes the background from a picture | No |
| [rig](rig) | Adds a skeleton, skin and face shapes to a human character. **Model trained on Mixamo files: read its licences.** | Yes |
| [rig-nonhuman](rig-nonhuman) | Adds a skeleton to a model of an animal, creature or object | Yes |
| [sim-validate](sim-validate) | Drops a USD model in a physics engine and reports what happens | No |
| [slicer](slicer) | An STL to checked G-code for 25 printers | No |
| [texture](texture) | Paints a 3D model from a text prompt, repaints one part of it, or makes a seamless tile | Yes |
| [usd-check](usd-check) | Validates and describes USD and USDZ files | No |
| [usd-export](usd-export) | GLB to OpenUSD with physics | No |

Every worker reads its access key from `API_KEY`, and callers send it as `Authorization: Bearer <key>`. `GET /health` needs no key.

These services open files from other people. Run them without access to your internal network.

`worker_security.py` is the same file in every folder. If you change one copy, change them all. Its tests are in [rembg/test_worker_security.py](rembg/test_worker_security.py).
