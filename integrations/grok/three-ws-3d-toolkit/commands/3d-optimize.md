---
name: 3d-optimize
description: Optimize a glTF/GLB for the web with visual proof that nothing changed - meshopt, WebP, resize, dedupe - and report before/after size.
argument-hint: <model path> [web|mobile|ar]
---

Optimize a 3D model for the web. The arguments, if any: $ARGUMENTS

1. Identify the model (first argument) and the preset (second argument: `web` by default, `mobile` for phones, `ar` for Scene Viewer / Quick Look). If no model was given, pick the largest `.glb` in the workspace and say so.
2. Call `check_budget` with the matching budget (`desktop-web` for web, `mobile-web`, or `ar-scene-viewer`) to show what is over.
3. Call `optimize_model` with the model and preset. It writes `<name>.<preset>.glb` next to the input and never overwrites the input.
4. Show the side-by-side proof image and report: size before and after, triangles, texture GPU memory, and the worst SSIM view.
5. If it was refused for a visual regression, explain which view changed and retry with a gentler setting (preset `web`, or `custom` with a higher `simplify_ratio`).
6. If the code loads this model, update the path to the new file and make sure the loader has the decoders it needs (`generate_embed` shows the right code).
