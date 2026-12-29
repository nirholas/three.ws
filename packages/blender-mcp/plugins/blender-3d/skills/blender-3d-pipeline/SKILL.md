---
name: blender-3d-pipeline
description: Inspect, convert, optimize, render and script 3D files, or build a scene over many turns, with a local headless Blender through the blender MCP server. Use when a task involves a GLB, glTF, FBX, OBJ, STL, PLY, DAE, USD or .blend file, needs a quick preview image or a model generated from text, or means modelling something step by step with CC0 models, textures and HDRIs.
---

# Blender 3D pipeline

The plugin's `.mcp.json` launches `npx -y @three-ws/blender-mcp` (Node `^22.20.0 || >=24.5.0`). It drives the Blender 3.0+ already installed on this machine, with no GUI and no add-on. Blender is found on PATH and at the standard install locations, or set `BLENDER_PATH` to the executable.

## Tools

- `blender_info`: report the Blender executable, version, render engines and supported formats. Call it first if anything fails.
- `blender_scene_info` (`input`): objects, triangle and vertex counts, materials, bones, animations, a texture inventory with byte sizes, and bounds. Read-only.
- `blender_convert` (`input`, `output`, `apply_modifiers`, `scale`): change format; the output extension picks the format (.glb, .gltf, .fbx, .obj, .stl, .ply, .dae, .abc, .usd*, .x3d, .blend). Does not reduce size.
- `blender_optimize` (`input`, `output`, `max_triangles`, `max_texture_px`, `compress`): decimate to a triangle budget, shrink textures, purge unused data, compress with `meshopt` (default), `draco` or `none`. Returns before and after numbers.
- `blender_render` (`input`, `output`, `engine`, `samples`, `resolution`, `transparent`, `views`): a PNG preview returned inline so you can look at it. Adds a camera and light if the scene has none.
- `blender_run_python` (`code`, `input`, `output`, `apply_modifiers`): run bpy code. `bpy`, `math` and `Vector` are pre-imported; assign a JSON-serializable value to `result` to get it back.
- `blender_forge_import` (`prompt`, `image`, `image_url`, `output`, `tier`, `lane`, `backend`, `aspect_ratio`): generate a model through the Forge pipeline on three.ws and bring it into Blender. It needs `THREE_WS_API_KEY` in the server's env (a free three.ws account, key from three.ws/dashboard/api-keys); the default image lane costs nothing. Describe one subject per call.

## The live session

These tools share one scene that persists between calls (`BLENDER_MCP_SESSION`, a .blend the user can open in the Blender GUI). Use them to build something over several steps; use the `blender_*` tools to work on files.

- `get_addon_status`: first call; the session file, which libraries and generators are on, which engine `look` uses here.
- `get_scene_info` (`fields`: size, ground, topology, materials, weights; `query`; `root`): measure the scene.
- `execute_blender_code` (`code`): change the scene. A script that raises saves nothing, so the scene is left as it was. Export from the script when the asset is done.
- `look` (`views`, `shading`, `target`, `isolate`, `mode`): see the scene, 1 to 12 views tiled into one image. front/back/left/right/top/bottom are orthographic, for proportions.
- `search_assets` (`source`: three.ws or polyhaven, `query`, `asset_type`, `previews`) then `import_asset` (`source`, `id`, `target_size`, `location`, `apply_to`): CC0 models, PBR textures and HDRIs. Credit Poly Haven when you use their assets.
- `generate_3d` (`prompt` or `image`, `target_size`, `location`): a Forge model straight into the scene; needs `THREE_WS_API_KEY`. Search first.

Loop: change, `get_scene_info` to measure, `look` to check, repeat. Start over with `bpy.ops.wm.read_factory_settings(use_empty=True)`.

## Workflow for a heavy asset

1. `blender_scene_info` to see whether triangles or textures dominate.
2. `blender_optimize` with `max_triangles` and `max_texture_px` sized for the target (for example 50000 and 1024 for a web viewer).
3. `blender_render` the result with `views` greater than 1 to check a decimated or skinned mesh from several angles.

Input files are never modified; omit `output` and results land in the server workdir (`BLENDER_MCP_WORKDIR`).

## Example

User: "Make this chair.fbx small enough for a website."

1. `blender_scene_info` with `{"input": "chair.fbx"}`.
2. `blender_optimize` with `{"input": "chair.fbx", "output": "chair.glb", "max_triangles": 30000, "max_texture_px": 1024}`.
3. `blender_render` with `{"input": "chair.glb", "views": 3}` and report the before and after sizes.

## Environment

All optional: `BLENDER_PATH`, `BLENDER_MCP_TIMEOUT_MS`, `BLENDER_MCP_WORKDIR`, `BLENDER_MCP_SESSION`, `BLENDER_MCP_MAX_CONCURRENCY`, `POLYHAVEN_API`, `THREE_WS_BASE`, `THREE_WS_FORGE_PROVIDER_KEY` (only for the `geometry` lane). Set `BLENDER_MCP_ALLOW_PYTHON=0` to withdraw `blender_run_python` and `execute_blender_code`, which run arbitrary Python with this server's file permissions.
