# @three-ws/mesh-refine

Cleans, smooths, simplifies and subdivides three.js meshes, and changes the materials of a GLB file (chrome, glass, clay and more) without touching its geometry.

It runs in the browser and in Node, with no account and no service.

## Install

The package is not on npm yet. Pack it from a checkout and install the file in your project:

```bash
cd packages/mesh-refine
npm pack
cd /path/to/your-project
npm install /path/to/packages/mesh-refine/three-ws-mesh-refine-0.1.0.tgz three
```

`three` is a peer dependency (0.186 or later).

## Example

Save as `example.mjs` and run `node example.mjs`:

```js
import { SphereGeometry } from 'three';
import { geometryStats, refineGeometry, specForPreset } from '@three-ws/mesh-refine';

const sphere = new SphereGeometry(1, 64, 32);
console.log(geometryStats(sphere));

const lighter = await refineGeometry(sphere, specForPreset('gameready', 30)); // keep about 30%
console.log(geometryStats(lighter));
```

It prints the counts before and after:

```
{ vertices: 2145, triangles: 3968 }
{ vertices: 730, triangles: 1189 }
```

### A GLB in the browser

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { refineScene, specForPreset } from '@three-ws/mesh-refine';

const { scene, animations } = await new GLTFLoader().loadAsync('model.glb');
const { before, after } = await refineScene(scene, specForPreset('smooth'));
console.log(before.triangles, after.triangles);

const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations });
```

Compressed models need a decoder first: see `setDRACOLoader` and `setMeshoptDecoder` of `GLTFLoader`. Skinning, morph targets and vertex colors are carried through every pass.

### New materials for a GLB file

This part works on the bytes of the file and does not need three.js in your code.

```js
import { readFile, writeFile } from 'node:fs/promises';
import { restyleGlb } from '@three-ws/mesh-refine/restyle';

const { buffer } = restyleGlb(await readFile('model.glb'), 'chrome');
await writeFile('model-chrome.glb', new Uint8Array(buffer));
```

## Presets

`specForPreset(key, sliderValue?)` returns the spec to run, or `null` for an unknown key.

| Key | What it does | Slider |
|---|---|---|
| `clean` | Welds duplicate vertices and makes the shading smooth | none |
| `smooth` | Also relaxes surface noise | Smoothing passes, 1 to 8 |
| `gameready` | Welds, then reduces the triangle count | Percent to keep, 10 to 90 |
| `hero` | Welds, subdivides, then relaxes | Subdivision passes, 1 to 3 |

`REFINE_PRESETS` has the same presets with names, descriptions and slider ranges, for building a menu. Import it from `@three-ws/mesh-refine/presets` to leave three.js out of that page.

## Refine API

| Function | Result |
|---|---|
| `refineScene(root, spec)` | Refines every mesh under `root` and swaps in the results. Resolves to `{ before, after }`, each `{ vertices, triangles }`. If one mesh fails, the scene stays as it was. Wait for one call before you start the next: a mesh whose geometry was replaced in the meantime keeps the new one |
| `refineGeometry(geometry, spec)` | Resolves to a refined copy of one geometry |
| `weldGeometry(geometry, tolerance?, { keepNormals }?)` | Joins duplicate vertices |
| `laplacianSmooth(geometry, { iterations, lambda, tolerance })` | Relaxes the surface |
| `subdivideGeometry(geometry, { iterations, maxTriangles, tolerance })` | Splits each triangle into four, once per pass |
| `decimateGeometry(geometry, { keep, tolerance })` | Resolves to a geometry with fewer triangles |
| `recomputeSmoothNormals(geometry, tolerance?)` | Replaces the normals, in place |
| `geometryStats(geometry)`, `sceneStats(root)` | `{ vertices, triangles }` |

Except for `recomputeSmoothNormals`, the geometry functions do not change their input. They return the same object when there is nothing to do. `tolerance` is the `weldTolerance` described below.

A spec has these fields. The passes run in this order:

| Field | Default | Meaning |
|---|---|---|
| `weld` | `true` | Join duplicate vertices |
| `weldTolerance` | 0.0001 | Largest distance at which vertices count as one, in every pass. For models smaller than one unit the default shrinks with the model. 0 means the default; for a nearly exact match pass a very small number |
| `decimate` | off | Fraction to keep, 0.05 to 0.95 |
| `subdivide` | off | Passes, 1 to 3. Each gives four times the triangles |
| `maxTriangles` | 2,000,000 | A subdivision pass that would exceed it is not run. `refineScene` counts all geometries together, each shared one once, and gives all of them the same number of passes |
| `smooth` | off | Smoothing passes, at most 100 |
| `lambda` | 0.5 | Strength of a smoothing pass, 0 to 1 |
| `normals` | `true` | Make the normals smooth. With `false`, welding and decimation keep the existing normals; subdividing and smoothing always make new ones |

## Restyle API

`restyleGlb(glb, look)` takes an `ArrayBuffer` or `Uint8Array` and returns `{ buffer, materialsEdited, materialsCreated }`. The binary chunk of the file is copied unchanged. It throws on a damaged file, on a file with two JSON chunks and on an unknown look.

| Group | Looks | Effect |
|---|---|---|
| Finish | `glossy`, `satin`, `matte`, `lacquer`, `metallic-paint`, `velvet` | Keeps the colors, changes the shine |
| Material | `clay`, `ceramic`, `chrome`, `gold`, `copper`, `brushed-steel`, `glass`, `neon`, `holographic` | Replaces the base color |

`BROWSER_LOOKS` lists them with labels. For your own look, pass parameters with three.js names and sRGB hex colors:

```js
restyleGlb(glb, { params: { color: '#8a5a34', metalness: 0, roughness: 0.72 } });
```

Add `keepPaint: true` to keep the model's own colors. The presets of [`@three-ws/viewer-presets`](https://www.npmjs.com/package/@three-ws/viewer-presets) can be used as `params`. `envMapIntensity`, `opacity`, `transparent` and `specularColor` are ignored. Numbers glTF does not allow are left out, such as an `ior` of 0.5, or limited to the nearest allowed value, such as a `metalness` of 2.

`applyLookToJson(json, look)` does the same for glTF JSON you have already parsed, and `readGlb` and `writeGlb` take a GLB apart and put it back together. `lookById`, `surfaceFromParams`, `srgbHexToLinear`, `srgbToLinear`, `LOOK_GROUPS` and `LAYER_EXTENSIONS` are the parts it is made of.

## Limits

- Smooth shading also rounds the look of edges that should be hard, such as those of a box. Use `normals: false` for hard-surface models.
- Smoothing shrinks closed shapes a little: a sphere of 320 triangles loses 6.5% of its radius in 3 passes and 16.5% in 8. Finer meshes lose less.
- Geometry with several material groups is welded, smoothed and shaded, but not decimated or subdivided. Several three.js primitives, such as `BoxGeometry`, have such groups. Models loaded with `GLTFLoader` do not.
- Morph targets are carried over, but are expected to be relative, as in glTF.
- The work runs on the calling thread. In Node, as a rough guide, a mesh of 499,000 triangles took 2 to 6 seconds with `clean`, `smooth` and `gameready`, and 10 to 23 with `hero`, which turns it into 2 million. Use a worker for large models.
- For models you do not trust, check `sceneStats` first and run in a worker that you stop after a time limit. The size alone is not enough: vertices can be chosen so that welding even a small file takes very long.
- Welding uses a grid, so two vertices closer than the tolerance can still end up on different sides of a grid line and stay separate.
- A Material look leaves vertex colors in place, and the texture on materials with `MASK` or `BLEND` transparency, because their alpha may be needed. Both still tint the result.
- Animations are not changed. If one animates a surface layer that the look removes, such as clearcoat through `KHR_animation_pointer`, it points at nothing afterwards.

## Tests

```bash
npm install
npm test
```

The restyle tests check every look with the Khronos glTF validator.

## Licences

Apache-2.0, see [LICENSE](./LICENSE). It installs `@three-ws/viewer-presets` (Apache-2.0), whose own NOTICE credits Ready Player Me's visage (MIT). `three` is MIT and contains the meshoptimizer simplifier (MIT) used for decimation. The tests use the Khronos glTF Validator (Apache-2.0).
