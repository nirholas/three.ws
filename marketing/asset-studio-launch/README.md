# Asset Studio launch

The X launch for [Asset Studio](https://three.ws/asset-studio): a 22.7-second styled demo film ([out/asset-studio.mp4](out/asset-studio.mp4), 1080x1350, 30 fps) and the post and thread that go with it.

> **On hold (2026-12-19).** The film is rendered and nothing has been posted. The owner wants Asset Studio to become a tool that generates assets and builds worlds for you (studio actions, world recipes, Grok voice and chat with the user's own key, MCP tools) before it launches. Re-cut the film around that once it ships.

## Before posting

1. Done 2026-12-19: production runs `db7777d1`, which includes `578ed31b` (GLB export and Share), `07c7afd1` and `906e5be5` (Start a meadow builds a scene with oak groves) and `67457597` (Forge free lane).
2. Open three.ws/asset-studio on a phone and on a laptop, press Start a meadow in World, and download one GLB.
3. Attach the film natively to the first post (not as a link) so it autoplays muted in the feed.

## The post

> Asset Studio is live on three.ws.
>
> Grow trees, build houses, make tileable materials and paint whole landscapes, right in your browser. Export GLB with LODs, or an engine kit for Unity, Godot and Unreal.
>
> Free. No install. No account.
>
> three.ws/asset-studio

## The thread

1. Every plant is a pure function of its seed. 61 presets from oaks to cacti, every slider regrows it live, and the same seed grows the same tree in your engine.
2. Paint them onto a sculpted terrain. Instancing, LODs and impostors keep tens of thousands of plants on screen in a browser tab.
3. Spring, summer, autumn colours, bare winter branches and snow, from one dropdown.
4. Buildings from footprint, floors and roof, with materials at real-world scale. Tileable PBR sets from eleven families, or from your own photo.
5. Exports: GLB with `_LOD0/1/2` and convex colliders named for Unreal or Godot, five-map PNG material sets, sprite sheets Phaser and PixiJS load directly, and a 16-bit heightmap with a scatter table.
6. Share a design as a link: the whole tree is in the URL. Start here: three.ws/asset-studio

## Claims we can make, and where they come from

| Claim | Source |
| --- | --- |
| 61 presets (57 plants, 4 rocks) | `SPECIES` in `src/asset-studio/species.js`, counted 2026-12-18 |
| Free, no install, no account | No sign-in anywhere in `/asset-studio`; the library lives in IndexedDB |
| GLB with LODs, colliders for Unreal/Godot | `src/asset-studio/export.js`, `modelops.js` |
| Engine kit for Unity, Godot, Unreal | `exportEngineKit` writes per-asset GLBs, `scatter.json`, a RAW16 heightmap and a README with import steps |
| Tens of thousands of plants | 95,065 instances measured on 2026-12-18 in software WebGL (about 17 to 21 fps); a GPU does better |
| Seasons and snow | `world.setSeason`, `materials.js` |

## Claims we cannot make

- That text-to-3D works: the Forge lane behind Models was failing in production on 2026-12-18. Leave Generate model out of the film and the copy until a deploy is verified.
- That Unity builds a LOD Group from the GLB automatically. Unity does that for FBX; the glTF importers do not.
- Any speed for generation or export: the film is rendered frame by frame, so on-screen time is not wall-clock time.
- "Partner" for any company.

## How the film is made

The film is styled the way a restaurant shoots its food: the real product at its best. Every frame of the 3D shots comes from Asset Studio's own renderer and from assets anyone can make in it, lit with the studio's own Scene settings (low golden-hour sun, haze). Camera moves are scripted, frames are rendered one by one on a fixed 30 fps clock, and the editor UI shots are real captures of the studio. Captions and the end card are added on top. Nothing is rendered in another engine.
