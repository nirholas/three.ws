# @three-ws/navmesh

Bakes a walkable navigation mesh from a three.js scene, finds paths on it, and walks an avatar along them. Baking and path search use [Recast and Detour](https://github.com/recastnavigation/recastnavigation) through [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js), loaded on the first bake.

It runs in the browser and in Node, with no account and no service.

## Install

```bash
npm install @three-ws/navmesh three
```

`three` is a peer dependency (0.150 or later).

## Example

Save as `example.mjs` and run `node example.mjs`:

```js
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Scene } from 'three';
import { bakeNavmesh, findPath, walkTo } from '@three-ws/navmesh';

const material = new MeshBasicMaterial();
const scene = new Scene();

const floor = new Mesh(new PlaneGeometry(20, 20), material);
floor.rotation.x = -Math.PI / 2;
const wall = new Mesh(new BoxGeometry(0.5, 2, 12), material);
wall.position.y = 1;
scene.add(floor, wall);

const { navmesh, stats } = await bakeNavmesh(scene);
console.log(`${stats.navTriangles} walkable triangles in ${stats.ms} ms`);

const avatar = new Object3D();
avatar.position.set(-4, 0, 0);
const goal = { x: 4, y: 0, z: 0 };
console.log(findPath(navmesh, avatar.position, goal));

const result = await walkTo(avatar, goal, { navmesh, speed: 3 });
console.log(result.status, result.distance_m, 'm');
navmesh.dispose();
```

The path goes around the wall, and about five seconds later the avatar has arrived.

## What counts as floor

Visible meshes count as they are: surfaces flat enough to stand on become floor and the rest become walls. To change that, set a mode on an object. It applies to everything below that object too, unless a child sets its own.

```js
rug.userData.components = { navigable: { mode: 'blocked' } };
```

| Mode | Effect |
|---|---|
| `walkable` | The same as not setting a mode. Use it on a child of a blocked or ignored object |
| `blocked` | Nobody walks on, over or through it. Each mesh, and each instance of an `InstancedMesh`, blocks its world-aligned bounding box |
| `ignore` | Left out: sky domes, decals, triggers |

These are always handled the same way:

- Skinned models, and objects with an `agent` or `character` entry in `userData.components`, are left out, so an avatar never blocks its own way. A skinned model means everything under the closest common parent of its body and its bones. Keep a character in its own group, not loose among the level's meshes.
- Objects with `userData.components.physics = { body: 'dynamic' }` (or `'kinematic'`) are blocked where they stand during the bake.
- `BatchedMesh` is not supported and is left out.

## API

### `bakeNavmesh(scene, params?, options?)`

Resolves to `{ navmesh, debugGeometry, bytes, stats }`. `debugGeometry` is a `BufferGeometry` of the walkable surface, for an overlay.

| Param | Default | Range | Meaning |
|---|---|---|---|
| `agentRadius` | 0.3 | 0.05 to 5 | Metres to stay away from walls. At most 127 times `cellSize` |
| `agentHeight` | 1.7 | 0.2 to 10 | Metres of headroom needed |
| `maxClimb` | 0.35 | 0 to 5 | Tallest step in metres |
| `maxSlope` | 45 | 0 to 89 | Steepest floor in degrees |
| `cellSize` | 0.1 | 0.02 to 2 | Voxel size in metres. Smaller is finer and slower |

A number outside its range is moved to the nearest end without an error. `navmesh.params` holds the values used.

| Option | Default | Meaning |
|---|---|---|
| `worker` | `'auto'` | `true`, `false`, or `'auto'` to use a Web Worker for bakes estimated above 50 ms. If the worker cannot start, `'auto'` bakes on the main thread and `true` rejects |
| `signal` | none | `AbortSignal`. It stops a bake in the worker. A bake on the main thread cannot be interrupted |
| `filter` | none | `(mesh) => boolean`. Return `false` to skip a mesh |
| `maxCells` | 10,000,000 | Refuse a scene that needs more grid cells. A floor needs its width x depth / `cellSize`², and surfaces above each other count separately |
| `maxTriangles` | 5,000,000 | Refuse a scene with more triangles |

`collectNavGeometry(scene, options)` and `bakeNavmeshArrays({ positions, indices }, params, options)` are the two halves, for geometry that does not come from three.js. Give both the same `agentHeight` and `agentRadius`.

### `findPath(navmesh, from, to, options?)`

Returns waypoints `[{ x, y, z }, ...]`, start first. When there is no way it returns `{ unreachable: true, reason, nearest, partial }`: `nearest` is a point close to the goal that can be reached and `partial` the path there. For a goal off the navmesh, `nearest` is searched within 6 m of the goal, or four times `maxSnap` if that is more, and is `null` when nothing there can be reached. `reason` is `start_off_navmesh`, `goal_off_navmesh`, `blocked` or `no_path`.

`maxSnap` (default 1) is how many metres the goal may be off the navmesh, and `startSnap` (default 2) the same for the start.

Points without a `y` are searched within 12 m of `y = 0`. Give a `y` if your ground is elsewhere or has several floors. Returned heights can be up to about two `cellSize` off the real ground.

`closestPoint(navmesh, point, { maxSnap })` returns the nearest walkable point or `null`. `pathLength(path)` returns the horizontal length in metres.

### `walkTo(avatar, target, options)`

Moves an `Object3D` to the target, upright and with its +z side facing its way. A model that needs a fixed rotation of its own (one with z up, for example) belongs in a `Group`: walk the group. Resolves to `{ status: 'arrived', distance_m, path_m, ms }`.

| Option | Default | Meaning |
|---|---|---|
| `navmesh` | required | The baked navmesh |
| `speed` | 1.4 | Metres per second, at least 0.1. A lower number counts as 0.1 |
| `signal` | none | `AbortSignal` to stop the walk |
| `onStep` | none | Called each frame with `{ position, remaining_m, waypoint, of }` |
| `maxSnap` | 1 | As in `findPath`. Pass an object's radius to walk up to it |
| `ticker` | animation frames | `(callback) => stop`. Call `callback(seconds)` once per frame to use your own loop |
| `stateMachine` | `avatar.userData.stateMachine` | `{ fire(event) }`. Gets `walk` at the start and `walk-end` at the end |
| `character` | none | `{ move({ x, y, z }) }` returning `{ position }`: a physics character controller that makes every step |

The avatar's `position` is read as a world position, so do not put it under a parent that is moved, turned or scaled. `walkPath(avatar, path, options)` follows a path you already have.

### Saving

```js
const json = JSON.stringify(navmesh.toJSON());
const again = await loadNavmeshJSON(JSON.parse(json));
```

`loadNavmesh(bytes, { params })` does the same for `navmesh.bytes`. Both check the data first and refuse a damaged save with `bad_navmesh`. Call `navmesh.dispose()` when you are done with one: its memory is not freed by the garbage collector.

### Errors

Every `NavmeshBakeError` and `WalkError` has a `code`:

- Bake: `empty_scene`, `no_walkable_area`, `bad_params`, `bad_geometry`, `too_large`, `bake_failed`, `worker_failed`, `cancelled`
- Load: `bad_navmesh`
- After `dispose()`: `disposed`, from `debugGeometry` only. `findPath` then answers `start_off_navmesh`, `closestPoint` gives `null` and `walkTo` rejects with `unreachable`
- Walk: `no_navmesh`, `unreachable` (with `nearest`, `reason` and `partial`), `cancelled`, `stuck` (a physics controller held the avatar for two seconds)

## Limits

- Bake time grows with the area divided by `cellSize`², and hills take longer than flat ground. For large scenes raise `cellSize`.
- `maxCells` limits the size of a bake, not its time: a flat floor just below the default limit took a minute on the test machine. Bake scenes from strangers in a worker, with a time limit: `{ worker: true, signal: AbortSignal.timeout(30_000) }`. Reading the scene still happens on the calling thread. Node has no `Worker` of this kind, so bakes there run on the calling thread: start them in a worker thread of your own.
- Recast numbers the polygons, corners and edges of a navmesh in 16 bits. A large floor with thousands of small obstacles can need more, and is refused with `too_large` after the bake. Raise `cellSize`, or leave small objects out.
- With the default `cellSize` a scene can be about 400 m high. Floors above that are lost. The limit grows with `cellSize`.
- The navmesh is a snapshot. Bake again when the scene changes.

## Bundlers

The worker is loaded with `new Worker(new URL('./bake.worker.js', import.meta.url), { type: 'module' })`. It was tested in Chromium with Vite 8, on the dev server and in a build. Where a bundler does not pick up that pattern, or a content security policy blocks workers, bakes run on the main thread.

## Tests

```bash
npm install
npm test
```

## Licences

Apache-2.0, see [LICENSE](./LICENSE). It installs recast-navigation-js (MIT), which contains Recast Navigation (zlib). `three` is MIT. See [NOTICE](./NOTICE).
