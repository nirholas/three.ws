# src/asset-studio

The browser game-asset editor at `/asset-studio` and `/foliage` (page: [pages/asset-studio.html](../../pages/asset-studio.html)). User guide and architecture: [docs/asset-studio.md](../../docs/asset-studio.md).

`main.js` is the shell (workspace rail, shared context `ctx`, stage, library, undo, frame loop). Each `ws-*.js` module is one workspace and exports `{ id, label, icon, kinds, view, tabs, enter, leave, edit, renderLeft, renderTab, onKey, status }`.

| Module | Role |
| --- | --- |
| `rng.js`, `noise.js` | Seeded randomness, 3D gradient noise, periodic tile noise for seamless textures |
| `leaf-shapes.js` | Leaf and petal outlines as pure math (unit frame, base at the origin) |
| `textures.js` | Canvas painters for leaf, petal, frond and grass cards and tileable bark; height to normal; colour dilation for clean mips |
| `geometry.js` | `MeshBuilder` plus tubes, strips, cards and lathes that write the `aWind` attribute |
| `grow-tree.js` | Recursive trees, bushes and palms; one skeleton shared by every LOD |
| `grow-herb.js` | Grass and grain, flowers, ferns, mushrooms, cacti, succulents, rocks |
| `species.js` | The 55-preset catalog and the control schema per kind |
| `materials.js` | Wind, snow and leaf translucency patched onto `MeshStandardMaterial`, with matching shadow materials |
| `plant.js` | Params + seed + season → render parts per LOD; LRU material cache that never frees what is drawn |
| `impostor.js` | Eight-view atlas baking, the billboard shader, crossed-quad export LOD, thumbnails |
| `terrain.js` | Heightfield, sculpt brushes, heightfield ray marching, slope-shaded ground with grid, RAW16 export |
| `scatter.js` | Instance stores, density/spacing painting, erase, layers, per-frame LOD bucketing with shared instance buffers |
| `model.js` | Imported GLBs (Draco, Meshopt, KTX2) as paintable plants |
| `ai.js` | Prompt to image through `/api/v1/ai/image`, in-browser cutout and upright card |
| `export.js` | Asset GLB with `_LOD0/1/2` names and optional collider, world GLB with GPU instancing, engine kit zip |
| `store.js` | IndexedDB library and world, project file encode/decode |
| `viewport.js` | Renderer, sky, sun, shadows, fog, design turntable, brush cursor, render loop |
| `pbr.js` | Eleven tileable PBR families, photo-to-seamless, normal/AO from height, PNG encode |
| `building.js` | Procedural buildings: facades, openings, ledges, four roof types, metre UVs |
| `modelops.js` | meshoptimizer LODs, float conversion of quantized GLBs, convex colliders and engine naming |
| `asset-actions.js` | Save, place in world, delete, and the single-asset GLB export with LODs and collider |
| `designer.js` | Schema-driven controls, lazy thumbnail grids, cards |
| `ws-plants.js`, `ws-models.js`, `ws-buildings.js`, `ws-materials.js`, `ws-characters.js`, `ws-sprites.js`, `ws-world.js` | The seven workspaces |
| `ui.js`, `main.js`, `studio.css` | The shell: rail, panels, input, history, frame loop |

Rules this code keeps:

- A plant is a pure function of `(params, seed)`. New random draws go through `rng.fork()` or a path-keyed stream, so adding one never reshuffles existing plants.
- Every geometry carries `aWind` (vec4). Wood has `w = 0`; leaves and petals have `w > 0`.
- Materials stay stock PBR with an `onBeforeCompile` patch, so the GLTF exporter writes them as plain glTF materials.

Tests: [tests/asset-studio.test.js](../../tests/asset-studio.test.js). Browser check: [scripts/asset-studio-browser-check.mjs](../../scripts/asset-studio-browser-check.mjs).
