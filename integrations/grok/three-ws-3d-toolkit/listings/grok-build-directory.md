# grok-build.directory

Prerequisites (both met): the repo is public; `@three-ws/3d-toolkit@0.1.0` is on npm (the MCP config runs it with `npx`).

The form was checked against the site's source (`cursor/community-plugins`, `apps/cursor`). The submit page itself sits behind a Vercel browser check and a sign-in. Its only limits are Name at least 2 characters and Description at least 10. There is no maximum, no long-description field, and an uploaded logo can be up to 1 MB.

## Plugin (submit this one)

Go to https://grok-build.directory/plugins/new, sign in (GitHub, X or Google), choose the **Auto** tab and paste:

```
https://github.com/nirholas/three-ws-3d-toolkit
```

The directory reads `.cursor-plugin/plugin.json` (its first match among `.plugin/`, `.cursor-plugin/`, `.claude-plugin/`) and `.mcp.json`, `skills/*/SKILL.md` and `commands/*.md`, and fills in the values below. Check that they match. If you use the **Manual** tab instead, paste them.

| Field | Value |
|---|---|
| Name | three.ws 3D Toolkit |
| Description | See and fix web 3D: render, inspect, validate and optimize glTF/GLB models with visual proof, write three.js, React Three Fiber and model-viewer embeds, and find out why a three.js canvas is blank. |
| Repository URL | https://github.com/nirholas/three-ws-3d-toolkit |
| Homepage | https://github.com/nirholas/three-ws-3d-toolkit |
| Keywords | three.ws, three.ws 3d toolkit, gltf, glb, three.js, react-three-fiber, model-viewer, webgl, gltf validator, glb optimizer, three.js blank canvas, 3d |
| Logo | Auto uses `assets/logo.svg` from the manifest; to upload one instead, use `listings/assets/logo.png` (512×512, 24 KB) |

Components it should detect: 1 MCP server (`threews`: `npx -y @three-ws/3d-toolkit@0.1.0`), 4 skills (`web-3d-debugging`, `gltf-asset-pipeline`, `threejs-r3f-best-practices`, `3d-performance-budgets`), 5 commands (`3d-see`, `3d-inspect`, `3d-optimize`, `3d-why-blank`, `3d-embed`).

Longer description. The form has no field for it; keep it for the listing's page text if the directory adds one, or for other venues:

> Coding agents can't see 3D. This plugin gives them eyes and hands for web 3D. **See:** render any GLB, glTF, OBJ, STL or PLY to a contact sheet of six views (shaded, wireframe, normals or UV checker), or a turntable. **Understand:** scene graph, triangles, draw calls, materials, textures and their GPU memory, animations, skins, bounds, units and up axis, with warnings for tiny, huge or Z-up models. **Fix:** the Khronos glTF validator with fix hints; glTF-Transform optimization (meshopt, WebP, resize, simplify) that renders before and after and refuses results that look different (SSIM per view). **Ship:** framed, working three.js, React Three Fiber or model-viewer code with the right decoders. **Debug:** `/3d-why-blank` screenshots your running dev server and runs over 25 checks (camera inside the model, no lights, near/far clipping, color space, missing textures, a dev server answering a .glb with index.html, CORS, WebGL errors) to tell you why the canvas is blank. Works offline, no account, Apache-2.0.

## Hosted MCP server: not here

grok-build.directory has no form for a bare MCP server URL: `/mcp/new` redirects to `/plugins/new`, which takes a GitHub repo (Auto) or a manual plugin. A manual plugin that names this repo is refused as a duplicate, because listings are unique per GitHub repo. List the hosted server `https://3d-toolkit.three.ws/mcp` on grok-bot.directory instead (see `grok-bot-directory.md`). The two sites share one database.
