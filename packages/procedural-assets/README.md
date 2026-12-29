# @three-ws/procedural-assets

Seeded trees, plants, rocks, buildings, terrain and tileable textures for
[three.js](https://threejs.org), made by code from parameters: no model or image
files. The same parameters and seed give the same geometry.

- 61 plants and rocks and 8 buildings to start from, each with a list of the
  parameters you can change and their limits
- two levels of detail, and billboards ("impostors") for far away
- painting thousands of instances onto a terrain, with culling
- wind, snow and leaves that let light through, on standard three.js materials
- export to GLB, USDZ, OBJ and STL

## Install

It is not on npm yet. Pack it from a checkout of this repository, then install
the file in your own project next to three.js 0.170 or newer:

```bash
npm pack /path/to/three.ws/packages/procedural-assets
npm install ./three-ws-procedural-assets-0.1.0.tgz three
```

## Example

A small wood on a hill, moving in the wind. Save this as `index.html` in that
project, start any static file server there (`python3 -m http.server`) and open
the address it prints.

```html
<!doctype html>
<style>body { margin: 0 }</style>
<script type="importmap">
{
  "imports": {
    "three": "./node_modules/three/build/three.module.js",
    "three/addons/": "./node_modules/three/examples/jsm/",
    "meshoptimizer": "./node_modules/meshoptimizer/index.js",
    "@three-ws/procedural-assets": "./node_modules/@three-ws/procedural-assets/src/index.js"
  }
}
</script>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ENV, Heightfield, Scatter, TerrainMesh, speciesById, updateSunView } from '@three-ws/procedural-assets';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#bcd4e6');
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 1000);
camera.position.set(0, 14, 45);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 5, 0);

const sun = new THREE.DirectionalLight('#fff2e0', 3);
sun.position.set(30, 50, 20);
scene.add(sun, new THREE.HemisphereLight('#dfeaff', '#4a4a3a', 1.5));

const field = new Heightfield(160, 128); // metres, cells per side
field.generate({ seed: 'hills', amplitude: 6 });
scene.add(new TerrainMesh(field).mesh);

const scatter = new Scatter({ renderer, field, seed: 'wood' });
scene.add(scatter.group);
for (const id of ['birch', 'oak', 'boulder', 'meadow-grass']) {
  const { name, params } = speciesById(id);
  scatter.ensurePlant({ id, name, params, seed: 1 });
}
scatter.paint(0, -20, { plantIds: ['birch', 'oak'], radius: 45, density: 0.6 });
scatter.paint(0, 10, { plantIds: ['boulder'], radius: 25, density: 0.02 });
for (let i = 0; i < 10; i++) scatter.paint(0, 15, { plantIds: ['meadow-grass'], radius: 25 });

const sunDirection = sun.position.clone().normalize();
renderer.setAnimationLoop((ms) => {
  ENV.uTime.value = ms / 1000; // wind
  controls.update();
  scatter.update(camera);
  updateSunView(camera, sunDirection);
  renderer.render(scene, camera);
});
</script>
```

## One asset

```js
import { buildParts, cloneParams, disposeParts, partsToGroup, speciesById } from '@three-ws/procedural-assets';

const params = cloneParams(speciesById('oak').params); // the presets are shared: copy before changing
params.height = 9;
const parts = buildParts({ params, seed: 'my oak' }, { detail: 1, season: 'autumn' });
scene.add(partsToGroup(parts));
// later: disposeParts(parts);
```

`buildParts(entry, { detail, season, image })` returns `[{ name, geometry, material }]`.

| Option | Values |
| --- | --- |
| `detail` | `1` (default), or lower for the simpler level; `Scatter` uses `0.5` |
| `season` | `'spring'`, `'summer'` (default), `'autumn'`, `'winter'`; evergreens and palms stay green in autumn |
| `image` | a canvas, image or `ImageBitmap` with a transparent background, stem end down, that replaces the painted leaves of a tree or bush or the petals of a flower |

Related: `partsToGroup`, `measureParts` (height and reach), `countTriangles`,
`buildTransientParts` with `disposeTransient` (nothing cached, for one-off
renders).

Materials and textures are cached and shared between builds. `disposeParts`
frees geometry only. Every new seed or colour adds to the cache, so if you change
parameters often, call `trimCache(inUse, max = 40)`, where `inUse` is a `Set` of
the materials still in your scene.

## Parameters

| Export | What it is |
| --- | --- |
| `SPECIES`, `speciesById(id)` | the plants and rocks: `{ id, name, category, params }` |
| `SCHEMAS[kind]` | the controls of a kind: `{ key, label, type, min, max, step, options }` |
| `BUILDING_PRESETS`, `BUILDING_SCHEMA` | the same for buildings |
| `MATERIAL_FAMILIES` | tileable materials with their `schema` and `defaults` |
| `getParam`, `setParam`, `cloneParams` | read, write and copy; a key such as `branches.0` reaches into a list |
| `applySchema(base, incoming, schema)` | `base` plus the values in `incoming` that the schema allows |
| `variationsOf(entry, schema, { count, strength, round })` | siblings of a design; `strength` is `'subtle'`, `'balanced'` or `'wild'` |

```js
import { SCHEMAS, buildParts, speciesById, variationsOf } from '@three-ws/procedural-assets';

const oak = { params: speciesById('oak').params, seed: 1 };
const siblings = variationsOf(oak, SCHEMAS.tree, { count: 4, strength: 'subtle' });
const plants = siblings.map(({ entry }) => buildParts(entry));
```

**Parameters from a file, a link or a user:** pass them through `applySchema`
first. It ignores unknown keys and wrong types and keeps numbers within their
limits. The generators themselves trust what they get. They throw a `RangeError`
at 50,000 branches per tree or 2,000,000 vertices per part. A tree with all its
branch counts near their limits gets there too, so catch the error. Even within
the limits a tree can take seconds and hundreds of megabytes: build parameters
you do not trust in a worker, or on a server with a time limit. The seed is
hashed again for every branch, so accept only a number or a short text.

`@three-ws/procedural-assets/species` gives the plant catalog, the schemas and
`applySchema` without loading three.js, for example for a server or a form.

## Wind, snow and light

`ENV` holds the uniforms all materials here share: `uTime` (seconds),
`uWindStrength`, `uWindDir`, `uGust`, `uSnow` (0 to 1), `uSunColor` and
`uTranslucency`. There is one set per page. Call
`updateSunView(camera, directionToSun)` each frame for light through leaves.

Geometry carries a vec4 attribute `aWind`: trunk sway and branch sway in metres,
phase, and leaf flutter.

## Terrain

`new Heightfield(size, resolution, heights?)` is a square of `size` metres
around the origin with `resolution` cells per side (at most 4096). Time and memory
grow with its square: 1024 already takes seconds, 4096 over a minute and
about 4 GB.

| Method | What it does |
| --- | --- |
| `generate({ seed, amplitude, scale, ridges, flatCenter })` | hills |
| `sculpt(mode, x, z, radius, strength, { target, noise })` | a brush: `'raise'`, `'lower'`, `'smooth'`, `'flatten'` or `'noise'` |
| `heightAt(x, z)`, `normalAt(x, z)`, `slopeAt(x, z)`, `contains(x, z)` | queries; slope in degrees |
| `raycast(ray, maxDistance)` | first hit from above, or `null` |
| `toRaw16()` | a 16-bit little-endian heightmap with its range |

`TerrainMesh` draws it; call its `update()` after changing heights.
`TERRAIN_COLORS` holds the colours and the spacing of the optional grid.

## Scattering

`new Scatter({ renderer, field, seed })`. Add `scatter.group` to the scene at the
origin and call `scatter.update(camera)` before each render.

| Method | What it does |
| --- | --- |
| `ensurePlant({ id, name, params, seed }, { image })` | adds an asset; `rebuildPlant` and `removePlant` change or remove it |
| `paint(x, z, brush)` | one dab, at most 400 instances; `brush` is `plantIds` and any of `DEFAULT_BRUSH` |
| `place(x, z, id)`, `erase(x, z, radius, options)` | one instance; remove some |
| `snapToTerrain()`, `setSeason(season)` | after sculpting; regrow everything |
| `snapshot()`, `restore(snapshot)` | for undo |
| `ranges` | distances where the detail changes, see `DEFAULT_RANGES` |
| `dispose()` | frees geometry and billboards |

`rebuildPlant(entry, assets)` and `setSeason(season, assetsFor)` keep the picture
a plant was added with, unless you pass another `{ image }`; `assetsFor` is a
function from id to that object. If one of them throws, the old plant stays and
keeps working.

Billboards on their own: `bakeImpostor(renderer, parts, measureParts(parts), { frames, size })`
renders a plant from 8 sides, and an `InstancedMesh` of `impostorQuad()` with
`impostorMaterial(bake)` draws it. Lower `IMPOSTOR_LIGHT.value` as your sun goes
down. `renderThumbnail(renderer, parts, measureParts(parts), size)` returns a PNG
data URL; it needs a page, not a worker.

## Tileable materials

```js
import { generatePbr, pbrMaterial } from '@three-ws/procedural-assets';
const wall = pbrMaterial(generatePbr('bricks', { rows: 12, color: '#8a4b38' }, 'seed', 512), { tiling: 2 });
```

`generatePbr` returns `albedo`, `normal`, `roughness`, `ao` and `height` as RGBA
bytes, and `mapToPng` encodes one. `materialSampler` gives one point at a time.
`seamlessFromPixels(rgba, width, height, { size })` makes the same maps from a
photo. Give bricks, shingles and planks an even number of `rows`: with an odd
number the tile still matches, but the joints line up across the seam.

## Export

| Function | Result |
| --- | --- |
| `exportPlantGlb({ lod0, lod1, bake }, name, { collider })` | GLB with nodes `<name>_LOD0`, `_LOD1`, `_LOD2` |
| `exportWorldGlb(scatter, terrainMesh)` | GLB of the terrain and all instances (`EXT_mesh_gpu_instancing`) |
| `toUsdz(object, name)`, `toObjZip(object, name)`, `toStl(object, name)` | static meshes with one material each |

All resolve to a `Uint8Array`. A viewer that does not know the LOD names shows
all levels at once; pass only `lod0` for a single model. STL is in millimetres,
and leaves are flat cards, so most plants are not printable solids. Files have no
wind or snow. The `bake` given to `exportPlantGlb` needs at least 3 frames.

`simplifyGeometry`, `simplifyParts` and `convexHull` make lighter meshes and
collision shapes. Faceted meshes, such as rocks and the trim of
buildings, are split along every edge and do not get lighter.

## Where it runs

- Rendering and billboards need `WebGLRenderer`. `WebGPURenderer` is not
  supported: the materials change three.js's GLSL.
- Tested with three.js 0.170 and 0.188. The materials patch its shaders, so a much
  newer version may need changes here.
- Leaf, petal and frond textures and the exporters need a browser canvas.
- The geometry functions (`buildTree`, `buildGrass`, `buildRock`,
  `buildBuilding` and so on), terrain, noise and `generatePbr` also run in Node.

## Tests

```bash
npm install
npm test
```

They run in Node with a canvas from `@napi-rs/canvas` and a stand-in for the
renderer, and take one to two minutes. Node cannot compile GLSL, so they do not
show whether the shaders work: after changing one, look at the example above in a
browser.

## Licences

Apache-2.0, see [LICENSE](./LICENSE). three.js (which contains fflate, used for
the zip files) and meshoptimizer are MIT. The random generator is mulberry32 by
Tommy Ettinger (CC0). The 3D noise follows Ken Perlin's
[improved noise](https://mrl.cs.nyu.edu/~perlin/noise/).
