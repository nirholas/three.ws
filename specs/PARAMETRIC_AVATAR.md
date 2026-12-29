# Parametric Avatar v1

**Status:** live. Base body, morph library, skeleton proportions and free sculpt all ship. Conforming assets ship as `garments` with morph conform; identity capture into parameters and texture layers (`appearance.layers`) ship too (see `AVATAR_PARAMETERS.md`). Animation identity ships: see `specs/AVATAR_PARAMETERS.md`.

This spec describes the **base body and the editing pipeline over it**: what `parametric-base-v1` is, what a consumer is allowed to assume about it, and which of its capabilities every downstream surface must honour. The serialized record that describes one avatar built on it is [`AVATAR_PARAMETERS.md`](./AVATAR_PARAMETERS.md); the two are read together.

## The architectural decision

**One canonical parametric body. Everything else is a parameter over it.**

Shape is morph targets. Build is skeleton parameters. Anything neither can express is free-sculpt vertex deltas. Garments and hair are conforming attachments that inherit the same skinning. Identity capture (a selfie, a text prompt) is a solver whose *output* is a parameter vector, not a mesh.

Fixed topology is what makes all of that tractable. Because every avatar on this base has the same vertex ordering, the same UVs and the same 52-bone skeleton, a delta recorded on one body is meaningful on another, a garment fitted once fits every variant, and the whole pre-baked animation library retargets by construction.

## `parametric-base-v1`

| Property | Value |
|---|---|
| Asset | [`parametric-base.glb`](https://three.ws/avatars/parametric-base.glb) |
| Source data | CC0 MakeHuman / MPFB2 |
| Skeleton | 52 joints, `mixamorig:*`, Y-up metres, feet on the floor, facing +Z |
| Submeshes | `Body`, `Eyes`, `Teeth`, `Tongue`, one primitive each |
| Body topology | 14517 vertices, 26756 triangles |
| Morph sliders | 306, all sparse glTF morph targets |
| Hips rest height | 0.912 m |

The bone names map to a canonical set, which is what makes every three.ws animation clip play on this rig with no per-rig authoring.

### Selecting it

Avatar Studio at `/create/studio?base=parametric`. Any surface that loads the GLB directly gets the same body; there is nothing else to opt into.

### Morph inventory

The sculpt panel renders one slider per morph target the loaded GLB exposes, so **the base defines the editor**. Adding a slider needs a rebake and no UI change. Current grouping:

| Group | Sliders | Group | Sliders |
|---|---|---|---|
| Eyes | 42 | Neck | 10 |
| Nose | 36 | Torso | 22 |
| Mouth | 35 | Hips & Midsection | 17 |
| Ears | 32 | Arms | 15 |
| Head Shape | 27 | Legs | 22 |
| Cheeks | 16 | Body | 12 |
| Jaw | 14 | Brows | 6 |

Naming rules, because the group a slider lands in is derived from its name and nothing else:

- Face regions keep **per-side** sliders (`earTriangleLeft` / `earTriangleRight`). Facial asymmetry is an identity feature, and the panel's mirror lock already collapses a pair to one control for users who do not want it.
- Limbs use **one symmetric slider** driving both sides (`armsUpperWider`). A one-armed width edit reads as a defect, not a look.
- A `decr` / `incr` source pair becomes two `0..1` sliders, because the panel has no negative range.
- Every name MUST match one category regex, so that no slider falls into the "Other" drawer.

### The VRAM budget (the real ceiling on slider count)

three.js uploads morph targets as an RGBA32F `DataArrayTexture` with **one dense layer per target**, allocated whether a slider sits at zero or not (`node_modules/three/src/renderers/webgl/WebGLMorphtargets.js`). The cost is therefore `targets x vertices x 16 bytes`, and it is paid by every viewer of every avatar built on this base, not only by the editor.

Sparse glTF accessors keep the *download* small (306 sliders cost 6.5 MB on disk, up from 4.1 MB at 122) and do nothing at all for VRAM. At 306 targets the base needs **68.0 MB**. The baker enforces a **96 MB** ceiling and a 12 MB file ceiling, and fails the bake rather than shipping past them.

The budget binds the editor and the base, not served avatars: the server bake folds the identity sliders into `POSITION`, so a served Parametric avatar spends 0 MB of morph VRAM on them. Growing well past 306 sliders is therefore a base-size and editor question, not a viewer question.

## Editing pipeline

Three parameter classes, in the order they are applied. Each is independent: changing one never invalidates another.

### 1. Morphs (shape)

`appearance.morphs`, `{ name: weight }`. Applied to `morphTargetInfluences` in the browser and to node weights in the bake. Full contract in [`AVATAR_PARAMETERS.md`](./AVATAR_PARAMETERS.md#morphs-shape).

### 2. Proportions (build)

`appearance.proportions`, `{ id: ratio }` around 1.0. A morph cannot lengthen a limb (its deltas are fixed in bind space, so the skin tears off the bone that drives it), so length, width and stature rewrite the rest `position` / `scale` of canonical bones instead.

The browser preview and the server bake run the identical solver and produce bit-comparable bone locals on the real base. Invariants (rotations never written, feet stay grounded, root motion re-measured) are specified in [`AVATAR_PARAMETERS.md`](./AVATAR_PARAMETERS.md#proportions-build).

**The server pass is what lands a build, on every path, including the one that looks like it does not need it.** Avatar Studio saves by exporting the live scene, which reads like proportions come along for free. They do not: `exportSceneGlb` calls `poseSkeletonsToBind` first so a clip caught mid-frame cannot be frozen into the file, and that resets every bone from the skin's inverse bind matrices, which a proportion edit deliberately never touches. The build is therefore absent from the exported GLB and is restored by the bake that follows the appearance PATCH. Same on `/avatars/:id/edit`, which never exports at all.

### 3. Free sculpt (everything else)

`appearance.sculpt`. A radius-and-falloff brush that pushes vertices along their own surface normal, recorded as **one extra morph target per mesh**, named `customSculpt`, pinned at weight 1.

Recording it as a morph target rather than editing `POSITION` is the load-bearing choice: the edit stays additive with every library slider, survives `GLTFExporter` with no special case, can be re-applied to the pristine base from the serialized document, and is reversible by clearing one target.

**Space.** Morph deltas live in bind space; the user is pointing at a skinned, morphed, proportion-edited body on screen. Every stroke builds the exact per-vertex bind-to-world map (`bindMatrixInverse x blended bone matrices x bindMatrix`, then the mesh world matrix), displaces in world space, and maps the result back through that map's inverse. The map is sampled once per drag, at pointer-down, so the host freezes clip playback and the procedural idle while the brush is on (`TalkScene.setRigPaused`, `IdleAnimation.getChannels`).

**Symmetry** mirrors the *brush*, not the vertices: the stroke is applied a second time at the point reflected across the avatar's own X = 0 plane, with the direction reflected too. Turning it off is what makes asymmetry reachable.

**Wire format:**

```json
{
  "version": 1,
  "meshes": {
    "Body": {
      "count": 812,
      "vertexCount": 14517,
      "scale": 3.1e-6,
      "indices": "<base64 Uint32Array[count], little-endian>",
      "deltas":  "<base64 Int16Array[count * 3], little-endian>"
    }
  }
}
```

| Field | Meaning |
|---|---|
| `version` | Document version. A reader MUST reject a version it does not know rather than guess. |
| `meshes` | Keyed by the three.js mesh name, which equals the glTF mesh name on this base. |
| `count` | Recorded vertices for this mesh. Capped at `SCULPT_MAX_VERTS` (20000). |
| `vertexCount` | The mesh's vertex count when the sculpt was recorded. A mismatch means a different topology and the entry MUST be skipped, never force-fitted. |
| `scale` | Metres per quantisation step. `delta_metres = int16 * scale`. |
| `indices` | Vertex indices into the mesh's `POSITION`, ascending. |
| `deltas` | `[dx, dy, dz]` per index, in bind space, clamped to `SCULPT_MAX_DISPLACEMENT` (0.12 m). |

Quantisation is int16 over the recorded peak, which resolves a 0.12 m range to under 4 micrometres: four orders of magnitude finer than anything a viewer can see, and it turns a megabyte of floats into tens of KB of JSON-safe text.

## Versioning

`base` in the appearance record names the body a document was authored against. **Nothing writes it yet** and it is listed as reserved in [`AVATAR_PARAMETERS.md`](./AVATAR_PARAMETERS.md#reserved), because one parametric base ships and a field with one possible value is noise. Until a second base exists, absence means `parametric-v1` for a document that carries `sculpt` or parametric morph names, and "whatever GLB this avatar points at" otherwise, which is the pre-parametric behaviour and stays supported. The rule below is what the field will mean when it lands.

- **Morph names are permanent.** Once a slider ships, its name is a public identifier: it is a key in stored records. Renaming one silently drops a user's edit. Add a new slider instead, and leave the old one baked.
- **Adding sliders is a minor change.** Consumers ignore names they do not have, so an older viewer loading a newer base is a body with fewer controls, never an error.
- **Changing topology is a major change** and mints a new base id. Vertex ordering is the contract free sculpt, garment fitting and skin-weight transfer all depend on; a body that renumbers its vertices is a different body. Existing avatars keep their old base.
- **The document versions are independent.** `sculpt.version` describes the delta encoding, not the body.

## What each consumer may ignore

Every consumer MUST **skip what it cannot apply and still render**, never fail the whole avatar. Beyond that:

| Consumer | MUST honour | MAY ignore |
|---|---|---|
| Avatar Studio / avatar editor | everything it offers a control for | nothing; an unrenderable field still round-trips untouched on save |
| Server bake | `morphs`, `proportions`, `sculpt`, `colors`, `hidden`, `outfit`, `accessories`, `garments` | `attachments` (never fetched server-side, applied at runtime) |
| Embeds / `<agent-3d>` | the baked GLB as served | the whole record; it consumes geometry, not parameters |
| External engines (Blender, Unreal, model-viewer) | the baked GLB | the record entirely |
| Identity solvers | the named slider set as their output space | any slider the base does not expose |

The rule behind the table: **the record is authoritative for editors, the baked GLB is authoritative for viewers.** A viewer must never need the parameter document to render correctly, and an editor must never need the baked GLB to reconstruct the parameters.

## Reserved

| Item | For |
|---|---|
| Identity-morph fold | Shipped. `bakeAndUploadAppearance` folds the weighted identity targets into `POSITION` after the final weights are set and before proportions, recomputes bind-pose normals (welding vertices that share position and normal, angle and area weighted) and removes the identity targets. ARKit, viseme and `customSculpt` targets stay. Served bakes carry the `-f<version>` key suffix. The editor never reads a served bake, so sliders stay live there. |
| `slots` | Delivered as `appearance.garments`. Worn skinned pieces follow identity morphs and free sculpt (nearest-triangle barycentric binding with a falloff), identically in the editor and the server bake. The `slots` key is retired. |
| `layers` | Delivered as `appearance.layers`: complexion, makeup, tattoo and decal layers composited deterministically over the canonical UVs. Age maps are not part of it. |

## Related

- [`AVATAR_PARAMETERS.md`](./AVATAR_PARAMETERS.md): the serialized appearance record.
- [`GARMENT_MANIFEST.md`](./GARMENT_MANIFEST.md): the wearables that conform to this body.
- [Avatar Studio](https://three.ws/docs/avatar-studio): the user-facing guide.
