---
name: 3d-inspect
description: Inspect and validate a 3D model - scene graph, triangles, materials, textures, GPU memory, animations, scale, up axis and Khronos validation.
argument-hint: <model path or https URL>
---

Inspect a 3D model. The arguments, if any: $ARGUMENTS

1. If no model was given, find model files in the workspace and pick the one the user is working on, or ask.
2. Call `inspect_model` on it.
3. If it is a `.glb` or `.gltf`, call `validate_model` too.
4. Report: what the model contains (one paragraph), every warning and validation error with its fix, and the single most useful next step (for example `/3d-optimize` if it is large, or a re-export if it is Z-up or in the wrong units).
