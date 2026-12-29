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
| [three-ws-3d](plugins/three-ws-3d/) | The three.ws 3D suite inside Claude Code: 3D models and rigged avatars from text or photos, animation, CAD parts, 3D printing and AR links. Connects one hosted MCP server with a free three.ws account. No tool takes a payment. |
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

The MCP server itself lives in [mcp-server/](../mcp-server/).
