# Asset Studio

Asset Studio at [/asset-studio](https://three.ws/asset-studio) is a browser editor for game assets: plants, props, buildings, materials, characters, sprites and whole landscapes. Nothing to install and no account needed. Everything you make saves in your own browser and exports to Unity, Godot, Unreal or any glTF tool. `/foliage` opens the same editor on the Plants workspace.

## Workspaces

A rail on the left switches between seven workspaces. They share one 3D viewport and one library.

| Workspace | What you make | Export |
| --- | --- | --- |
| **Plants** | Trees, conifers, palms, shrubs, grass and grain, flowers, ferns, mushrooms, cacti, succulents and rocks. There are 55 presets, every parameter is live, and a photo leaf or petal can replace the painted one. | GLB with `_LOD0`, `_LOD1` and an impostor `_LOD2` |
| **Models** | Any object, generated from words or a photo on the [Forge](https://three.ws/forge), or imported as a GLB file or link. Size it to real-world height and check the automatic LOD. | GLB with LODs and a convex collider |
| **Buildings** | Houses, shops, offices, barns, towers and warehouses from footprint, floors, window grid, door, shop front, ledges and a flat, gable, hip or shed roof. Wall and roof materials sit at real scale. | GLB with LODs and a collider |
| **Materials** | Tileable PBR sets from eleven families: bricks, tiles, wood planks, cobblestone, rock, ground, sand, metal plates, roof shingles, concrete and fabric. A photo can also be made seamless. | Five PNGs (base colour, normal, roughness, AO, height) plus JSON |
| **Characters** | Any rigged GLB or VRM, animated with the platform motion library, which is retargeted onto the rig in the browser. | Animated GLB |
| **Sprites** | Icons and 1, 4, 8 or 16-direction sprite sheets of any library asset, or of a playing character animation. Side, isometric, three-quarter or top-down camera. | PNG atlas plus a TexturePacker-style JSON with one animation per direction |
| **World** | A sculpted terrain with every placeable library asset painted or placed on it, plus wind, light, fog, seasons, snow, layers and LODs. | Engine kit (.zip), world GLB, project file |

Each design workspace has **Add to library** and **Place in World**. Anything in the library appears in the World palette. Painting with large assets (buildings, big props) drops exactly one per click; small ones fill the brush up to its density.

## Plants

Plants grow from seeded parameters. A plant is a pure function of its parameters and its seed, so the same seed grows the same plant in the editor, in a saved project and in an export.

- **Trees, bushes and palms** grow recursively. Branches follow noisy, light-seeking or drooping paths, crown shapes run from conical to umbrella, and every branch draws from its own random stream keyed by its place in the tree, so the low-detail LOD keeps exactly the same main branches.
- **Leaves** are cards painted on a canvas from 22 leaf and petal outlines in six layouts, with veins, mottling and a matching normal map. Their normals bend toward the crown centre, so a canopy of flat cards shades as one soft volume.
- **Bark** comes in ten tileable procedural types.
- **Seasons** recolour each leaf (autumn mixes the species' own fall palette), thin deciduous canopies, and drop them in winter while conifers keep their needles.

**Photo leaf.** Drop a photo of a leaf or petal, or type a plant name and press Generate. Generate calls the platform's text-to-image endpoint [/api/v1/ai/image](../api/v1/ai/image.js), which has a free daily allowance per visitor; the studio never pays on the visitor's behalf. The cut-out then runs in the browser ([src/asset-studio/ai.js](../src/asset-studio/ai.js)):

1. The backdrop colour is read from the image border.
2. It is flood-filled from the edge by Lab colour distance.
3. Only the largest shape is kept.
4. The edge is softened and despilled.
5. The leaf is stood upright along its principal axis.

## Models

**Generate model** uses the same free Forge draft lane as the [/forge](https://three.ws/forge) page, through [src/game/forge-prop.js](../src/game/forge-prop.js). Every model also appears in your Forge gallery.

**Import** accepts a GLB file or an https link. Draco, Meshopt and KTX2 compression all decode. Quantized attributes become float before transforms are baked in.

The model then gets:

- a **LOD1** at a quarter of the triangles, made by meshoptimizer's simplifier (WASM) with borders, and so UV seams, locked first;
- an impostor for distance;
- on export, a convex hull collider named the way your engine picks it up: `UCX_<name>_00` for Unreal, `<name>-convcolonly` for Godot, or `<name>_collider`.

## Buildings

[src/asset-studio/building.js](../src/asset-studio/building.js) splits each facade into floors and bays. Each bay is one of:

- a window, with reveal, sill, mullions and recessed glass;
- a door;
- a shop front;
- a blank panel.

Floors can have ledges, and the roof is flat with a parapet, gable, hip or shed, with overhangs and a soffit. UVs are in metres (one texture repeat per 2 m), so the materials land at real scale. The seed only reshuffles blank bays.

## Materials

[src/asset-studio/pbr.js](../src/asset-studio/pbr.js) computes height, albedo and roughness per texel on a periodic domain, then derives the normal map and cavity ambient occlusion from the height. The result tiles with no seam.

A photo becomes a tile in four steps: crop it to a square, blend each edge with a copy shifted by half a tile, then take height from luminance and roughness from inverted luminance.

Normals use the OpenGL (+Y) convention that glTF, Unity and Godot expect. Flip the green channel for Unreal or DirectX.

## Characters

Import a rigged GLB or VRM, or make one first in the [avatar studio](https://three.ws/create/studio) or with [selfie to 3D](https://three.ws/create-selfie). The [motion library](https://three.ws/animations) is listed with play buttons. Each clip is retargeted onto your rig with [src/animation-retarget.js](../src/animation-retarget.js), and a clip that cannot drive the rig says how many bones matched. Tick clips to bake them into the exported GLB. The [Rig Doctor](https://three.ws/rig-doctor) explains a rig that does not animate.

## Sprites

A single orthographic frustum, sized to the asset's bounding sphere, keeps the same pixel scale in every direction. The key light stays at the viewer's upper left. Rows are directions and columns are animation frames.

- Directions are named by where the asset faces on screen. **S** faces the viewer.
- The JSON follows TexturePacker's "JSON Hash" layout, with `animations` per direction and a pivot at the feet.
- Phaser and PixiJS load it directly.

## World

The World view has a 160 m terrain.

- **Sculpting.** Raise, lower, smooth, flatten and noise, plus seeded hills, and ground colour picked by slope.
- **Brush.** Size, density, flow, spacing, scale range, slope limit and height band.
- **Editing.** Layers, Fill terrain, and undo and redo for every stroke.
- **Rendering.** [src/asset-studio/scatter.js](../src/asset-studio/scatter.js) culls instances by frustum and distance every few frames. It sorts them into full detail, low detail and impostor buckets, each drawn from one shared instance buffer, so tens of thousands of plants stay interactive.
- **Wind.** A vertex patch on stock PBR materials, driven by a per-vertex `aWind` attribute, with gusts that roll across the field.

The **engine kit** contains:

- every placed asset as a GLB;
- `scatter.json`, which lists every instance as `[x, y, z, yawDegrees, scale, layer]`;
- `terrain_heightmap.raw`, 16-bit little-endian, which Unity's terrain imports;
- `world.glb` with `EXT_mesh_gpu_instancing`;
- a README with the import steps for Unity, Godot 4 and Unreal.

## Storage

The library (`library` store) and the world (`worlds` store, record `current`) live in the IndexedDB database `three-ws-foliage` ([src/asset-studio/store.js](../src/asset-studio/store.js)). The database name is kept from the studio's first release, so nobody loses their work. The world autosaves about a second after each change. A **project file** (World, Export) moves the library and the world to another browser.

## Verifying

- Unit tests cover the plant generators, LOD consistency, the wind contract, the catalog against its schemas, PBR tiling and normals, photo seams, building face orientation, terrain ray picking and the RAW16 export, project file round trips, meshoptimizer LODs and sprite direction names. Run `npx vitest run tests/asset-studio.test.js`.
- An end-to-end run in headless Chromium walks every workspace against a dev server, downloads and unzips each export, and fails on any console error:

```bash
npm run dev
node scripts/asset-studio-browser-check.mjs --leaf path/to/leaf-photo.jpg --out asset-studio-check
```
