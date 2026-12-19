# Cursor Marketplace: publish form

Publishing is an owner action at https://cursor.com/marketplace/publish and needs the repository to be **public**
first (the form takes a GitHub repository that contains `.cursor-plugin/plugin.json`).

| Form field | Value |
|---|---|
| Repository | `https://github.com/nirholas/three-ws-video-to-motion` |
| Display name | three.ws Video to Motion |
| Short description | Turn a video of a person into game-ready 3D animation: GLB, BVH, loops and retargeting. |
| Category | Game development / 3D |
| Logo | `assets/logo.png` (in the repository) |
| Homepage | `https://motion.three.ws/` |
| License | Apache-2.0 |
| Contents | 1 MCP server (`mcp.json`, remote, no sign-in), 1 skill (`skills/game-animation`) |

## Long description

For game developers who need animation data, not videos. Point the agent at a clip of a person moving (a phone
video, a reference clip from a video model, a dance or a sports move) and it returns an animated GLB character,
an animation-only GLB for your engine, BVH, a seamless loop for idles and dances, and the motion retargeted onto
your own humanoid GLB or VRM. The bundled skill walks through importing into Unity (glTFast or FBX via Blender for
Humanoid), Unreal Engine 5 (Interchange + retargeting onto the UE mannequin), Godot 4 (BoneMap + root motion),
three.js and Blender.

Honest limits: single-camera capture, one person per job, no fingers, approximate under occlusion and very fast
spins; every result comes with a quality report. A 10 s clip takes about a minute (50 s measured) on the free tier.

Screenshots: `listings/images/01-preview-side-by-side.png` to `04-landing.png`.
