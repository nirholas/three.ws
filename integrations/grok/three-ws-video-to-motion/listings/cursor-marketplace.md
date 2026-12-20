# Cursor Marketplace: publisher application

Apply at https://cursor.com/marketplace/publish (sign in first). The page is a **publisher application** with one
plugin repository; the marketplace team reviews it by hand. The plugin docs now live at
https://docs.grok.com/build/agents-window/reference/plugins (cursor.com/docs/reference/plugins redirects there).

## Form fields

Field names, hints and checks are the ones in the form's own code (2026-12-19):

| Form field | Check in the form | Value |
|---|---|---|
| Owner | Individual or team | the owner's choice |
| Organization name | required | three.ws |
| Organization handle | required; kebab-case, periods allowed (`^[a-z0-9]+([.-][a-z0-9]+)*$`) | three.ws |
| Contact email | required, an email address | the owner's contact address (not kept in this repository) |
| Logotype URL | required, http(s); hint: "1:1 SVG or PNG with background plate" | `https://motion.three.ws/static/icon-512.png` |
| GitHub repository | required, `https://github.com/org/repo` (no `.git`) | `https://github.com/nirholas/three-ws-video-to-motion` |
| Website URL | optional | `https://motion.three.ws/` |
| Description | optional | Turn a video of a person into game-ready 3D animation: GLB, BVH, loops and retargeting. |

The logo is the same file as `assets/logo.png` (512 x 512 PNG, an orange rounded plate with a figure). The form
has no fields for category, license, screenshots or a long description; the marketplace reads the plugin itself
from the repository.

## What the repository provides

Checked against the plugin reference:

- `.cursor-plugin/plugin.json` at the root: `name` `three-ws-video-to-motion` (kebab-case), `displayName`,
  `description`, `version` 0.1.0, `author`, `homepage`, `repository`, `license` Apache-2.0, `keywords`,
  `logo` `assets/logo.png`, `skills` `./skills/`, `mcpServers` `./mcp.json`.
- `mcp.json`: one remote server, `video-to-motion`, `https://motion.three.ws/mcp` (Streamable HTTP, no sign-in).
- `skills/game-animation/SKILL.md`: import steps for Unity, Unreal Engine 5, Godot 4, three.js and Blender.
- `.cursor-plugin/marketplace.json` listing this one plugin with `source` `./`.
- A public repository, open source under Apache-2.0 (`LICENSE`), with a `README.md` covering use and setup.

## Longer description (for the review or the README, if asked)

For game developers who need animation data, not videos. Point the agent at a clip of a person moving (a phone
video, a reference clip from a video model, a dance or a sports move) and it returns an animated GLB character,
an animation-only GLB for your engine, BVH, a seamless loop for idles and dances, and the motion retargeted onto
your own humanoid GLB or VRM. The bundled skill walks through importing into Unity (glTFast or FBX via Blender for
Humanoid), Unreal Engine 5 (Interchange + retargeting onto the UE mannequin), Godot 4 (BoneMap + root motion),
three.js and Blender.

Honest limits: single-camera capture, one person per job, no fingers, approximate under occlusion and very fast
spins; every result comes with a quality report. A 10 s clip takes about a minute on one CPU. Free, no account.
