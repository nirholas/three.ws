---
name: threejs-r3f-best-practices
description: Current patterns for three.js r187, React Three Fiber 9 and drei 10 (December 2026) - imports, renderer setup, color management, loading glTF with decoders, animation, resize, disposal, and R3F performance rules. Use when writing or reviewing web 3D code.
---

# three.js, React Three Fiber and drei: current patterns

Targets the versions current on npm on 2026-12-18: **three 0.187.0 (r187)**, **@react-three/fiber 9.8.x** (requires React 19), **@react-three/drei 10.7.x**, **@google/model-viewer 4.4.0**. Check `node_modules/three/package.json` before applying version-specific advice.

## Imports

- `import * as THREE from 'three'` and addons from `three/addons/...`, e.g. `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'`. The old `three/examples/jsm/...` path still works but `three/addons/` is the documented one.
- Without a bundler, use an import map that maps `three` and `three/addons/` to the same pinned version. Mixing versions breaks `instanceof` checks.

## Renderer

```js
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap: 3x DPR costs 2.25x the pixels of 2x
renderer.toneMapping = THREE.NeutralToneMapping;               // faithful colors for product shots
renderer.setAnimationLoop(render);                              // not a hand-rolled requestAnimationFrame loop
```

- `outputColorSpace` defaults to `SRGBColorSpace` (since r152). Do not set it to linear.
- `THREE.Clock` is deprecated since r183: use `THREE.Timer` (`timer.update(time); timer.getDelta()`).
- Resize from the canvas's CSS size: `renderer.setSize(w, h, false)`, then update `camera.aspect` and call `camera.updateProjectionMatrix()`.
- `WebGPURenderer` (`three/webgpu`) with TSL node materials is production-ready in recent releases and falls back to WebGL2. Prefer `WebGLRenderer` for broad compatibility unless you need compute or TSL.

## Lighting and color

- PBR materials (`MeshStandardMaterial`, `MeshPhysicalMaterial`) need light or an environment map, or they render black. Cheapest good-looking setup: `scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture`.
- Textures you load yourself: `tex.colorSpace = THREE.SRGBColorSpace` for color maps only; leave normal/roughness/metalness/AO maps at the default.

## Loading glTF

```js
const loader = new GLTFLoader()
  .setDRACOLoader(new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/libs/draco/gltf/'))
  .setMeshoptDecoder(MeshoptDecoder);            // from 'three/addons/libs/meshopt_decoder.module.js'
// KTX2: loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('.../libs/basis/').detectSupport(renderer));
const gltf = await loader.loadAsync('/models/robot.glb');
```

- Add a decoder only when the file needs it: `inspect_model` lists `KHR_draco_mesh_compression`, `EXT_meshopt_compression`, `KHR_texture_basisu`. `generate_embed` writes this code for you.
- Frame the camera from `new THREE.Box3().setFromObject(gltf.scene)`, not from guesses.
- Animation: `const mixer = new THREE.AnimationMixer(gltf.scene); mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Walk')).play();` and `mixer.update(delta)` every frame.

## Disposal

Dispose geometries, materials, textures and render targets you created when you remove them, and call `renderer.dispose()` when the view unmounts. See the `web-3d-debugging` skill for a `disposeObject` helper.

## React Three Fiber 9 and drei 10

- `<Canvas>` fills its parent: the parent needs a height.
- Load with `useGLTF(url)` inside `<Suspense>`; drei wires Draco (gstatic CDN) and meshopt by default (`useGLTF(url, draco, meshopt)`). Preload with `useGLTF.preload(url)`.
- Play clips with `useAnimations(animations, scene)`.
- Never `setState` inside `useFrame`. Mutate refs (`ref.current.rotation.y += delta`).
- Static scenes: `<Canvas frameloop="demand">` and `invalidate()` after changes.
- Reuse geometries and materials across many meshes; for hundreds of copies use `<Instances>` (drei) or `InstancedMesh`.
- `npx gltfjsx model.glb --transform` turns a GLB into a typed JSX component, already optimized.
- `<Environment preset="...">` downloads an HDR from a CDN at runtime; for offline or privacy-sensitive apps, use `<Environment files="/hdr/studio.hdr" />` or `RoomEnvironment` as in `generate_embed`.

## model-viewer 4

- One tag: `<model-viewer src="/m.glb" camera-controls ar environment-image="neutral" tone-mapping="neutral">`. It frames itself, fetches Draco and KTX2 decoders from Google's CDN, and adds AR on phones.
- It has **no meshopt decoder built in**: for meshopt-compressed files, set `self.ModelViewerElement = { meshoptDecoderLocation: 'https://cdn.jsdelivr.net/npm/meshoptimizer@1.3.0/meshopt_decoder.cjs' }` in a script before loading model-viewer, or the model never appears. `generate_embed` adds this when needed.
- Good for product pages; use three.js or R3F when you need custom scenes or interaction.

## Before you say it works

Run `screenshot_scene` with `probe: true` on the page. A clean probe and a screenshot that shows the model are the proof.
