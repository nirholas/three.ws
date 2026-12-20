# grok-build.directory: plugin

Submit by hand at https://grok-build.directory/plugins/new (sign in first). grok-build.directory and
grok-bot.directory's apps are **one catalog**: a plugin submitted here is scanned once and also listed on
grok-bot.directory, and a second submission with the same name or repository (for example
[the grok-bot.directory app](grok-bot-app.md)) is refused as a duplicate. Submit on one site only.

## Auto (GitHub), recommended

Paste `https://github.com/nirholas/three-ws-video-to-motion` and press **Scan repo**. The scan reads (checked
against `parseGitHubPlugin` in cursor/community-plugins, the directory's own code):

- the manifest `.cursor-plugin/plugin.json` (the scan does not read `.grok-plugin/`),
- one MCP server, `video-to-motion`, from `mcp.json` and `.mcp.json` (both hold the same entry; the duplicate is
  dropped): `{ "type": "http", "url": "https://motion.three.ws/mcp" }`,
- one skill, `game-animation`, from `skills/game-animation/SKILL.md`.

What the form then shows, and what to do with it:

| Field | Prefilled from the repository | Action |
|---|---|---|
| Logo (optional upload) | `assets/logo.png` | keep |
| Name | three.ws Video to Motion (`displayName`) | keep |
| Description | the manifest's 212-character description | replace with the text below, or keep |
| Keywords | three.ws, motion capture, animation, bvh, glb, game development (manifest; not editable here) | none |
| Components | 1 MCP server, 1 skill | keep both |

The homepage (`https://motion.three.ws/`) is taken from the manifest. The form has no license field and this route
does not store one; the repository's Apache-2.0 LICENSE is what readers see.

## Manual (only if the scan fails)

Name `three.ws Video to Motion`; description below; repository URL and homepage as above; keywords as above; logo:
upload `assets/logo.png` (the form takes a file, not a link); one component of type **MCP server** named
`video-to-motion` whose content is:

```json
{ "type": "http", "url": "https://motion.three.ws/mcp" }
```

## Description

```
Video of a person in, 3D animation out. Capture motion from an MP4, MOV or WebM link (up to 30 s) and get an animated GLB character, an animation-only GLB for engines, BVH, seamless loops and retargeting onto your own humanoid GLB/VRM, plus a side-by-side preview page and a quality report. Includes a game-animation skill with import steps for Unity, Unreal, Godot, three.js and Blender. Free, no account. A 10 s clip takes about a minute on one CPU. Inputs are deleted when capture ends, results after 24 hours.
```

## Install line for the README of the listing

```json
{ "mcpServers": { "video-to-motion": { "type": "http", "url": "https://motion.three.ws/mcp" } } }
```
