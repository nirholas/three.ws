# Forge on your own computer

Photo to a textured GLB, built on the visitor's graphics card. Page: `/forge-local`. No server, no account, nothing uploaded. User guide, limits and measurements: [docs/forge-local.md](../../docs/forge-local.md).

| File | Role |
|---|---|
| `core.js` | Pure math, no DOM: framing the cutout the way TripoSR expects, triplane lookup, coarse-to-fine marching cubes, removal of loose pieces, normals, the model's colours, GLB writing. |
| `texture.js` | Pure math, no DOM: flattens the mesh into charts, colours them from the model, then lays the photo's own pixels over the side it shows. |
| `quality.js` | The Low, Medium and High levels, and which of them a device can hold. |
| `model.js` | The weights: one pinned revision, checked by SHA-256, downloaded in 32 MB parts kept in the Cache API so a dropped download continues. |
| `worker.js` | Web Worker: loads `onnxruntime-web` on WebGPU and runs the build, reporting real stages (`download`, `start`, `shape`, `surface`, `paint`). Sessions stay loaded for the next photo, and the last photo's shape is kept for another quality level. |
| `client.js` | Which devices can run it (`supportProblem`), and one build at a time (`buildOnDevice`). Stopping ends the worker. |
| `copy.js` | Every sentence the page can show for a device, an error or a progress step. |
| `page.js`, `page.css` | The page ([pages/forge-local.html](../../pages/forge-local.html)). |

Forge offers the same generator as its **This browser** engine: [`../forge-browser-engine.js`](../forge-browser-engine.js) wraps `client.js` and `model.js`, so both pages share one download.

The object is cut out first by the shared photo check in [`../forge-photo-prep/`](../forge-photo-prep/README.md).

Tests: `npx vitest run tests/forge-local.test.js`

## Photo texture

TripoSR predicts colour on a 64 pixel grid, so a finer mesh alone does not look sharper. It draws the subject about 20% smaller than the photo but in the same pose, so `matchPhoto()` fits one size and position until the two outlines overlap, and `paintTexture()` projects the photo from there. Where the surface turns away, is hidden, or sits on the photo's outline, the model's colours show instead. Below an overlap of `MIN_MATCH` the photo is not used at all. Measured with the real weights on two bench photos from `docs/forge-photo-prep/bench`: overlap 0.94 (sneaker, 0.64 before fitting) and 0.97 (mug).

## Model

TripoSR by Tripo AI and Stability AI (MIT), 8-bit ONNX export [`cgb/triposr-onnx-webgpu`](https://huggingface.co/cgb/triposr-onnx-webgpu) (MIT). 484,845,236 bytes, fetched by the visitor's browser from our own storage (`/cdn/forge-local/triposr/<revision>/`, a byte-for-byte copy), with Hugging Face as the backup for any part ours cannot serve. Our CDN ignores range requests, so the large file is stored there as one object per 32 MB part, named `<file>.<start>-<end>` (end exclusive). `SOURCES` in `model.js` holds the order. For a new revision, store its files the same way under the new revision name first.
