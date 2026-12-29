# WebGPU renderer (opt-in)

three.ws ships on three r188. The classic WebGL2 renderer is still the default everywhere. WebGPU is strictly opt-in and always degrades to the same WebGL2 picture.

## Opting in

- Query string: `?renderer=webgpu` on `/restyle`, `/app` and any page that hosts `<agent-3d>`.
- Element attribute (read by `pagePreference(el)`): `<agent-3d renderer="webgpu">`. The attribute wins over the query string, so an embedder can pin `renderer="webgl"`. It is read once when the element boots: the backend is fixed for the life of the canvas.

Only the exact value `webgpu` opts in. The factory is [src/renderer-factory.js](../packages/agent-3d/src/renderer-factory.js): `createAutoRenderer(options, { prefer, fallback })` returns `{ renderer, backend, reason }` and stamps `data-renderer` on the canvas. It falls back to the guarded WebGL2 path when `navigator.gpu` is missing, `requestAdapter()` resolves null or throws, `WebGPURenderer.init()` fails, or the node renderer lands on its own GL backend. Callers branch on `backend`, never on what was requested.

## Where it is wired

### Main viewer and `<agent-3d>`

`Viewer` keeps its synchronous constructor for the default WebGL2 path. WebGPU needs an async adapter and device, so the opt-in goes through `Viewer.create(el, options)` (or `Viewer.prepareRenderer(options)` followed by the constructor, which is what `/app` does so its sync `createViewer()` stays intact). `prepareRenderer` resolves to `null`, meaning "build WebGL2", whenever WebGPU was not requested, has no adapter, its modules fail to load, or the factory fell back. `<agent-3d>` always boots through `Viewer.create` with `rendererPreference: pagePreference(this)`.

On the WebGPU backend the viewer swaps three pieces and keeps everything else (loading, animation, framing, lights, annotations, the editor) on one code path:

| Piece | WebGL2 | WebGPU |
| --- | --- | --- |
| Cinematic post chain | `CinematicPipeline`, [src/viewer/cinematic.js](../packages/agent-3d/src/viewer/cinematic.js) (postprocessing EffectComposer, N8AO) | `CinematicPipelineTSL`, [src/viewer/cinematic-tsl.js](../packages/agent-3d/src/viewer/cinematic-tsl.js) (three `RenderPipeline`, GTAO, DoF and Bloom nodes) |
| Environment prefilter, light-probe bake | `PMREMGenerator`, `WebGLCubeRenderTarget` | the `three/webgpu` twins |
| Materials the node renderer cannot draw | unchanged | [src/render/webgpu-material-compat.js](../packages/agent-3d/src/render/webgpu-material-compat.js) |

Both pipelines read the same presets ([src/viewer/cinematic-presets.js](../packages/agent-3d/src/viewer/cinematic-presets.js)) and the Cinematic FX panel drives either one. The per-pixel grade (hue and saturation, brightness and contrast, radial chromatic aberration, overlay film grain, vignette) is the exact formula of the postprocessing shaders the WebGL chain runs. Bloom, depth of field and ambient occlusion are three's own TSL nodes with the preset values mapped onto their units, so the default Studio look matches and the heavier looks match in character. Effects that own render targets are only in the node graph while the active look uses them; switching them rebuilds the graph once, and sliders only write uniforms.

Material compatibility: WebGPURenderer converts every built-in material by itself. Hand-written GLSL `ShaderMaterial`s it cannot run. The one the viewer meets is three-vrm's `MToonMaterial`; the node port that three-vrm 3.5.x ships (`@pixiv/three-vrm/nodes`) imports TSL names three r187 removed, so on WebGPU MToon surfaces become `MeshToonMaterial` with the same colour, textures, emission and alpha, and the MToon outline pass is hidden. Any other `ShaderMaterial` becomes a `MeshStandardMaterial` carrying its map and colour.

Lifecycle and the features that stay WebGL:

- Device loss: WebGPU has no context restore. A lost device swaps in a fresh canvas on WebGL2 (a canvas that ever held a WebGPU context can never get WebGL), rebuilds environments and the cinematic chain, rebinds controls, and fires `viewer-canvas-replaced` on the viewer's host element with `{ previous, canvas, backend }`. Scene Studio's transform gizmo and Magic Brush listen for it and move their pointer listeners.
- Device limits: the node renderer packs a mesh's morph targets into a texture array, one layer per target, and a WebGPU device gets only 256 layers by default. `createAutoRenderer` therefore requests the adapter's own `maxTextureArrayLayers` (usually 2048) as a required limit when it is above 256, so an avatar with more than 256 blendshapes (the parametric template's head has 306) renders instead of failing every draw.
- Realism stack: the viewer's realism features ([docs/realism](realism/README.md): skin detail, skin subsurface scattering, eye shading) run on both backends. On WebGPU some swap a slot for a node material. When a lost device moves a loaded avatar onto WebGL2, the registry puts every swapped slot back and re-applies the features the WebGL way, taking hair coverage from the new pipeline's MSAA sample count.
- AR: WebXR needs a WebGL XR binding, so on WebGPU the viewer offers only the platform viewers (Scene Viewer, Quick Look). Pin `renderer="webgl"` on pages that need in-page WebXR.
- Photoreal stills (`renderPhotoreal`): three-gpu-pathtracer is WebGL2-only, so on WebGPU the path tracer runs on its own offscreen WebGL2 renderer sized to the canvas and is disposed when the still is done.

### Restyle Studio

[Restyle Studio](restyle.md) (`/restyle`) uses the factory. Its two view-only effects, the Fresnel rim light and the hidden-line wireframe, work on both backends:

- WebGL2: one `onBeforeCompile` GLSL patch on the glTF PBR materials. The rim adds to `totalEmissiveRadiance`; hidden-line passes the bind-pose world position and normal from the vertex shader and mixes its lines into `gl_FragColor` after dithering, so its colors are sRGB.
- WebGPU: `MeshStandard/PhysicalNodeMaterial` with a TSL `emissiveNode` for the rim and an `outputNode` for hidden-line (`three/tsl`), built from `positionGeometry` and `normalGeometry` so the lines match the WebGL path. The node path works in linear and the renderer's output transform converts it.

Node materials are not glTF-exportable, so on WebGPU every export goes through `withClassicMaterials`, which swaps the original classic materials back (carrying live edits) for the duration of the export. The exported GLB is identical on both paths and never contains either effect.

A renderer badge in the Restyle toolbar shows the backend in use. The Rim and Hidden-line sliders and their colors are in the Fine-tune card.

## Not ported, and why

- `three/examples` `GaussianSplat` is WebGPU-only. The viewer splat stage keeps Spark, which also runs on WebGL2 and so serves both backends from one code path.
- `three-mesh-bvh/webgpu` (pinned 0.9.17) accelerates GPU-side (compute) queries. The viewer's picking is CPU raycasting, which `three-mesh-bvh`'s CPU build already accelerates on both backends, so it does not apply.
- Path-traced photoreal stills stay on WebGL2 (see above) until three-gpu-pathtracer has a WebGPU backend.

## Measuring

Every case below loads the page three ways (default, `?renderer=webgpu`, `?renderer=webgpu` with `navigator.gpu` removed) and records the backend, console errors, render time per frame, and the pixel difference and silhouette overlap against the default. Parity and timing use an offscreen render target with readback because headless software WebGPU cannot present to a canvas.

### Main viewer and `<agent-3d>`

Each case freezes clips to the rest pose, then measures scene pass ms/frame, full cinematic frame ms/frame (EffectComposer on WebGL2, TSL RenderPipeline on WebGPU), and pixel parity against the default. The last case puts `?renderer=webgpu` on the page to show that the `renderer="webgl"` attribute wins.

### Results (NVIDIA L4)

One NVIDIA L4, headless Chromium 156 through Vulkan, 384x512 target, 200 frames, 2 runs per case. Chromium reported the NVIDIA adapter on both WebGPU and WebGL2 (ANGLE Vulkan) for every case.

Main viewer and `<agent-3d>`:

| Case | Backend | Scene ms/frame | Cinematic ms/frame | Mean diff vs default | Silhouette overlap | Console errors |
| --- | --- | --- | --- | --- | --- | --- |
| `/app` default | WebGL2 | 0.44, 0.50 | 0.89, 1.11 | n/a | n/a | 0 |
| `/app?renderer=webgpu` | WebGPU | 0.44, 0.45 | 0.54, 0.55 | 0.01 / 255 | 1.0 | 0 |
| `/app?renderer=webgpu`, GPU denied | WebGL2 (fallback) | 0.44, 0.51 | 0.61, 1.08 | 0 / 255 | 1.0 | 0 |
| `<agent-3d renderer="webgpu">` | WebGPU | 0.25, 0.31 | 0.50, 0.52 | n/a | n/a | 0 |
| `<agent-3d renderer="webgl">` + `?renderer=webgpu` | WebGL2 | 0.36, 0.36 | 0.98, 1.13 | n/a | n/a | 0 |

Restyle (`/restyle`):

| Case | Backend | Render ms/frame | Mean diff vs default | Silhouette overlap | Console errors |
| --- | --- | --- | --- | --- | --- |
| default | WebGL2 | 0.58, 0.59 | n/a | n/a | 0 |
| `?renderer=webgpu` | WebGPU | 0.39, 0.40 | 0 / 255 | 1.0 | 0 |
| `?renderer=webgpu`, GPU denied | WebGL2 (fallback) | 0.56, 0.61 | 0 / 255 | 1.0 | 0 |

The rim effect shifts the frame by 1.18 / 255 on both paths and the paths agree on it to 0.01 / 255. On real hardware the scene pass is equal or faster on WebGPU and the cinematic post chain runs about twice as fast as the WebGL2 EffectComposer chain, with pixel parity held.
