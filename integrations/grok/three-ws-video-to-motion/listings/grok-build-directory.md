# grok-build.directory: MCP server and plugin

Submitting is an owner action. grok-build.directory lists Grok Build plugins and MCP servers (it shares its catalog
with cursor.directory). Two ways in, both prepared:

1. **MCP server** (works while the repository is private): submit `https://motion.three.ws/mcp` with the fields
   below.
2. **Plugin repository** (after the repository is made public): submit
   `https://github.com/nirholas/three-ws-video-to-motion`. The directory reads `.grok-plugin/plugin.json` /
   `.cursor-plugin/plugin.json`, the `mcp.json` / `.mcp.json` server entry and `skills/game-animation/SKILL.md`.

| Field | Value |
|---|---|
| Name | three.ws Video to Motion |
| MCP URL | `https://motion.three.ws/mcp` (Streamable HTTP, no sign-in) |
| Logo | `https://motion.three.ws/static/icon-512.png` |
| Homepage | `https://motion.three.ws/` |
| Repository | `https://github.com/nirholas/three-ws-video-to-motion` |
| License | Apache-2.0 |
| Keywords | motion capture, animation, bvh, glb, gltf, vrm, game development, three.js |

## Description

Video of a person in, 3D animation out. Capture motion from an MP4, MOV or WebM link (up to 30 s) and get an
animated GLB character, an animation-only GLB for engines, BVH, seamless loops and retargeting onto your own
humanoid GLB/VRM, plus a side-by-side preview page and a quality report. Includes a `game-animation` skill with
import steps for Unity, Unreal, Godot, three.js and Blender. Free tier, no account. A 10 s clip takes about
a minute (50 s measured) on one CPU. Inputs are deleted when capture ends, results after 24 hours.

## Install line for the README of the listing

```json
{ "mcpServers": { "video-to-motion": { "type": "http", "url": "https://motion.three.ws/mcp" } } }
```
