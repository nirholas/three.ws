---
name: 3d-for-game-teams
description: "Use when a game team wants props or characters from three.ws 3D Studio: polygon budgets, levels of detail, texture sizes, rigging, library motions, and importing into Unity, Unreal, Godot or three.js."
---

# 3D for game teams

## Budgets that work

| Asset | `poly_budget` (LOD0) | `texture_size` |
|---|---|---|
| Background prop | 1,500 to 3,000 | 512 |
| Gameplay prop | 3,000 to 8,000 | 1024 |
| Hero prop | 8,000 to 20,000 | 1024 or 2048 |
| Mobile character | 5,000 to 12,000 | 1024 |
| PC or console character | 15,000 to 50,000 | 2048 |

`make_game_ready` makes LOD0 at the budget and LOD1 and LOD2 at 50% and 25% of it, keeps textures, materials and any skeleton, and returns before and after triangle counts and file sizes. A model already under budget comes back unchanged and is marked so.

## Characters

1. `create_model` with a character prompt: say "full body, standing, arms slightly away from the body" for the cleanest rig.
2. `rig_and_animate` with `glb_url` and a `motion` (idle, walk, jog, wave, nod, point, think, celebrate, dance, bow, and about 100 more). A model that already has a humanoid skeleton is animated directly. If rigging is offline, say so and offer an already-rigged base character instead.
3. `make_game_ready` on the animated result keeps the skeleton and the animation.

## Importing

- Unity: install glTFast (`com.unity.cloud.gltfast`, Package Manager > Add package by name), drag the .glb files into Assets (each becomes a prefab), add a LOD Group and assign LOD0 to LOD2.
- Unreal Engine 5: drag LOD0 into the Content Browser (Interchange glTF importer), then Static Mesh Editor > Details > LOD Settings > LOD Import > Import LOD Level 1, then Level 2.
- Godot 4: copy the .glb files into the project; glTF imports natively and Godot also generates its own LODs by default. For the supplied LODs, use visibility ranges.
- three.js: `GLTFLoader` from `three/addons/loaders/GLTFLoader.js`, then a `THREE.LOD` with `addLevel(lod0, 0)`, `addLevel(lod1, 15)`, `addLevel(lod2, 40)`.

## Style consistency

Restyle a set of props the same way (`restyle_model` with `low_poly`, `toon` or `clay`) so they read as one game. Keep the prompt pattern the same across a set: "<object>, stylized, hand-painted look, game prop".
