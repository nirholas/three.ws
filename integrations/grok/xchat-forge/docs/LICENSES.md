# License audit

Checked 2026-12-18. Every runtime dependency, model and vendored file, with its license and why
it is fine for a public, hosted, possibly commercial bot.

## This repository

Apache-2.0 (`LICENSE`). Portions of `forge_bot/xchat/` derive from `xdevplatform/xchat-agent-skeleton`
and follow `xdevplatform/xchat-grokbot-helper`, both MIT, Copyright (c) 2026 X Corp.; their
MIT notice is kept in `NOTICE`.

## Python dependencies of the bot (`pyproject.toml`)

| Package | License | Notes |
|---|---|---|
| chatxdk 0.8.4 | MIT (xdevplatform/chat-xdk) | pinned; native wheel |
| pillow | MIT-CMU (HPND) | |
| numpy | BSD-3-Clause | |
| scipy | BSD-3-Clause | |
| scikit-image | BSD-3-Clause | marching cubes for STL repair |
| trimesh | MIT | |
| manifold3d | Apache-2.0 | boolean union for the STL base |
| fast-simplification | MIT | mesh decimation |
| pyrender 0.1.45 | MIT | offscreen rendering |
| PyOpenGL 3.1.9 | BSD-style (PyOpenGL license) | |

System packages in the image: Mesa OSMesa/llvmpipe (MIT), FFmpeg from Debian (LGPL/GPL build;
used as a separate executable, not linked), libx264 (GPL, inside the ffmpeg binary, invoked as a
subprocess). No FFmpeg code is distributed from this repository.

## Vendored files

| File | License |
|---|---|
| `forge_bot/web/model-viewer.min.js` (@google/model-viewer 4.4.0) | Apache-2.0 (`forge_bot/web/LICENSE.model-viewer`); the bundle includes three.js (MIT) and Lit (BSD-3-Clause). SHA-256 `18b2e711035aa4705ee281530a55dc2338ff05eed3d70ae16d54105282a75ed5`, checked in the Docker build. |
| `forge_bot/assets/blocklist.json` | our own (SHA-256 digests) |

## Image-to-3D backends (`forge_bot/three_d/`)

| Backend | Model | Code | Weights | Commercial hosted use | Verdict |
|---|---|---|---|---|---|
| `local` | TripoSR (stabilityai/TripoSR) | MIT | MIT | yes | **reference backend**, runs on CPU in `workers/triposr` |
| `fal` | TRELLIS via fal.ai (`fal-ai/trellis`) | MIT | MIT | fal lists it as commercial; fal runs it, so nvdiffrast's non-commercial license binds fal's deployment, not ours | **recommended for production** (GPU speed, $0.02) |
| `meshy` | Meshy "latest" | proprietary API | n/a | paid plans: outputs "Private & Customer owned" | optional |

Worker dependencies (`docker/Dockerfile.triposr`): torch CPU (BSD-3-Clause), transformers
(Apache-2.0), omegaconf (BSD-3), einops (MIT), huggingface-hub (Apache-2.0), rembg (MIT) with the
u2net model (Apache-2.0, from the U-2-Net project), onnxruntime (MIT). TripoSR also uses
`facebook/dino-vitb16` weights through its config (Apache-2.0). `torchmcubes` is **not** used:
`workers/triposr/shim/torchmcubes.py` reimplements its one function on scikit-image.

### Rejected

| Model | Why |
|---|---|
| Self-hosted TRELLIS / TRELLIS.2 | needs `nvdiffrast` (NVIDIA 1-Way Commercial license: non-commercial only); TRELLIS.2's default pipeline also pulls `briaai/RMBG-2.0` (CC BY-NC 4.0) and gated DINOv3; both need 16-24 GB GPUs |
| Hunyuan3D 2.x | license "does not apply in the European Union, United Kingdom and South Korea", including outputs; a global bot can't honor that |
| SF3D / SPAR3D | allowed under $1M revenue with registration (Stability Community License). Viable later; TripoSR was chosen as reference because MIT needs no registration |
| "Dust" (comfyui-dust) | CC BY-NC 4.0 |

## Eval subjects

14 photos and drawings from Wikimedia Commons, each CC0 or public domain, re-verified through the
Commons API at download (`eval/fetch_subjects.py`, `eval/subjects/MANIFEST.json`). No photos of
real people; people are only tested with synthetic solid-color stand-ins.

## Audit commands

```
pip-audit -r <(pip freeze)          # CI runs pip-audit --skip-editable on pushes to main and on pull requests
```
