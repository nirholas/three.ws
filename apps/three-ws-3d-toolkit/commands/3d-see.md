---
name: 3d-see
description: Render a 3D model (GLB, glTF, OBJ, STL, PLY) from six angles and describe what it looks like.
argument-hint: <model path or https URL>
---

Look at a 3D model. The arguments, if any: $ARGUMENTS

1. If no model was given, find candidate model files in the workspace (`*.glb`, `*.gltf`, `*.obj`, `*.stl`, `*.ply`) and ask which one, or use the only one.
2. Call the `render_model` tool with that model (default six views). For an STL from CAD, pass `source_units: "mm"` and `source_up: "z"` if it renders huge or lying down.
3. Look at the images and describe the model: what it is, whether it is upright, whether textures loaded, anything that looks broken.
4. Call `inspect_model` and report the key facts in one short paragraph: size in meters, triangles, materials, textures, animations, and every warning.
