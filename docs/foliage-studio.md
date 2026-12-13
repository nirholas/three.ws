# Foliage Studio

Foliage Studio at [/foliage](https://three.ws/foliage) is a browser editor for vegetation and landscapes. You grow plants from parameters, give them leaves cut from your own photos, paint them across a terrain you sculpt, and export the result to a game engine. Nothing is installed, and no account is needed. Your plants and your world save in your own browser.

It does what a desktop foliage tool or a Unity editor plugin does (palette, brush, wind, LODs), but on the web.

## The two views

| View | What you do there |
| --- | --- |
| **Design** (`D`) | One plant on a turntable. Every control regrows it live. Preview LOD0, LOD1 or the LOD2 impostor, reseed for a variation (`R`), then **Add to palette**. |
| **World** (`W`) | A 160 m terrain. Paint plants from your palette, sculpt the ground, set wind, sun, fog, season and snow. |

## Plants

The catalog holds 55 presets in ten groups: broadleaf trees, conifers, palms, shrubs, grasses and grain, flowers, ferns, fungi, desert plants and rocks. Each kind has its own controls, and the editor builds them from the schemas in [src/foliage-studio/species.js](../src/foliage-studio/species.js).

- **Trees, bushes and palms** grow recursively. Up to three branch levels follow noisy, light-seeking or drooping paths, and crown shapes include spherical, conical, flame, umbrella and others. Every branch draws from its own seeded random stream, keyed by its path in the tree. Because of that, the low-detail LOD keeps exactly the same main branches as the full one.
- **Leaves** are cards. Each card is painted on a canvas from 22 leaf and petal outlines, in six layouts (twig, cluster, needles, spray, single, blades), with veins, mottling and a matching normal map. Each card's normal is bent toward the crown's centre, so a canopy of flat cards shades as one soft volume.
- **Bark** is one of ten tileable procedural textures: furrowed, plated, smooth, papery birch, banded cherry, fibrous, ringed palm, cactus skin, green stem and mushroom flesh.
- **Grass and grain** are tufts of blades coloured from root to tip, with optional seed heads (wheat, barley, cattails).
- **Flowers** have a curved stem with leaves and either a radial head (petal count, layers, cup, droop, centre dome) or a spike of florets (lavender, foxglove).
- **Ferns, mushrooms, cacti** (saguaro with arms, organ pipe, barrel, prickly pear pads), **succulent rosettes** and **rocks** each have their own generator in [src/foliage-studio/grow-herb.js](../src/foliage-studio/grow-herb.js).
- **Seasons** recolour leaves per leaf (autumn mixes each species' own fall palette), thin deciduous canopies, and drop them in winter while conifers keep their needles. A snow slider whitens every upward-facing surface.

A plant is a pure function of its parameters and its seed. The same seed grows the same plant in the editor, in a saved project and in an export.

## Photo leaves

The **Photo leaf** panel turns any leaf or petal into a card:

1. **Get an image.** Either drop a photo, or type a plant name and press Generate. Generate calls the platform's text-to-image endpoint [/api/v1/ai/image](../api/v1/ai/image.js), which has a free daily allowance per visitor. The studio never pays for an image on the visitor's behalf. When the allowance is used up, or the image service is down, the panel says so and suggests a photo instead.
2. **Cut it out in the browser, with no server and no model download.** See [src/foliage-studio/ai.js](../src/foliage-studio/ai.js):
   - The backdrop is the median colour of the border.
   - It is flood-filled from the edge by Lab colour distance, so a soft shadow does not count as leaf.
   - Only the largest connected shape is kept, which drops rulers and specks.
   - The edge is softened and despilled.
   - The shape is turned so its principal axis stands upright.
3. **Fix the cut and the stem end.** Adjust the tolerance, or turn and flip the result so the stem points down.
4. **Use it.** **Use on** puts the card on the open tree, bush or flower. **New plant from it** starts a beech or a daisy that uses it.

## Painting

The brush has these settings:

- **Size, density and flow.** Density 1 packs plants as tight as the spacing allows.
- **Spacing.** This is a minimum distance scaled to each plant's footprint, checked against a spatial hash.
- **Scale range.**
- **Maximum slope and height band.**

Painting fills the brush disc up to its target density. Holding the brush still never piles copies on top of each other.

- Hold `Shift` to erase. Tick *Erase every plant* to clear everything under the brush.
- Number keys `1` to `9` pick one palette plant; `0` picks them all.
- **Layers** can be shown, hidden, renamed and cleared.
- **Fill terrain** scatters the selected plants over the whole map, honouring the slope and height limits.
- Every stroke, fill, clear, sculpt and terrain generation can be undone (`Ctrl+Z`) and redone (`Ctrl+Shift+Z`).

The **Terrain** panel turns the brush into a sculpting tool (raise, lower, smooth, flatten, noise). It also generates hills from seeded fractal noise and lets you recolour the grass, dry grass, soil and rock that the ground shader picks by slope. Plants ride the ground as it moves.

## Rendering

Each plant in the world keeps a compact instance store (position, yaw, scale, layer). Every few frames, and whenever the camera moves, [src/foliage-studio/scatter.js](../src/foliage-studio/scatter.js) does the following:

- culls instances by frustum and distance;
- sorts what is left into three buckets: full detail, low detail and impostor;
- writes one shared instance-matrix buffer per bucket, which all of that LOD's parts draw from.

Grass and flowers use their own, shorter distances and are not drawn beyond them. The **Scene** panel exposes every distance, along with shadow range and toggle, wind strength, direction and gusts, sun height and direction, exposure, fog, leaf glow (back-lit translucency) and snow.

- **Impostors.** An impostor is the plant rendered from eight directions into one atlas by [src/foliage-studio/impostor.js](../src/foliage-studio/impostor.js). Far away it is drawn as one camera-facing quad per plant, which picks the atlas frame for the current view angle.
- **Wind.** Wind is a vertex patch on stock `MeshStandardMaterial` driven by a per-vertex `aWind` attribute: trunk sway, branch motion, phase and leaf flutter. Shadows sway with the plants, and the gusts roll across the field as a travelling wave.

## Export

| Export | Contents |
| --- | --- |
| **Plant GLB** | Nodes `<name>_LOD0`, `<name>_LOD1` and `<name>_LOD2`. Unity builds a LOD Group from that suffix on import. LOD2 is two crossed billboard quads cut from the impostor atlas, so any glTF consumer draws it with plain alpha cutout. Materials export as standard PBR (alpha mask, double sided). The wind weights ride along as the custom attribute `_AWIND`. |
| **World GLB** | The terrain (ground colours baked into vertex colours) and every painted plant as `EXT_mesh_gpu_instancing`: one mesh, N transforms. |
| **Engine kit (.zip)** | One GLB per plant, plus `scatter.json` (every instance as `[x, y, z, yawDegrees, scale, layer]`), `terrain_heightmap.raw` (16-bit little-endian, the format Unity's terrain imports), `world.glb`, and a `README.txt` with the import steps for Unity, Godot 4 and Unreal. |
| **Project file** | Your plants and world as JSON, for moving them to another browser or machine. |

**Import GLB model** (under *My plants*) turns any GLB into a paintable plant: a rock, a stump, a fence post, or something made in [the Forge](https://three.ws/forge). Draco, Meshopt and KTX2 files all decode, and the model gets an impostor like any grown plant.

## Storage

The library (`library` store) and the world (`worlds` store, record `current`) live in IndexedDB database `three-ws-foliage` ([src/foliage-studio/store.js](../src/foliage-studio/store.js)). The world autosaves about a second after each change. Catalog thumbnails are cached in `localStorage` under `fs-thumb:v1:<species>`.

## Verifying

- Unit tests for the generators, LOD consistency, the wind contract and the catalog against its schemas: `npx vitest run tests/foliage-studio.test.js`.
- An end-to-end run in headless Chromium against a dev server. It boots, designs eight kinds, previews an impostor, paints, erases, sculpts, undoes, switches seasons, cuts out a photo leaf, downloads and unzips the engine kit, and checks that a reload restores the world. It fails on any console error:

```bash
npm run dev
node scripts/foliage-browser-check.mjs --leaf path/to/leaf-photo.jpg --out foliage-check
```
