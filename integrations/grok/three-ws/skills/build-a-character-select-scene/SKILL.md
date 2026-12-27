---
name: build-a-character-select-scene
description: Build an interactive Three.js character-select (roster) page from three.ws 3D characters, with rigged, animated, compressed GLBs on a reflective floor with a seamless PBR texture per character, a colour palette that themes the UI, and portrait cards. Use when the user wants a character selector, a roster or lineup screen, a "choose your fighter" page, a cast page for a game or brand, or several generated characters presented together in one 3D scene, for example "make a character select screen with five cyberpunk operatives", "a roster page for my game's heroes".
when_to_use: The deliverable is a web page that shows several 3D characters and lets the viewer switch between them. For one avatar on an existing site, use embed-three-ws-avatar. For the characters alone, use design-a-3d-character or create-3d-avatar. For 2D sprites of them, use make-a-2d-sprite-pack.
license: MIT
metadata:
  category: 3d/creative
  cross-platform-safe: "true"
  pack: three-ws-skills
---

# Build a character-select scene

End-to-end recipe for a polished roster page: for each character, a rigged and
animated GLB, an optional companion prop, a tileable floor texture, a
three-colour palette and a portrait card, all in one static page with a
Three.js scene.

Adapted from fal-ai-community/skills (MIT, © 2026 fal.ai): the pipeline shape,
the compression step and the scene techniques come from its `fal-regenerate-3d`
skill, which builds the same kind of page with fal's models. Here every asset
comes from three.ws's own 3D tools.

## Tools

These run on the three.ws 3D suite MCP server (`https://three.ws/mcp/3d`) with
a free account.

| Step | Tool | Output |
| --- | --- | --- |
| Character | `forge_avatar` | Rigged humanoid GLB from an anchor prompt or a reference image. |
| Motion names | `list_animations` | The motion library, with a loop flag per clip. |
| Motion | `apply_animation` | Up to 8 library motions retargeted onto the rig: clip JSON (reliable) or a baked GLB (best effort). |
| A custom motion | `text_to_animation` | A new motion from a sentence, retargeted the same way. |
| Companion | `forge_free` | A small static creature or prop GLB. |
| Floor | `generate_tileable_texture` | Seamless base colour and normal maps, a seam check, and measured roughness and metallic factors when `material_class` is set. |
| Keep the files | `save_avatar` | Copies a GLB into durable three.ws storage and returns an `avatar_id`. |
| Portrait card | `render_avatar_image` | A PNG with `scene: "portrait"` and a transparent background. |
| Check | `look_at_model`, `validate_model`, `optimize_model` | Renders to look at, Khronos validation, size and draw-call advice. |
| Collect a job | `check_job`, `generation_status` | For calls that answer with a job id. |

The suite caps generation jobs per account per hour (each tool's description
states the current cap), so a large roster is a batch: run characters in
groups and collect jobs instead of starting them again.

## Pipeline

1. **Cast the roster.** One shared style target for everyone (so they belong
   together), then one identity anchor per character, written as in
   `design-a-3d-character`. Pick each character's palette now: three hex
   colours, `c1` (primary), `c2` (accent), `c3` (dark).
2. **Generate each character** with `forge_avatar`
   (`{ "prompt": "<anchor>, neutral standing pose, arms slightly away from the body" }`)
   and check it with `look_at_model`. Reject drift and fused hands here, not
   after compression.
3. **Animate.** Call `list_animations`, then `apply_animation` with
   `{ "model_url": "<rigged glb>", "animations": ["idle", "<a signature motion>"], "format": "glb" }`.
   If the baked GLB does not come back, call it again with `"format": "clip"`
   and load the clip JSON next to the model (see the scene notes). For a
   motion the library lacks, `text_to_animation` with a sentence.
4. **Companion (optional).** `forge_free` with a small creature or prop in the
   character's palette, `tier: "draft"` unless detail matters.
5. **Floor.** `generate_tileable_texture` with the character's biome
   ("cracked neon-lit asphalt", "mossy temple flagstones"), `size: 1024`, and
   a `material_class` so it reports roughness and metallic factors.
6. **Save and card.** `save_avatar` each final GLB (provider URLs can expire;
   saved ones do not), then `render_avatar_image` with
   `{ "avatar_id": "<id>", "scene": "portrait", "size": 512 }` for the card.
7. **Compress locally** (next section), then `validate_model` and
   `look_at_model` on the compressed files before they go in the page.
8. **Build the page** (scene notes below). Bundle the GLBs, textures and
   portraits next to the HTML so it runs from any static host.

## Compression

Generated GLBs ship with large textures. Compress them with the open-source
glTF-Transform CLI, which keeps skins and animations intact:

```bash
npx @gltf-transform/cli optimize in.glb out.glb \
  --texture-compress webp --texture-size 1024 --compress draco
```

fal reports that this kind of pass (textures resized to 1024, WebP at quality
80, Draco geometry) typically cut its generated character GLBs by 95 to 96
percent, to roughly 400 to 800 KB each. Those are fal's figures for its
models; measure your own files before and after and report your numbers.

Do not run a mesh decimation such as `remesh_model` on a character after it
is rigged: simplifying regenerates the mesh and loses the skin. If the
triangle count is the problem, decimate the unrigged mesh first, then rig it
(`rig-a-model`). A Draco-compressed GLB needs `DRACOLoader` in the page.

## Scene notes

- **Floor disc.** A `PlaneGeometry(7, 7, 220, 220)` with the tileable maps on
  a `MeshStandardMaterial`, cut into a disc by an `alphaMap` (a canvas radial
  gradient, white centre to black edge) with `transparent: true`. The high
  tessellation is what lets a `displacementMap` (the base colour works as a
  height source) actually move vertices. Set `wrapS`/`wrapT` to
  `RepeatWrapping` and a `repeat` of 3 or 4; the texture is seamless by
  construction.
- **Mirror reflection.** Clone the character root, set `scale.y = -1` and
  `position.y = root.position.y` (characters have their origin at the feet),
  use `side: BackSide`, `depthWrite: false`, `renderOrder: -1`, and let the
  floor's partial opacity (about 0.5) show it through. Play the same clip on
  the clone's own mixer so the reflection moves with the character.
- **Breathing companions.** Per frame,
  `scale.setScalar(base * (1 + Math.sin(t * 1.3) * 0.025))` plus a small
  vertical bob, mirrored on the reflection.
- **Palette.** `document.documentElement.style.setProperty('--c1', hex)` (and
  `--c2`, `--c3`) on selection; every UI element reads `var(--c1)` and friends,
  so one call re-themes the page.
- **Floor swap.** On selection, load the new character's maps, assign them,
  `dispose()` the old textures, and set the material `color` to white (the
  base colour map already carries the theme).
- **Transition.** Slide the old character out and the new one in, with a short
  CSS sweep or radial flash over the canvas.
- **Clip JSON.** When `apply_animation` returned clips instead of a baked GLB:
  `const clip = THREE.AnimationClip.parse(json); mixer.clipAction(clip).play();`.

A minimal loader:

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const draco = new DRACOLoader().setDecoderPath('./draco/'); // copy three's examples/jsm/libs/draco/ here
const loader = new GLTFLoader().setDRACOLoader(draco);

async function loadCharacter(url, scene) {
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  const mixer = new THREE.AnimationMixer(root);
  const idle = gltf.animations.find((a) => /idle/i.test(a.name)) || gltf.animations[0];
  if (idle) mixer.clipAction(idle).play();
  scene.add(root);
  return { root, mixer, clips: gltf.animations };
}
```

## Quality bar: reject when

- Characters do not share the style target and read as from different games.
- A character drifts from its anchor, or has fused hands or an unfinished back.
- A motion slides the feet or pops at the loop point.
- Compressed textures show visible banding or blur at the size the page shows
  them (raise `--texture-size` for that character).
- The page loads more than the user's budget; report total bytes.

## Output

Deliver the page folder (HTML, GLBs, textures, portraits), a manifest per
character (anchor, palette, every tool call and URL, `avatar_id`), the
before-and-after file sizes you measured, and any check you did not run.
Point the user at `embed-three-ws-avatar` if they would rather drop single
characters into an existing site with `<agent-3d>`.
