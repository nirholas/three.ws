---
name: 3d-performance-budgets
description: Concrete performance budgets for 3D models on mobile web, desktop web, Apple AR Quick Look, Google Scene Viewer and Meta Quest VR, with sources, GPU memory math, and how to check and fix a model with check_budget and optimize_model.
---

# 3D performance budgets

Run `check_budget` with the platform name to compare a model with these numbers; it lists exactly what is over and how to fix it. `optimize_model` brings most models under budget.

## Numbers

| Platform | Triangles | File size | Draw calls | Textures | Other |
|---|---|---|---|---|---|
| `ar-scene-viewer` (Google, Android AR) | 100,000 (30k to 50k ideal) | 10 MB recommended, 15 MB maximum | not specified | 2048 px max | 10 materials, 254 bones, 4 weights/vertex, 1 UV set, no morph targets, no vertex colors, only the first animation plays |
| `ar-quick-look` (Apple, iOS AR) | 100,000 polygons | ~10 MB practical | not specified | one set of 2048² textures | 10 s of animation |
| `vr-quest` (Meta Quest 2, whole scene per frame) | 750,000 | not specified | 100 | 2048 px | Quest 3: 1.5M triangles, 200 draw calls |
| `mobile-web` (toolkit default) | 100,000 | 5 MB | 50 | 2048 px (1024 preferred) | 64 MB texture GPU memory, 128 joints |
| `desktop-web` (toolkit default) | 1,000,000 | 25 MB | 300 | 4096 px | 256 MB texture GPU memory |

Sources:
- Scene Viewer: Google, "Scene Viewer: 3D model requirements", https://developers.google.com/ar/develop/scene-viewer#3d_model_requirements
- Quick Look: Apple, WWDC 2018 session 603 "Integrating Apps and Content with AR Quick Look" ("100K polygons, one set of 2048x2048 textures, 10 seconds of animation"), https://developer.apple.com/videos/play/wwdc2018/603/
- Quest: Meta, "Device-specific optimization (Quest 3 vs Quest 2)", https://developers.meta.com/vr/resources/device-optimization-comparison/
- Mobile and desktop web have no official budget. The toolkit defaults use Scene Viewer as the mobile baseline and size desktop for an integrated laptop GPU at 60 fps with one model in view. Treat them as starting points and measure on your target devices.

These are budgets for one hero model (Quest: the whole scene). Divide by the number of models on screen.

## GPU memory, not file size, is what crashes phones

A texture uploads uncompressed: width × height × 4 bytes, plus a third more for mipmaps.

| Texture | On disk (WebP/JPEG) | GPU memory |
|---|---|---|
| 1024² | ~0.2 to 0.5 MB | 5.3 MB |
| 2048² | ~0.5 to 2 MB | 21 MB |
| 4096² | ~2 to 8 MB | 85 MB |

A model with five 4096² PBR maps needs over 400 MB of GPU memory however small its file is. KTX2/Basis textures stay compressed on the GPU (about 1 byte per pixel), 4 to 8 times less.

## Draw calls

three.js issues at least one draw call per mesh primitive per frame (more with shadows and transparency). Mobile GPUs handle tens, not hundreds. Merge meshes that share a material (`optimize_model` presets `mobile`/`ar` join them), cut the number of materials, and use instancing for repeated objects.

## Workflow

1. `check_budget` on the model for each platform you ship to.
2. `optimize_model` with the matching preset (`web`, `mobile`, `ar`). It proves the result looks the same (SSIM per view) or refuses to write it.
3. `check_budget` again on the output.
4. `screenshot_scene` on the real page: `renderer.info` shows the draw calls and triangles actually rendered.
