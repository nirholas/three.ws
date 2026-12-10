<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" width="72" height="72" alt="three.ws" /></a>
</p>

<h1 align="center">@three-ws/avatar-stream</h1>

<p align="center"><strong>Progressive 3D over plain HTTP. The first slice of the file is already a complete, skinned avatar.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/avatar-stream"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/avatar-stream?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/avatar-stream?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/avatar-stream?color=339933&logo=node.js">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#cli">CLI</a> ·
  <a href="#api">API</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="https://three.ws/stream">Live demo</a>
</p>

---

`@three-ws/avatar-stream` is a Node.js and browser library with an `a3s` command line tool that repacks a rigged glTF binary (GLB) into a layered A3S file, which any static host can serve progressively with HTTP byte-range requests. It is for web developers who ship 3D avatars and want a posed character on screen before the whole model has downloaded.

A GLB is atomic: nothing renders until the last byte lands. On a slow connection
that is several seconds of blank frame on every embed, and it is the first thing
a visitor sees.

`@three-ws/avatar-stream` repacks a GLB into an **A3S** stream: nested layers
ordered so that any byte-prefix of the file is a complete, skinned, spec-valid
avatar. One ranged request puts a posed character on screen; everything after it
refines the mesh already rendering, in place.

No custom server. No WebSocket. No new codec. Just a file, ordered intelligently,
served with the `Range` header every CDN has supported since 1997.

```
michelle.glb  829.8 KB  ->  first frame at 16,597 ms on slow 3G
michelle.a3s   78.3 KB  ->  first frame at  1,567 ms on slow 3G     10.6x faster
```

## Install

```sh
npm install @three-ws/avatar-stream
```

The browser entry (`.` and `./three`) imports none of its dependencies, so a
front-end bundle never sees them. The `a3s` CLI and `./node` packer do import
`@gltf-transform/*`, `meshoptimizer`, `draco3dgltf`, and `sharp`, so they are
regular dependencies: `npx @three-ws/avatar-stream pack ...` works with no
extra install step. The CLI and `./node` need Node.js `^22.20.0` or `>=24.5.0` (the
`engines` range in `package.json`).

## Quick start

### Pack

```sh
npx @three-ws/avatar-stream pack avatar.glb -o avatar.a3s
```

```
packed avatar.glb -> avatar.a3s in 281 ms

  source     829.8 KB
  container  1782.3 KB
  base layer 73.8 KB  (8.9% of source, 842 of 28106 triangles)

  level  kind   triangles      bytes      cumulative
  0      base         842    73.8 KB        78.3 KB
  1      patch       2810   686.7 KB       765.1 KB
  2      patch       8430   220.2 KB       985.3 KB
  3      patch      28106   797.0 KB      1782.3 KB
```

### Render progressively

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { A3SPlayer } from '@three-ws/avatar-stream/three';

const player = await A3SPlayer.load('/avatars/michelle.a3s', {
  THREE,
  GLTFLoader,
  onLayer: (l) => console.log(`level ${l.level}: ${l.triangleCount} triangles`),
});

scene.add(player.scene);   // already skinned, posed, and framed
await player.refine();     // detail arrives without disturbing camera or pose
```

`load()` resolves as soon as the coarse avatar is renderable, after exactly one
HTTP request (a ranged read of the first 96 KB, which covers the header and the
base layer for most avatars; a larger base layer costs one more read). `refine()` walks the remaining layers, mutating the geometry that
is already on screen.

### Serve it

Any static host works, because an A3S file is a static file:

```
GET /avatars/michelle.a3s
Range: bytes=0-80207
```

`three.ws` also packs on demand at
[`/api/avatar-stream?src=/avatars/michelle.glb`](https://three.ws/api/avatar-stream?src=/avatars/michelle.glb&format=json),
which serves `206 Partial Content` and will hand you the layer table as JSON with
`&format=json`.

## CLI

```sh
a3s pack <input.glb> [-o out.a3s] [--levels 0.03,0.1,0.3,1] [--base-texture 64] [--json]
a3s inspect <file.a3s|url> [--json]
a3s verify  <file.a3s|url> [--deep] [--json]
a3s extract <file.a3s|url> [-o preview.glb]
a3s bench   <input.glb> [--connection slow-3g|fast-3g|4g] [--json]
```

`-o` may also be written `--output`. `pack` defaults to `--levels 0.03,0.1,0.3,1` (triangle ratios, coarsest first, ending at 1) and `--base-texture 64` (longest texture edge in the base layer, in pixels). `bench` defaults to `--connection fast-3g` and assumes 50, 180 and 1200 KB/s for slow-3g, fast-3g and 4g. Every command exits non-zero on failure, and `a3s help` prints the usage.

`verify --deep` replays every layer headlessly and proves the refined surface
matches the source triangle for triangle, with no renderer involved.

`extract` writes layer 0 out as a standalone GLB. It opens in Blender, in the
Khronos validator, in any glTF viewer, because it is not a custom blob:

```sh
a3s extract avatar.a3s -o preview.glb   # 73.8 KB, 842 triangles, fully rigged
```

## API

### `@three-ws/avatar-stream` (isomorphic, no dependencies)

| Export | Purpose |
|---|---|
| `A3SStream.open(target, options)` | Open a URL, bytes, or custom source. One request to a renderable base layer. |
| `stream.base` | Layer 0 as a `Uint8Array`. A complete GLB. |
| `stream.layer(level, { verify })` | Fetch one refinement layer. |
| `stream.layers({ verify })` | Async iterator over the refinement layers. |
| `httpSource(url, { fetch, headers })` | Range-request byte source. Handles hosts that ignore `Range`. |
| `stream.layerCount`, `stream.header`, `stream.preamble` | The layer table and the container preamble, available right after `open()`. |
| `stream.bytesThroughLayer(level)` | Bytes a client must have read to render a given layer. |
| `bytesSource(bytes)` | A byte source over a buffer you already hold. |
| `decodePreamble` / `decodeHeader` / `encodeContainer` | The container format itself. |
| `rangeForLayer` / `rangeHeaderForLayer` | The byte range, or the `Range` header value, for one layer. |
| `MAGIC_STRING`, `FORMAT_VERSION`, `VERSION_TAG`, `PREAMBLE_BYTES`, `RECOMMENDED_PREFIX_BYTES` | Format constants (`A3S1`, version 1, `threews.a3s.v1`, 32 bytes, 96 KB). |

### `@three-ws/avatar-stream/three`

| Export | Purpose |
|---|---|
| `A3SPlayer.load(target, { THREE, GLTFLoader, onLayer, configureLoader })` | Open a stream (a URL, bytes or an open `A3SStream`) and parse layer 0 into a scene. `configureLoader(loader)` lets you install decoders on every loader the player builds. |
| `player.scene`, `player.animations` | The live scene, and the clips received so far (layer 0 carries none; the first patch adds them). |
| `player.refine(options)` | Apply every remaining layer, coarse to fine. |
| `applyPrimitivePatch` / `applyTexturePatch` | The primitives, if you drive refinement yourself. |

`three` and `GLTFLoader` are injected, never imported, so this package pins no
renderer version and never ships a second copy of three into your bundle.

### `@three-ws/avatar-stream/node`

| Export | Purpose |
|---|---|
| `pack(glbBytes, options)` | GLB to A3S. Options: `levels`, `baseTextureSize`, `name`. Returns `{ container, header, stats }`. |
| `reconstruct(target, options)` | Replay a stream into plain typed arrays, no GPU. `throughLevel` stops early. |
| `readBaseGeometry`, `triangleCount` | Read layer 0 into typed arrays, and count triangles in a reconstruction. |
| `buildLodChain`, `computeVertexOrder`, `verifyNesting`, `DEFAULT_LEVELS`, `DEFAULT_BASE_TEXTURE_SIZE` | The packer's building blocks and defaults. |

`./node` also re-exports everything from the isomorphic entry.
| `triangleFingerprint(positions, indices)` | Order-independent surface fingerprint, for tests. |

## How it works

Edge-collapse simplification has a useful property: simplify a mesh
*successively*, finest to coarsest, and the vertices surviving at each level are a
strict subset of those at the level below. The levels nest.

So the packer ranks every vertex by the coarsest level it reaches, sorts the
vertex buffer by that rank, and level *k*'s vertices become exactly the first
*V(k)* entries. A refinement layer only ever appends vertices the client lacks. It
never rewrites a byte already sent.

Skinning survives untouched, because a simplifier emits a new index buffer over
the vertex array it was handed, carrying `JOINTS_0` and `WEIGHTS_0` along with it.
That is why the 842-triangle base layer is already bound to all 65 joints.

Animation clips are deliberately excluded from layer 0. On a rigged character the
keyframe data often outweighs the mesh several times over, and it is the one part
invisible in the first frame. Clips arrive in the first patch as a geometry-free
companion GLB whose tracks bind by node name.

The wire format is specified in
[`specs/AVATAR_STREAM.md`](https://github.com/nirholas/three.ws/blob/main/specs/AVATAR_STREAM.md)
and is CC0. Independent implementations are welcome.

## Measured on the three.ws avatar corpus

Base layer as a share of source for seven of the production avatars, measured with the current packer:

| Avatar | Source | Base layer | Share | Triangles |
|---|---|---|---|---|
| `pumpfun-pill-cupsey-static` | 1641 KB | 67 KB | 4.1% | 1336 of 44544 |
| `parametric-base` | 6647 KB | 57 KB | 0.9% | 902 of 27676 |
| `studio` | 1796 KB | 146 KB | 8.1% | 1349 of 15817 |
| `michelle` | 830 KB | 74 KB | 8.9% | 842 of 28106 |
| `realistic-male` | 1206 KB | 116 KB | 9.6% | 587 of 10677 |
| `xbot` | 781 KB | 85 KB | 10.9% | 1472 of 49112 |
| `brainstem` | 3120 KB | 404 KB | 12.9% | 6813 of 61666 |

Every base layer in that corpus passes Khronos glTF validation with zero errors,
and every stream replays to a surface identical to its source.

## FAQ

### What is an A3S file, and how is it different from a GLB?
An A3S file is a container that holds a base GLB plus ordered refinement patches. Any byte prefix that covers the base layer is a complete, skinned, spec-valid avatar, and the later layers add vertices and texture detail to the geometry already on screen. A plain GLB has to download in full before anything renders.

### Do I need a special server or WebSocket to stream it?
No. An A3S file is a static file that is read with ordinary HTTP `Range` requests, so any CDN, object store or static host works. If a host ignores `Range` and returns the whole file with status 200, `httpSource` slices the body locally and still works, just without the bandwidth saving.

### How do I convert a GLB to A3S?
Run `npx @three-ws/avatar-stream pack avatar.glb -o avatar.a3s`, or call `pack(glbBytes)` from `@three-ws/avatar-stream/node`. The default levels are 0.03, 0.1, 0.3 and 1 of the original triangle count, and the base layer uses textures of at most 64 pixels. Run `a3s verify avatar.a3s --deep` afterwards to prove the refined surface matches the source.

### Does it work with three.js, and does it bundle a copy of three?
Yes. `A3SPlayer` in `@three-ws/avatar-stream/three` takes `THREE` and `GLTFLoader` as arguments, so it uses your version and adds no second copy of three to your bundle. Pass `configureLoader` if your loader needs Draco or meshopt decoders installed.

### How much does the first request download?
`A3SStream.open()` reads the first 96 KB of the file and, if the base layer ends later, makes one more read for the rest. For the avatars measured above the base layer, including the header, is between roughly 70 KB and 520 KB, and the base layer alone is 1 to 13 percent of the source model.

### Does the base layer include animations?
No. Animation clips are left out of layer 0 because on a rigged character the keyframes often outweigh the mesh. They arrive in the first refinement patch as a geometry-free companion GLB whose tracks bind by node name, and `player.animations` fills in when that layer is applied.

### Does the packer change my model?
It decodes the GLB, drops any compression extensions the source declared so the base layer opens in a stock loader, Blender and the Khronos validator, and keeps skinning data with the vertices. Points and lines are not simplified and ride in the base layer at full detail. The original file is never modified.

## License

Apache-2.0
