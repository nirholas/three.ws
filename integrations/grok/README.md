# three.ws for Grok Build

This folder has two things: the [`three-ws`](three-ws/) plugin described here, and [`threejs-craft`](threejs-craft/), a set of skills for writing better three.js.

`three-ws` is a [Grok Build](https://docs.x.ai) plugin that lets Grok make, check and use 3D models. It connects the hosted three.ws MCP server at `https://three.ws/mcp/3d` and adds commands and skills that tell Grok when to use which tool.

Making, rigging or rendering a model needs a three.ws account. Grok Build opens the sign-in the first time it connects. No tool on this server moves money.

## Commands

| Command | What it does |
| --- | --- |
| `/make-model <description>` | Makes a textured GLB, renders it to check it, and prints the links and embed code |
| `/rig-model <GLB URL>` | Adds a humanoid skeleton to a model you already have |
| `/embed-model <GLB URL>` | Writes paste-ready HTML for a character or an object |
| `/add-3d-rules` | Adds short three.ws rules to your project's `AGENTS.md` |

## Skills

| Skill | Use it for |
| --- | --- |
| [generate-3d-model](three-ws/skills/generate-3d-model/) | An object or prop from text |
| [create-3d-avatar](three-ws/skills/create-3d-avatar/) | A rigged character that can move |
| [design-a-3d-character](three-ws/skills/design-a-3d-character/) | One character that stays the same across variants |
| [rig-a-model](three-ws/skills/rig-a-model/) | Rigging a GLB you already have |
| [find-3d-assets](three-ws/skills/find-3d-assets/) | Searching ready-made assets before making a new one |
| [embed-three-ws-avatar](three-ws/skills/embed-three-ws-avatar/) | Putting an animated avatar on a site |
| [render-a-character-sheet](three-ws/skills/render-a-character-sheet/) | Turnarounds, pose sheets and expression sheets |
| [build-a-character-select-scene](three-ws/skills/build-a-character-select-scene/) | A Three.js roster page |
| [make-a-2d-sprite-pack](three-ws/skills/make-a-2d-sprite-pack/) | A sprite atlas rendered from a 3D model |
| [anatomy](three-ws/skills/anatomy/) | An interactive cutaway of how a machine works |

## Files

- [`.grok-plugin/plugin.json`](three-ws/.grok-plugin/plugin.json): the plugin manifest.
- [`.mcp.json`](three-ws/.mcp.json): the MCP server it connects.
- [`templates/AGENTS.md`](three-ws/templates/AGENTS.md): the rules `/add-3d-rules` adds.
- [`evals/`](three-ws/evals/): prompts that should and should not use the plugin.

## What gets sent

Prompts, image URLs and GLB URLs you give a tool are sent to three.ws over HTTPS. Anyone with a model's link can open it, so keep private details out of prompts. Privacy policy: <https://three.ws/legal/privacy>.

## License

Apache-2.0. See [LICENSE](three-ws/LICENSE). Grok and Grok Build belong to xAI, which does not make or endorse this plugin.
