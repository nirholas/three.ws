# marketplace/: Claude Code plugin marketplace

The plugin marketplace this repo serves to Claude Code users. Adding
`nirholas/three.ws` as a marketplace makes every plugin under
[plugins/](plugins/) installable by name:

```
/plugin marketplace add nirholas/three.ws
/plugin install three-ws-3d@three-ws
```

## Plugins

| Plugin | What it does |
| --- | --- |
| [three-ws-3d](plugins/three-ws-3d/) | The whole three.ws 3D suite inside Claude Code through one hosted MCP server, `https://three.ws/mcp/3d`: text or photos to 3D models and rigged avatars, rigging and motion, CAD parts and 3D-print checks, interactive Anatomy cutaways, AR viewer links and OpenUSD export, Three.js scenes, and renders Claude inspects. Free three.ws account with OAuth sign-in; no tool takes a payment. |
| [three-ws-developer](plugins/three-ws-developer/) | Developer tooling for building ON three.ws: scaffold an agent, configure `@three-ws/mcp-server`, get runnable code for the paid MCP tools. |

Each plugin directory is self-contained: `.claude-plugin/plugin.json`
(manifest), `skills/*/SKILL.md` (the skills it contributes), `commands/`
(slash commands), and its own README with install and usage details.

## Adding a plugin

1. Create `plugins/<name>/` with a `.claude-plugin/plugin.json` manifest and a
   README following the two existing plugins' structure.
2. Skills go in `skills/<skill-name>/SKILL.md`; commands in `commands/*.md`.
3. Anything that calls paid three.ws tools must quote the real USDC price in
   its skill description.

Related surfaces: the MCP server itself lives in [mcp-server/](../mcp-server/),
and the pump.fun skills collection in [pump-fun-skills/](../pump-fun-skills/).
