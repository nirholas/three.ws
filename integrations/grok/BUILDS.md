# Grok and X builds

Copies of the three.ws builds made with the Grok API and the X API, and of our contribution to X's API playground. Each one lives in its own
repository, which stays the source of truth. These folders are refreshed with
`bash scripts/sync-grok-mirrors.sh` (see `MIRROR.md` in each folder for the exact source commit).

| Folder | What it is |
|---|---|
| [prompt-to-3d-animation](prompt-to-3d-animation/) | Type a move: Grok Imagine films a person doing it, in-browser pose estimation pulls out the skeleton, and the motion lands on a rigged character as an animated GLB. |
| [photo-to-printable-part](photo-to-printable-part/) | Phone photos of a broken part in, a parametric CAD model out (STEP, STL, 3MF), with a printability report. |
| [three-ws-3d-toolkit](three-ws-3d-toolkit/) | Plugin and MCP server to render, inspect, validate and optimize glTF/GLB, and debug black canvases. Public at [nirholas/three-ws-3d-toolkit](https://github.com/nirholas/three-ws-3d-toolkit) (Apache-2.0), on npm as [`@three-ws/3d-toolkit`](https://www.npmjs.com/package/@three-ws/3d-toolkit). Hosted MCP: `https://3d-toolkit.three.ws/mcp`. |
| [three-ws-video-to-motion](three-ws-video-to-motion/) | Hosted motion capture: video in, glTF/three.js animation out, as an MCP app plus a Grok Bot template. Live at `https://motion.three.ws/mcp`. |
| [xchat-forge](xchat-forge/) | Forge 3D for X Chat: send a photo or a description, get a real 3D model, turntable, AR link and STL. |
| [grok-bot-3d-studio](grok-bot-3d-studio/) | Grok Bot plugin, skills and bot templates for the three.ws 3D studio. |
| [x-playground-xchat](x-playground-xchat/) | X Chat (`/2/chat/*`) simulation for X's API playground: our commits as patches, docs, the upstream PR text and an end-to-end recording. X's own code is not copied. |

Community project. Not made by, affiliated with or endorsed by xAI, X, SpaceXSI or Cursor.
