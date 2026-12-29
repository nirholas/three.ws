# 3D Asset Pipeline — FBX, GLB, and JSON

This is the canonical reference for how three.ws moves a 3D character or motion from a source file all the way to something the site renders and animates in the browser. It explains the **three formats we work with** — FBX, GLB, and the three.js clip **JSON** — what each one is for, how they convert into each other, what the platform does today, and what you can do with the pipeline.

If you just want to add one animation or upload one avatar, the task guides are shorter:

- [docs/animations.md](animations.md) — the animation registry, runtime loading, and agent slots.
- [docs/avatar-creation.md](avatar-creation.md) — the three ways to create an avatar (photo, builder, upload).
- [docs/tutorials/upload-custom-glb.md](tutorials/upload-custom-glb.md) — Mixamo → GLB, validation, and the common failure modes.

This document is the *why and how* underneath all of those.

---

## The three formats at a glance

| Format | What it is | Carries | Role in three.ws |
|---|---|---|---|
| **FBX** | Autodesk's interchange format (binary or ASCII) | Mesh, skeleton, skin weights, animation, materials/textures | **Source only.** What you download from Mixamo or export from a DCC tool. Never loaded in the browser. |
| **GLB** | Binary glTF 2.0 — a single self-contained file | Geometry + skeleton + skin + textures + (optional) animation | **The runtime model format.** Every avatar the site renders is a GLB. |
| **clip JSON** | A serialized `THREE.AnimationClip` (`AnimationClip.toJSON()`) | **Motion only** — keyframe tracks, no geometry | **The runtime motion format.** Reusable clips that play on any supported humanoid rig via retargeting. |

The mental model: **GLB is the body, JSON is the motion, FBX is where both come from.** A GLB can hold its own baked-in animation, but the platform's shared library of gestures and dances is stored as format-light clip JSON so one clip can drive every humanoid avatar.

---

## How they relate — the data flow

```
                    ┌─────────────────────── SOURCE ───────────────────────┐
                    │                                                       │
                  FBX file  (Mixamo / Blender / Maya export)                │
                    │                                                       │
        ┌───────────┴───────────┐                                          │
        │                       │                                          │
   full character          motion only                                     │
        │                       │                                          │
        ▼                       ▼                                          │
  FBX2glTF                FBXLoader → retarget →                           │
        │                 AnimationClip.toJSON                             │
        │                       │                                          │
        ▼                       ▼                                          │
   ┌─────────┐           ┌──────────────┐                                  │
   │  .glb   │           │  clips/*.json │  + manifest.json entry          │
   │ avatar  │           │  (canonical)  │                                  │
   └────┬────┘           └───────┬───────┘                                 │
        │                        │                                         │
   optimize                      │                                         │
   (geometry + WebP)             │                                         │
        │                        │                                         │
        └────────── RUNTIME (browser) ──────────┐                          │
                    │                            │                          │
              GLTFLoader loads GLB         fetch + AnimationClip.parse      │
                    │                            │                          │
        glb-canonicalize (rename bones)   animation-retarget (to this rig) │
                    │                            │                          │
                    └────────► AnimationMixer ◄──┘                          │
                                    │                                       │
                          GLTFExporter ── bake clip onto rig ──► animated .glb
```

Two distinct conversions come off the same FBX, and which one you want depends on your goal:

- **You have a character** (mesh + rig, maybe with one baked animation) and want to *display* it → convert to a **GLB** with FBX2glTF.
- **You have a motion** (an animation clip) and want it in the shared library so *any* avatar can play it → bake it to **clip JSON**.

---

## What we do today

### FBX → GLB: a character or avatar

Converts a skinned, animated FBX into a single GLB. Backed by **FBX2glTF** (Meta's converter; a prebuilt binary ships with the `fbx2gltf` npm package). It preserves the skeleton, skin weights, animation clips, and textures in one pass.

Why FBX2glTF and not the alternatives:

- **`trimesh`** (Python) has no FBX loader, and it *drops the skeleton and animation* of the formats it does read.
- A **headless three.js `GLTFExporter`** round-trip stalls in Node on FBX materials (no canvas to rasterize textures).

After converting, always optimize before shipping (see [GLB optimization](#glb-optimization)). A raw Mixamo avatar is often 50+ MB, most of it textures.

### FBX → clip JSON: a reusable animation

This is how a motion enters the **shared animation library** that every agent and avatar draws from. The source clip (FBX or GLB) is **retargeted** to the canonical three.ws skeleton, checked, and written as one JSON clip per motion.

**Why pre-bake to JSON instead of shipping FBX or GLB clips?**

- On-chain agents must animate without runtime retargeting fragility.
- Browser cold-loads should never re-parse FBX or guess bone names.
- Build-time validation means clips that *don't* survive retargeting are dropped here, loudly, instead of silently breaking in production. The build requires >60% bone-match coverage.

### GLB optimization

Use lossless geometry passes (`dedup`, `prune`, `weld`, `resample` in [glTF-Transform](https://gltf-transform.dev)) plus a WebP texture re-encode. Keep the output within the **standard glTF 2.0 feature set** (no Draco or meshopt compression) if it must load in a plain `GLTFLoader` without wiring a decoder.

### The format reference

**Clip JSON** is a `THREE.AnimationClip` serialized with `.toJSON()`:

```jsonc
{
  "name": "angry",
  "duration": 19.16,
  "blendMode": 2500,           // THREE.NormalAnimationBlendMode
  "uuid": "…",
  "userData": {},
  "tracks": [
    { "name": "Hips.position", "type": "vector",     "times": [...], "values": [...] },
    { "name": "Hips.quaternion", "type": "quaternion", "times": [...], "values": [...] }
    // …one quaternion track per canonical bone, plus the single Hips position
    // track: 52 + 1 = 53 tracks for a full clip
  ]
}
```

Track names are **canonical bone names** (`Hips`, `Spine`, `LeftArm`, …) so the same clip retargets onto any rig at runtime.

Every number in a written clip is serialized to **7 significant digits**,
which is lossless for float32 keyframes and about half the bytes of
double-precision output. Regenerating a clip any other way doubles its size for
no visible difference.

**manifest.json** ([live copy](https://three.ws/animations/manifest.json)) maps each clip to a name, label and URL:

```json
{ "name": "idle", "url": "/animations/clips/idle.json", "label": "Idle", "icon": "🧍", "loop": true, "duration": 15.8 }
```

**The canonical skeleton** is the 52-bone humanoid set exported as `CANONICAL_BONES` from [`@three-ws/retarget`](../packages/retarget/README.md): the torso chain (`Hips → Spine → Spine1 → Spine2 → Neck → Head`), both arms (`Shoulder → Arm → ForeArm → Hand`) with full finger chains, and both legs (`UpLeg → Leg → Foot → ToeBase`). Every clip is retargeted against a reference rig with this skeleton.

---

## How the runtime uses all three

The build pipeline produces GLB + JSON; the browser stitches them back together. The normalize, load and retarget steps are open source in [`@three-ws/retarget`](../packages/retarget/README.md).

| Stage | Module | What it does |
|---|---|---|
| Load a GLB | the page's viewer | `GLTFLoader` (with DRACO/KTX2/meshopt support) loads the model and frames the camera in front of the rig's face. |
| Normalize an uploaded rig | `canonicalizeGLBBones` | Rewrites bone names in the GLB JSON chunk to canonical form (see [the supported conventions](#supported-rig-conventions) below), folds the Mixamo +90°X armature rotation into children, repacks the GLB. |
| Load a clip | `AnimationManager` | Fetches clip JSON, parses it through `parseClipJSON` (which accepts `userData` as an object or a string, because community clips are stored with an object and bare `AnimationClip.parse` rejects it), drives playback through a `THREE.AnimationMixer` with crossfades (0.35s default), one-shot + settle, and a "fallen pose" safety guard. |
| Retarget a clip to the loaded rig | `retargetClipToObject` | Renames canonical tracks to the rig's actual bone names, applies per-bone bind-pose correction (`C = targetRest · sourceRest⁻¹`), rescales hip translation by height ratio (left unscaled when the clip's hip offset is mostly horizontal, since that is no height to measure from), drops the clip if both overall and body (fingers excluded) coverage are below 50%. |
| The pose/animation studio | [three.ws/pose](https://three.ws/pose) | Gallery of preset clips, live preview on the loaded rig, text-to-motion generation, trim, loop-blend and loop controls, **save to library** (`POST /api/animations/clips`, stored in the canonical pre-retarget form so it plays on any rig), and **export animated GLB**. |
| Export an animated GLB | `GLTFExporter` | Bakes a retargeted clip onto the current rig and downloads `<rig>-<clip>.glb` — closing the loop back to a self-contained GLB. |

Validation gates worth knowing: a rig needs **≥8 canonical bones** to be playable, a retarget must map **≥50%** of a clip's tracks to land, and a hips tilt past **45°** off vertical rejects the retarget and falls back to the bind pose (catches genuinely broken rigs without tripping on dance poses).

---

## Supported rig conventions

There is **no rig allowlist**. [`@three-ws/retarget`](../packages/retarget/README.md) maps bone names from every convention below onto the canonical set, so any humanoid GLB using one of them drives the whole clip library — idle, walk, legs included — the moment it is uploaded.

| Family | Example bone names |
|---|---|
| Mixamo | `mixamorig:LeftArm`, `mixamorig1:Spine`, `mixamorigHead` |
| Blender / Armature | `Armature_Hips`, `Armature/LeftLeg` |
| Rigify | `DEF-forearm.L`, `ORG-Hips`, `MCH-RightLeg` |
| MakeHuman / Blender `.L`/`.R` | `upperarm.L`, `UpperLeg.R`, `shin.L`, `Index2.L` |
| Unreal mannequin | `pelvis`, `clavicle_l`, `upperarm_l`, `thigh_l`, `calf_l`, `ball_l` |
| VRM 0.x / VRoid | `J_Bip_C_Hips`, `J_Bip_L_UpperArm`, `J_Bip_L_Little1` |
| VRM 1.0 | `leftUpperArm`, `rightLowerLeg`, `upperChest`, `leftToes` |
| MikuMikuDance (PMX/PMD) | `センター`, `上半身`, `首`, `左腕`, `左ひじ`, `左ひざ` (Japanese names, `左`/`右` side prefix) |
| UniGLTF / VRM converter | `5.joint_HipMaster`, `10.!joint_LeftToe` |
| Daz3D / Genesis | `hip`, `abdomen`, `lShldr`, `lThigh`, `lShin`, `lCollar` |
| Reallusion CC3 / CC4 | `CC_Base_Hip`, `CC_Base_Spine01`, `CC_Base_L_Upperarm`, `CC_Base_NeckTwist01` |
| Apple Reality Composer / ARKit-to-USD | `hips_joint`, `left_arm_joint`, `left_upLeg_joint` (trailing `_joint` stripped; `root_joint` stays unmapped, it is a transform above the skeleton) |
| Kinect v2 / Azure Kinect body tracking | `SpineBase`, `SpineMid`, `SpineShoulder`, `ShoulderLeft`, `KneeRight`, `FootLeft` (side word last) |
| MediaPipe Pose | `left_hip`, `left_knee`, `left_heel`, `left_foot_index` (landmark joints) |
| 3ds Max Biped | `Bip01 Pelvis`, `Bip001 L UpperArm`, `Bip01 L Calf` |
| CharacterStudio | `CH_Hips`, `CH_LeftUpLeg` |
| Autodesk HumanIK / Maya / MotionBuilder | `Character1:Hips`, `subject:LeftArm`, `char:ns:Hips`, plus the colonless `Character1Hips` three.js produces on load and the `Character1_LeftArm` spelling some exporters write |
| Advanced Skeleton (Maya) | `Root_M`, `Spine1_M`, `Chest_M`, `Scapula_R`, `IndexFinger1_R` |
| Sketchfab / Maya `j_` exports | `j_pelvis`, `j_L_hip`, `j_L_knee`, `j_spine_0` |
| SMPL / SMPL-X (research, mocap) | `left_hip`, `left_knee`, `left_ankle`, `left_elbow`, `left_collar` |
| Roblox R15 / R6 | `LowerTorso`, `UpperTorso`, `LeftUpperArm`, `Left Arm` |
| Second Life / OpenSim | `mPelvis`, `mChest`, `mCollarLeft`, `mShoulderLeft`, `mKneeRight` |
| Auto-Rig Pro (Blender) deform skeleton | `root.x` (pelvis, maps to `Hips`), `spine_01.x`, `neck.x`, `head.x`, `arm_stretch.l`, `thigh_stretch.r`, `toes_01.l`, `c_index1.l` |
| Simple / generic rigs | `shoulderL`, `elbowL`, `wristL`, `hipL`, `kneeL`, `ankleL`, `chest` |
| snake / kebab / lowercase | `left_arm`, `Left-Arm`, `leftarm` |

Vendor prefixes (`mixamorig:`, `CC_Base_`, `Bip01 `, `j_`, Maya namespaces) and exporter de-dup suffixes (`_01`, `.001`) are stripped automatically and compose with everything above, so `CH_LeftLeg_03` and `DEF-upper_arm.L` both resolve.

**What deliberately does *not* map**, because mapping it would be worse than falling back:

- **Non-humanoid skeletons** (quadrupeds, prop rigs) — no safe correspondence exists.
- **End effectors and leaf tips** (`HeadTop_End`, `LeftToe_End`, `LeftHandIndex4`) — the clip library drives no such bone.
- **Metacarpals** (`Palm1.L`) — the canonical set has no metacarpal.
- **MMD IK targets and twist bones** (`左足ＩＫ`, `左つま先ＩＫ`, `左腕捩`, `左手捩`). MMD drives the leg chain from the IK target, so binding a clip to it would fight the chain it solves, and the twist bones are secondary deformers that tear the mesh when rotated as a limb.
- **Constraint-driven control rigs** (the Auto-Rig-Pro `cwf_` + `def_` + tracker families). Their deform bones are *leaves* hanging off tracker nodes. `def_arm_1.R` is not a child of `def_arm_0.R`, and glTF has no constraint system, so the Copy-Rotation/Damped-Track constraints that made the rig work in Blender are dropped at export. Rotating a mapped `def_` bone would move its own skin while the next segment stayed put, tearing the limb apart. These fall back to the default rig; the remedy is re-rigging through [workers/rig](../workers/rig/README.md), not name mapping. (Auto-Rig Pro's own `.x` / `_stretch` deform skeleton is a different layout and does map, see the table above. Its `*_twist` bones and `c_<finger>1_base` metacarpals stay unmapped.)

---

## What we can do — capabilities

The same FBX/GLB/JSON plumbing is the foundation for the platform's generative 3D features. You don't need an FBX to start; you can generate the whole chain.

**Generate a 3D model from nothing:**

| Capability | Entry point | Output |
|---|---|---|
| Text → 3D (free) | `forge_free` MCP tool · [Forge](https://three.ws/forge) | Textured draft GLB |
| Text/image → 3D | `mesh_forge` MCP tool | Textured GLB via a Granite-directed FLUX + reconstruction chain |
| Text → avatar | `text_to_avatar` MCP tool | A humanoid avatar GLB |

**Make it move:**

- **Auto-rig a static mesh**: the `rig_mesh` MCP tool (the Make-It-Animatable engine in [workers/rig](../workers/rig/README.md)) turns a rig-less GLB into an animation-ready one with a 52-bone Mixamo-convention skeleton and skin weights.
- **Retarget any humanoid rig** — drop in a Mixamo, Blender, Rigify, Unreal, or other standard humanoid GLB and the canonicalizer + retargeter let it play every library clip. No manual bone mapping.
- **Text → motion**: the pose studio generates brand-new clips from a text prompt (`/api/forge-motion`), not just presets. A prompt that is not a movement is refused before any charge.
- **Author by hand** — pose with FK/IK gizmos on the [three.ws/pose](https://three.ws/pose) timeline and export a JSON clip or an animated GLB.

**The full composition chain** — every arrow below is wired:

```
text/image ──► mesh_forge ──► static GLB ──► rig_mesh ──► rigged GLB
                                                              │
                                            load in /pose studio
                                                              │
                              play any library clip (retargeted at runtime)
                                                              │
                                       export animated GLB (GLTFExporter)
```

**Studios that consume the pipeline:**

- **Pose Studio** ([three.ws/pose](https://three.ws/pose)) — load an avatar, pose it, preview and generate motion, export animated GLB.
- **Scene Studio** ([three.ws/scene](https://three.ws/scene)) — import GLBs, compose scenes, edit materials/lights, export.

---

## Choosing the right tool

| You have… | You want… | Use |
|---|---|---|
| FBX character (mesh + rig) | A GLB to display on a page | FBX2glTF |
| FBX motion clip | A reusable library animation | retarget to the canonical skeleton → clip JSON |
| A heavy GLB (textures, 50 MB) | A web-ready GLB | geometry passes + WebP textures |
| FBX static prop (no rig) | A GLB prop | FBX2glTF |
| No file at all | A 3D model from a prompt | `forge_free` / `mesh_forge` → `rig_mesh` |
| A rig-less GLB | An animation-ready rig | `rig_mesh` MCP tool |

---

## Pitfalls

- **Don't ship raw converted GLBs.** A Mixamo character converts to 50+ MB; always optimize it first. The site streams these to every visitor.
- **`trimesh` silently drops rigs.** It is for static geometry only. For anything animated, use FBX2glTF.
- **Draco/meshopt need a decoder.** A bare `GLTFLoader` cannot load compressed output; WebP textures do the heavy lifting without one.
- **Bone names matter.** A non-humanoid or oddly-named rig may fall below the 8-bone / 50%-coverage thresholds and refuse to animate. The canonicalizer handles the common conventions; truly custom skeletons need their bones renamed to the canonical set first.
