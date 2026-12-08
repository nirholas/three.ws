# Game-Ready export: one zip your engine opens

**Game-Ready** (on the result toolbar in [Forge](https://three.ws/forge) and
[Forge Studio](https://three.ws/forge-studio), and as the Game-ready node in
[Forge Workflows](./forge-workflows.md)) turns the model into a package a game
engine imports without fixing anything by hand. Pick the engine, and optionally
an asset name and a height in metres, then press **Export game-ready**.

What every package gets:

- **Pivot at the base.** The model is moved so it rests on the ground plane,
  centred, with its pivot at the bottom centre.
- **Real-world size.** Give a height (0.01 to 1000 metres; the longest side, for
  a flat model) and the model is scaled to it. Leave it empty to keep the
  generated size. The readme states the size either way.
- **The engine's axes and units.** See the presets below. The FBX that comes
  back from the converter is read again before it is packaged: its declared up
  axis, front axis and unit scale must match the preset, and its size must match
  the shaped model, or the package says so.
- **Predictable names.** One folder, `<Name>_gameready_<engine>/` (lower snake
  case for Godot and glTF), named after the asset name you typed.
- **A readme.** `README.txt` lists every file and what it is, the import steps
  for that engine, and what was measured: size per axis, pivot, triangles per
  level of detail, the collision hull, materials, textures, rig and animations.

The engine presets (`api/_lib/gameready-presets.js`, the one module the page,
the workflow node and the packager all read):

- **Unity:** FBX, Y up, Z forward, real-world size (FBX unit scale 100, so 1 unit
  is 1 metre in Unity). Three levels of detail at 100%, 50% and 25% named
  `<Name>_LOD0` to `<Name>_LOD2` for a LOD Group, a convex `<Name>_Collider`
  mesh, and a metallic/smoothness map packed from a metal/roughness texture.
  Files: `<Name>.fbx`, `Textures/`.
- **Unreal:** FBX, Z up, front -Y, real-world size. One mesh, `SM_<Name>`,
  because Unreal builds its own levels of detail (or uses Nanite); convex
  collision named `UCX_SM_<Name>_00`, which Unreal imports as the collision
  primitive; an ORM packed map from a metal/roughness texture; textures named
  `T_<Name>_*`.
- **Godot:** GLB, Y up, Z forward, metres. One mesh (Godot builds levels of
  detail on import) with convex collision named `<name>-convcolonly`, which
  Godot's importer turns into a collision shape. Textures stay embedded.
- **glTF / web:** GLB, Y up, Z forward, metres. Three levels of detail as
  separate files (`<name>.glb`, `<name>_lod1.glb`, `<name>_lod2.glb`), no
  collision mesh, the glTF metal/roughness material.

The packages measured from a public Forge go-kart scaled to 1.2 m on 2026-12-08:
2.54 x 1.20 x 2.60 m with the pivot at the bottom centre, LOD triangles 25,710,
12,855 and 6,427, and a 158-triangle convex hull; the Unity zip holds
`GoKart.fbx` (or `GoKart.glb`, see below), `Textures/GoKart_BaseColor.png` and
`README.txt`.

**If the FBX cannot be made**, the package still holds a model: the engine GLB
with the same meshes, levels of detail and collider, and the readme says why and
how the engine reads it (glTFast for Unity, which imports the levels as sibling
objects you put in a LOD Group yourself; Interchange for Unreal 5.1 and later).
The panel shows that warning beside the download.

**Rigged or animated models.** Tick **Keep skeleton and animations** and the
skeleton, skin weights and clips are kept. The mesh keeps its original topology,
because rebuilding it would break the skin weights, so topology, poly budget
and texture size do not apply. The facts list shows the joint count and clips.

**What you download.** The zip comes first (**Download package**), then the FBX
on its own and the preview GLB (LOD0, what the viewer shows). The panel lists
the facts the server measured and any warnings.

**Availability.** The export needs the remesh worker (`GCP_REMESH_URL`). When the
catalog (`GET /api/forge?catalog=1`) reports `tools.remesh.available: false`,
the Game-Ready button is hidden rather than offered and then failing.

**API.** `POST /api/forge-gameready` with `{ mesh_url, engine, name?, height_m?,
preserve_rig?, topology?, poly_budget?, texture_size? }` (`engine` is `unity`,
`unreal`, `godot` or `gltf`; Unity by default) answers `202 { job_id }`; poll
`GET /api/forge-gameready?job=<id>`. While it runs, `stage` is `retopology`,
`packaging` or `fbx`. When it is done the answer carries `outputs.zip`
(`url`, `name`, `bytes`), `outputs.fbx` when one was made, `outputs.glb` (the
preview), and `package` (`engine`, `name`, `folder`, `main_file`, `files`,
`facts`, `warnings`, and `fbx_check` with the FBX's `up_axis`, `front_axis` and
`size_m`). It is a `$THREE` holder tool; others pay once per export ($0.10, quoted in
`$THREE`; see [hold-to-access](./hold-to-access.md)).

Tests: `tests/api/gameready-package.test.js` (shaping, each preset's axes,
names, collision and packing, the FBX check against real Blender exports),
`tests/api/gameready-presets.test.js`, `tests/api/forge-gameready.test.js`,
`tests/forge-gameready-package-ui.test.js` and
`tests/forge-workflows-gameready.test.js`.

See also: [Forge](./forge.md), [Forge Workflows](./forge-workflows.md), [the Forge pipeline](./forge-pipeline.md).
