# grok-build.directory

Prerequisites: the repo is public; `@three-ws/3d-toolkit` is on npm (the MCP config runs it with `npx`).

## Plugin (recommended: submit this one)

Go to https://grok-build.directory/plugins/new, sign in with GitHub or X, choose the **Auto** tab and paste:

```
https://github.com/nirholas/three-ws-3d-toolkit
```

The directory reads `.cursor-plugin/plugin.json` and fills in everything below. Check it matches; if you use the **Manual** tab instead, paste these values.

| Field | Value |
|---|---|
| Name | three.ws 3D Toolkit |
| Description | See and fix web 3D: render, inspect, validate and optimize glTF/GLB models with visual proof, write three.js, React Three Fiber and model-viewer embeds, and find out why a three.js canvas is blank. |
| Repository URL | https://github.com/nirholas/three-ws-3d-toolkit |
| Homepage URL | https://github.com/nirholas/three-ws-3d-toolkit |
| Keywords | three.ws, gltf, glb, three.js, react-three-fiber, model-viewer, webgl, gltf validator, glb optimizer, three.js blank canvas |
| Logo | `listings/assets/logo.png` (or let it read `assets/logo.svg` from the repo) |

Components it should detect: 1 MCP server (`threews`: `npx -y @three-ws/3d-toolkit@0.1.0`), 4 skills (`web-3d-debugging`, `gltf-asset-pipeline`, `threejs-r3f-best-practices`, `3d-performance-budgets`), 5 commands (`3d-see`, `3d-inspect`, `3d-optimize`, `3d-why-blank`, `3d-embed`).

Longer description, if the form offers a details field:

> Coding agents can't see 3D. This plugin gives them eyes and hands for web 3D. **See:** render any GLB, glTF, OBJ, STL or PLY to a contact sheet of six views (shaded, wireframe, normals or UV checker), or a turntable. **Understand:** scene graph, triangles, draw calls, materials, textures and their GPU memory, animations, skins, bounds, units and up axis, with warnings for tiny, huge or Z-up models. **Fix:** the official Khronos glTF validator with fix hints; glTF-Transform optimization (meshopt, WebP, resize, simplify) that renders before and after and refuses results that look different (SSIM per view). **Ship:** framed, working three.js, React Three Fiber or model-viewer code with the right decoders. **Debug:** `/3d-why-blank` screenshots your running dev server and runs over 25 checks (camera inside the model, no lights, near/far clipping, color space, missing textures, a dev server answering a .glb with index.html, CORS, WebGL errors) to tell you why the canvas is blank. Works offline, no account, Apache-2.0.

## MCP server (optional; probable duplicate flag)

Only if you want a separate listing for the hosted server, and accept that the directory's scan may flag it as a duplicate of the plugin. The hosted server is live (checked 2026-12-19: initialize answers in 0.35 s, `tools/list` returns 8 tools, landing page present), so it does not wait for npm; still submit it after the plugin listing above, so the plugin is the primary entry.

| Field | Value |
|---|---|
| Name | three.ws 3D Toolkit (hosted) |
| URL | https://3d-toolkit.three.ws/mcp |
| Description | Hosted MCP server of the three.ws 3D Toolkit: render, inspect, validate, optimize and compare glTF/GLB models by https URL, and generate three.js, React Three Fiber or model-viewer embed code. Same tools as the open-source plugin at https://github.com/nirholas/three-ws-3d-toolkit, without file access. |
| Logo | https://raw.githubusercontent.com/nirholas/three-ws-3d-toolkit/main/assets/logo.png |
| Website | https://github.com/nirholas/three-ws-3d-toolkit |
