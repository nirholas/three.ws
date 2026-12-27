---
name: make-a-2d-sprite-pack
description: Produce an engine-ready 2D sprite pack (transparent PNG atlas plus TexturePacker JSON with measured frame rectangles, one animation per facing direction) from a 3D character or prop, using the three.ws Asset Studio, then verify it with measured checks. Use when the user wants game sprites, a sprite sheet, a sprite atlas, 8-direction or isometric walk cycles, or 2D icons of a 3D asset for Phaser, PixiJS, Godot, Unity or another 2D engine, for example "make a walking sprite sheet of my character", "8-direction sprites for an isometric game", "icons of these props for my inventory UI".
when_to_use: The deliverable is 2D frames a game engine loads, not a 3D model. Start here even when the character does not exist yet (this skill routes to the avatar tools first). For a 3D model to ship as-is, use generate-3d-model or create-3d-avatar; for a reference sheet for artists, use render-a-character-sheet.
metadata:
  openclaw:
    homepage: https://three.ws
---

# Make a 2D sprite pack

## Setup

No account, API key or payment is needed for this skill. More about three.ws:
https://three.ws

Deliver assets a game can load, not an illustration that looks like a sprite
sheet. On three.ws the frames are **rendered from a rigged 3D character**, so
every direction and every frame shares one model, one scale and one light:
identity cannot drift between frames the way it does when each frame is drawn
by an image model.

Adapted from fal-ai-community/skills (MIT, © 2026 fal.ai): the asset contract,
the measured-grid slicing rule and the acceptance checks come from its
`game-asset-production` skill, rewritten for the three.ws Asset Studio.

## The asset contract

Collect these before rendering anything. Reuse what the user already chose;
default the rest and say so.

| Field | Asset Studio options | Default |
| --- | --- | --- |
| Engine | any engine that reads TexturePacker JSON Hash (Phaser, PixiJS load it directly) | Phaser |
| Frame size | 64, 96, 128, 192, 256 or 512 px | 128 |
| Directions | 1 (icon), 4, 8 or 16 | 8 |
| Camera | side view 0°, isometric 30°, three-quarter 45°, high 60°, top-down 90° | isometric 30° |
| States | one looping motion per state (idle, walk, run, attack...) | idle and walk |
| Frames per direction | 2 to 32 | 8 |
| Padding | 0 to 8 px around each cell | 2 |
| FPS and loop | not stored in the export; you record them in the manifest | 12, loop |

Limits to plan around: the atlas is `frames x (size + 2 x padding)` wide and
`directions x (size + 2 x padding)` tall, and neither may pass 8192 px. Start
with a small pack (two states) and add states only when the first one passes
its checks.

## Tools and surfaces

| Step | Tool | Notes |
| --- | --- | --- |
| Reuse a ready character | `search_catalog` | Rigged characters are under the Mixamo licence, props are CC0. Check before generating. |
| Generate a character | `forge_avatar` | Rigged GLB from the identity anchor. For a character that must stay consistent, run `design-a-3d-character` first. |
| Rig a model you already have | `rig_mesh` | The Characters workspace refuses a GLB with no skeleton. |
| Retarget and play a motion | Asset Studio, Characters | `https://three.ws/asset-studio?ws=characters`: import the rigged GLB or VRM; the motion library is listed there with play buttons, each clip retargeted onto the rig. |
| Render the atlas | Asset Studio, Sprites | `https://three.ws/asset-studio?ws=sprites`: renders the playing clip (or any library asset) to a PNG atlas plus JSON, downloaded as one zip. |
| Verify | `check-sprite-pack.mjs` | Ships with this skill. Measures the atlas instead of trusting it. |

The Asset Studio runs in the browser. If you can drive a browser, do the steps
yourself; otherwise give the user the exact settings and verify the zip they
download.

## Workflow

1. **Write the contract** (table above) and a short manifest per state:
   frame size, directions, frames, padding, FPS, loop, pivot.
2. **Get one approved character.** Search the catalog with `search_catalog`,
   or generate with `forge_avatar` from a stable identity anchor. Look at it
   with `look_at_model` before going further: a fault in the model becomes a
   fault in every frame.
3. **Load it in Characters.** Download the rigged GLB, open
   `https://three.ws/asset-studio?ws=characters`, import it, and play the
   first state's clip. A clip that cannot drive the rig says how many bones
   matched; fix the rig (`rig_mesh`, or the Rig Doctor at
   `https://three.ws/rig-doctor`) rather than accepting a broken motion.
4. **Render the state in Sprites.** Open
   `https://three.ws/asset-studio?ws=sprites`, choose the playing animation as
   the source, set directions, camera, frame size, frames per direction and
   padding from the contract, render, and download
   `<name>_sprites.zip` (`<name>.png` plus `<name>.json`). Repeat steps 3 and
   4 for each state with the same settings.
   For props and icons, add the asset to the library from its workspace and
   render it with 1 direction (icon) or several.
5. **Verify every state** (next section). Re-render only the state that
   fails, with the same settings.
6. **Write the manifest** with what the export does not carry: FPS, loop,
   the state each atlas belongs to, and the check results.

### What the export contains

- Rows are directions, columns are frames. Direction labels name where the
  sprite faces on screen; `S` faces the viewer, then clockwise through `SW`,
  `W`, `NW`, `N`, `NE`, `E`, `SE` (16 directions add the in-between winds).
- Frame names are `<direction>_<frame>` (`S_00`, `S_01`...) for an animation,
  or just the direction for a still.
- Each frame sits at `x = frame x (size + 2 x padding) + padding`,
  `y = direction x (size + 2 x padding) + padding`.
- `animations` maps each direction to its frames in playback order, and every
  frame carries a `pivot` at the character's feet.
- One orthographic camera sized to the model's bounding sphere, so the pixel
  scale is identical in every direction, with the key light at the viewer's
  upper left.

## Acceptance checks

Run the checker on each state's JSON (the PNG is found from `meta.image`):

```bash
node check-sprite-pack.mjs walk/hero.json
```

The script sits next to this SKILL.md and needs only Node 18 or later. A copy
of the skill that carries SKILL.md alone can fetch it from
`https://raw.githubusercontent.com/nirholas/three.ws/main/.agents/skills/make-a-2d-sprite-pack/check-sprite-pack.mjs`.

It reports and fails on: image size not matching `meta.size`; a frame outside
the image, overlapping another, or not `meta.frameSize`; a grid where
`width != columns x step` or `height != rows x step`; a fully transparent
frame; a moving animation whose frames are all identical or contain a frozen
duplicate. It warns when opaque pixels touch a cell edge (a clipped sprite)
and when the lowest opaque row, the foot contact, drifts across an
animation's frames.

Never silently pad or crop a grid that does not measure correctly: re-render
it. Then check by eye, which the script cannot do:

- play each direction at native size and magnified, on a checkerboard, and
  look for popping, foot sliding and a loop seam;
- confirm the facing order matches what the game expects;
- for pixel art, render at the logical size and scale up with nearest
  neighbour in the engine (Phaser `pixelArt: true`, the PixiJS nearest
  scale mode), never with smoothing.

## Load it in the engine

Phaser 3:

```js
this.load.atlas('hero-walk', 'hero.png', 'hero.json');
// after load:
this.anims.create({ key: 'walk-S', frames: this.anims.generateFrameNames('hero-walk', { prefix: 'S_', start: 0, end: 7, zeroPad: 2 }), frameRate: 12, repeat: -1 });
```

PixiJS (v7 and later):

```js
const sheet = await PIXI.Assets.load('hero.json');
const walkS = new PIXI.AnimatedSprite(sheet.animations.S);
walkS.animationSpeed = 12 / 60;
walkS.play();
```

Say plainly which engines you actually loaded the pack in and which you did
not.

## Output

Deliver, per state: the zip (PNG and JSON), the checker output, and a
manifest with the contract, FPS, loop, source GLB URL and clip name. Name any
check you could not run. A plausible-looking sheet with no measured checks
does not pass.
