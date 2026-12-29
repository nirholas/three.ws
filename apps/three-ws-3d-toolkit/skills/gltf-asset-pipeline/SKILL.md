---
name: gltf-asset-pipeline
description: Get a 3D model from Blender, a CAD tool or a download to web-ready glTF - units, axes, textures, compression, LODs and licence checks (CC0, CC-BY attribution, no NC for commercial use), using the three.ws 3D Toolkit tools.
---

# From any 3D file to a web-ready GLB

Ship one self-contained `.glb` per model. Work through these steps in order; each names the tool to run.

## 1. Check what you have

- `inspect_model` on the file. It reports format, triangles, materials, textures (resolution and GPU memory), animations, skins, bounds, likely units and up axis, extensions, and missing files.
- `validate_model` (Khronos glTF-Validator). Fix every error before going on; warnings are usually safe.
- `render_model` to look at it from six angles.

## 2. Formats

- glTF 2.0 (`.glb`, or `.gltf` + `.bin` + textures) is the web format. `convert_model` packs a `.gltf` folder into one `.glb`.
- OBJ, STL and PLY: `convert_model` to GLB. STL from CAD is usually millimeters and Z-up: pass `source_units: "mm"` and `source_up: "z"`.
- FBX, USD, DAE and `.blend`: export glTF 2.0 from Blender (File > Export > glTF 2.0, format "glTF Binary"). The toolkit does not read FBX.

## 3. Units and axes

- glTF units are meters and +Y is up, by definition. A chair is about 1 m; a character about 1.7 m.
- If `inspect_model` says the model is huge or tiny, fix the scale in the exporter (Blender: apply scale with Ctrl+A before export) rather than scaling in code.
- If it says Z-up, re-export with "+Y Up" checked.
- Put the origin where the object meets the ground, so it sits on y = 0.

## 4. Textures

- Power-of-two sizes, at most 2048 px for most web objects, 1024 on mobile. One 4096² texture costs about 85 MB of GPU memory.
- Color textures (base color, emissive) are sRGB; data textures (normal, roughness/metalness, occlusion) are linear. glTF exporters handle this.
- WebP cuts file size 25 to 35% against PNG/JPEG at the same quality. KTX2 (Basis Universal) also cuts GPU memory 4 to 8x; it needs `toktx` from KTX-Software to create.

## 5. Compression and optimization

- `optimize_model` with preset `web` (meshopt geometry, WebP textures at 2048 or less, dedupe, prune, weld). Use `mobile` for phones (simplification, 1024 textures) and `ar` for Scene Viewer and Quick Look (plain PNG/JPEG, no geometry compression, at most 100k triangles).
- It renders before and after from the same cameras and refuses the result if any view's SSIM falls below the threshold, so you can trust the output. Keep the original file as your source of truth.
- meshopt and Draco need a decoder on the page. `generate_embed` includes the right ones.

## 6. LODs

- For models seen both near and far, make two or three levels (100%, 30%, 10% triangles) with `optimize_model` preset `custom` and `simplify_ratio`, and switch with `THREE.LOD` (or drei `<Detailed>`).
- Check each level with `compare_models` against the original.

## 7. Licence check (before you commit the file)

- Read the licence where you got the model. Also check `asset.copyright` and `asset.extras`: `inspect_model` shows the copyright and `generate_embed` copies it into the code.
- CC0: free for any use, no credit needed.
- CC-BY: free for any use, but you must credit the author visibly (name, licence, link). Put the credit in the UI or an attributions page.
- CC-BY-SA: share-alike; the model (and possibly derived assets) must stay under CC-BY-SA.
- Anything NC (non-commercial, e.g. CC-BY-NC): not for commercial products, including ad-supported sites. Replace it.
- Store-bought models: the store licence usually allows use in a product but not redistribution of the raw file; do not commit them to a public repo.

## 8. Before shipping

- `check_budget` against the platform (`mobile-web`, `desktop-web`, `ar-quick-look`, `ar-scene-viewer`, `vr-quest`).
- `generate_embed` for three.js, React Three Fiber or `<model-viewer>`.
- `screenshot_scene` on the page that shows it.
