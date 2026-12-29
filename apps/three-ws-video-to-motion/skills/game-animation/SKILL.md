---
name: game-animation
description: Bring motion from three.ws Video to Motion (animated GLB, animation-only GLB, BVH, seamless loops) into Unity, Unreal Engine, Godot, three.js or Blender. Use when the user wants to turn a video into a game animation or asks how to import the captured files into their engine.
argument-hint: "[engine] [file]"
license: Apache-2.0
metadata:
  author: three.ws
  short-description: Import captured motion into game engines
---

# Game animation from video

Use the `video-to-motion` MCP server (three.ws Video to Motion) to capture, then follow the engine section below.

## 1. Capture

1. `create_motion_from_video` with a direct https link to an MP4, MOV or WebM (or `create_upload_url` first for a
   local file). Best input: one person, whole body in view, steady camera, plain background, 5 to 10 s.
2. Call `get_motion_job` until `status` is `done`. Each call waits on the server (up to 25 s) and answers as soon as
   the job finishes, so call it again right away, with no pause. Show the `preview_url` and the `warnings`.
3. For idles, dances and cycles, call `make_loop` (in place by default; `in_place: false` keeps root motion).
4. To use the user's own character, call `retarget_motion` with `avatar_url` (a humanoid .glb or .vrm).

Files expire 24 hours after capture; download them into the project.

## 2. What the files are

| File | Contents |
|---|---|
| `character_glb` | Skinned character + one animation clip named `capture` (linear keys at the capture frame rate) |
| `animation_only_glb` | The standard skeleton (VRM humanoid bone names: `hips`, `spine`, `chest`, `upperChest`, `neck`, `head`, `leftShoulder`, `leftUpperArm`, `leftLowerArm`, `leftHand`, `leftUpperLeg`, `leftLowerLeg`, `leftFoot`, `leftToes`, and the `right…` set) with a tiny bone-proxy mesh so importers build an armature, plus the clip |
| `bvh` | Same skeleton and motion. Centimetres, Y up, T-pose rest, character faces +Z, root `hips` with position + `Zrotation Xrotation Yrotation`, all joints ZXY |
| `avatar_glb` | The user's own model with the clip added (from `retarget_motion`) |

All GLBs are glTF 2.0, metres, Y up, character facing +Z, rest pose T-pose. Root motion lives on the `hips`
translation. A loop's clip lasts exactly one cycle and its last key equals its first.

## 3. Unity 6

Unity has no built-in glTF or BVH importer.
- **Quick (Generic):** Package Manager > + > Install package by name > `com.unity.cloud.gltfast`. Drop the GLB
  into Assets. glTFast imports the clip as a Mecanim Generic clip (Loop Time on), but does not assign it: create an
  Animator Controller, add the clip as a state and put an Animator with that controller on the model. glTFast does
  not create an Avatar, so the clip cannot be used as a Humanoid clip.
- **Humanoid (retarget onto any Humanoid):** convert to FBX in Blender (section 7), import the FBX, then in the
  Inspector > Rig set Animation Type: Humanoid and Avatar Definition: Create From This Model; press Configure if a
  bone is unmapped. The clip then plays on any Humanoid avatar.

## 4. Unreal Engine 5

- Import `character_glb` with Content Browser > +Add > Import to… (the Interchange glTF importer). Keep Import
  Skeletal Meshes and Import Animations on.
- To use a clip on the UE Mannequin: right-click the Animation Sequence > Retarget Animation Assets, set Source
  Preview Mesh to our character and Target Preview Mesh to SKM_Manny/SKM_Quinn, leave Auto Generate Retargeter on, select the
  clip and click Export Animations. If the auto chains miss a bone, build IK Rigs + an IK Retargeter by hand and use
  Edit Retarget Pose > Auto Align.
- BVH is not imported by Unreal; convert to FBX in Blender first.

## 5. Godot 4

- Drop the `.glb` into the project; glTF is Godot's recommended format. Double-click it > Advanced Import Settings >
  select the Skeleton3D > Retarget > `bone_map` > New BoneMap > profile SkeletonProfileHumanoid. Godot's profile
  uses PascalCase names (`Hips`, `LeftUpperArm`) and also has slots for Root, jaw, eyes and 30 finger bones; our
  skeleton has the 22 body bones only. Godot fills the map by matching names automatically; check that every body
  slot is filled (assign any empty or red one by hand) and leave the face and finger slots empty.
- Turn on Rest Fixer options as needed and Bone Renamer (Unique Node) so clips are shared between models.
- Root motion: set `AnimationTree.root_motion_track` (or the AnimationMixer's) to the hips bone track and feed
  `get_root_motion_position()` (rotated into the character's frame and divided by delta) to the
  `CharacterBody3D` velocity. For in-place loops, leave it unset.
- BVH is not supported by Godot; use the GLB.

## 6. three.js

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const gltf = await new GLTFLoader().loadAsync('character.glb');
scene.add(gltf.scene);
const mixer = new THREE.AnimationMixer(gltf.scene);
mixer.clipAction(gltf.animations[0]).play();           // one clip per file

// BVH: single root (hips), centimetres. Scale a parent group, not the root bone: the hips position track
// sets the root bone's own position, so scaling the bone itself would leave root motion 100x too large.
const bvh = await new BVHLoader().loadAsync('motion.bvh');
const bvhRoot = new THREE.Group();
bvhRoot.scale.setScalar(0.01);
bvhRoot.add(bvh.skeleton.bones[0]);
scene.add(bvhRoot, new THREE.SkeletonHelper(bvh.skeleton.bones[0]));
const bvhMixer = new THREE.AnimationMixer(bvh.skeleton.bones[0]);
bvhMixer.clipAction(bvh.clip).play();

const timer = new THREE.Timer();                        // THREE.Clock is deprecated since r183
renderer.setAnimationLoop((t) => {
  timer.update(t);
  const dt = timer.getDelta();
  mixer.update(dt);
  bvhMixer.update(dt);
  renderer.render(scene, camera);
});
```
To put the clip on another three.js character, `SkeletonUtils.retargetClip(target, source, clip, { hip: 'hips', names })`,
where `target` is the other character's SkinnedMesh (it needs a `.skeleton`) and `names` maps target bone name to
source bone name; or use `retarget_motion` server-side, which also corrects A-pose binds and re-plants the feet.

## 7. Blender (free converter to FBX)

- File > Import > glTF 2.0 (.glb) for the GLBs, or File > Import > Motion Capture (.bvh) with Scale 0.01 for the BVH
  (it is in centimetres; Forward -Z, Up Y).
- File > Export > FBX (.fbx): keep Bake Animation on; tick Limit to > Selected Objects only if you want to export
  just the selected armature and mesh. Common practice for engines: Add Leaf
  Bones off.

## Limits to tell the user about

Single camera capture is approximate: occluded limbs are guessed, very fast spins can blur or flip, fingers are not
captured (hands follow the wrist), and only one person is captured per job (`person` picks who). Check the quality
`warnings` in `get_motion_job`.
