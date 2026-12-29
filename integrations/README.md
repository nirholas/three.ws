# three.ws integrations

Plugins that put [three.ws](https://three.ws) 3D generation, avatars and the asset library inside other tools. Each folder is self-contained and has its own README with setup steps, and its own tests where it has code to test.

Making a model needs a three.ws API key. Create one at <https://three.ws/dashboard/api-keys>.

| Folder | What it adds |
|---|---|
| [adobe-express](adobe-express/) | Adobe Express add-on: a prompt becomes a 3D render or turntable in a design |
| [airtable](airtable/) | Airtable extension: turn records into 3D models |
| [blender](blender/) | Blender extension: generate a model and import it into the scene |
| [canva](canva/) | Canva app: a prompt becomes a 3D render or turntable in a design |
| [comfyui](comfyui/) | ComfyUI nodes for text to 3D and image to 3D |
| [dify](dify/three_ws/) | Dify plugin: generate, rig and search tools |
| [emdash](emdash/three-ws/) | EmDash CMS plugin: generate and embed models |
| [framer](framer/) | Framer code component for `<agent-3d>` |
| [gemini](gemini/three-ws/) | Gemini CLI extension: commands, skills and the hosted MCP server |
| [grok/three-ws](grok/) | Grok Build plugin: commands, skills and the hosted MCP server |
| [grok/threejs-craft](grok/threejs-craft/) | Agent skills for writing better three.js |
| [hermes](hermes/three-ws/) | Hermes Agent plugin: 3D skills and the hosted MCP server |
| [huggingface-space](huggingface-space/) | Hugging Face Space for text to 3D |
| [livekit](livekit/livekit-plugins-threews/) | LiveKit Agents avatar plugin |
| [make](make/) | Make app: modules for models and agents |
| [microsoft/agent-framework](microsoft/agent-framework/) | Microsoft Agent Framework samples in Python and .NET |
| [microsoft/pnp-samples](microsoft/pnp-samples/GUIDE.md) | Sample apps for Microsoft 365 Copilot, Teams and SharePoint |
| [microsoft/power-bi-usage](microsoft/power-bi-usage/) | Power Query scripts to report on your three.ws usage in Power BI or Excel |
| [microsoft/power-bi-visual](microsoft/power-bi-visual/) | Power BI visual that shows 3D models |
| [microsoft/power-platform-connector](microsoft/power-platform-connector/GUIDE.md) | Connector for Power Automate, Power Apps and Copilot Studio, with flow templates |
| [microsoft/semantic-kernel-dotnet](microsoft/semantic-kernel-dotnet/) | Semantic Kernel plugin for .NET |
| [microsoft/semantic-kernel-python](microsoft/semantic-kernel-python/) | Semantic Kernel plugin for Python |
| [microsoft/sharepoint-spfx](microsoft/sharepoint-spfx/) | SharePoint web parts and a Viva Connections card |
| [modly](modly/) | Two Modly extensions: generate in the cloud, publish a mesh |
| [n8n](n8n/) | n8n community node |
| [nvidia/nemoclaw](nvidia/nemoclaw/) | NVIDIA NemoClaw example with a least-privilege policy |
| [nvidia/nemotron-voice-agent](nvidia/nemotron-voice-agent/) | A 3D face for NVIDIA's Nemotron Voice Agent blueprint |
| [nvidia/omniverse-kit-extension](nvidia/omniverse-kit-extension/) | NVIDIA Omniverse Kit extension |
| [orca](orca/three-ws/) | Orca plugin for the hosted MCP server |
| [pipecat](pipecat/pipecat-threews/) | Pipecat frame processor that drives an avatar |
| [poe](poe/) | Poe server bot for text to 3D |
| [premiere-uxp](premiere-uxp/) | Premiere Pro panel: 360 clips to Gaussian splat scenes |
| [raycast](raycast/) | Raycast commands to make and find 3D models |
| [supabase](supabase/) | Supabase migrations and Edge Function: prompts in a table, models in Storage |
| [webflow](webflow/) | Webflow Code Component for `<agent-3d>` |
| [wordpress](wordpress/three-ws-agent/) | WordPress block and shortcode for `<agent-3d>` |
| [zapier](zapier/) | Zapier app |
| [zed](zed/) | Zed extension that runs the three.ws MCP server |

## Shared Python client

[`_pyclient/three_ws_client.py`](_pyclient/) is the one copy of the Python client that gets edited. The Python plugins each ship a byte-identical copy so they install on their own, and `_pyclient/test_no_drift.py` fails if a copy differs.

## Shared find-3d-assets skill

[`.agents/skills/find-3d-assets/SKILL.md`](../.agents/skills/find-3d-assets/SKILL.md) is the one copy of that skill that gets edited. The Cursor, Gemini, Grok, Hermes and Claude Code plugins each ship a byte-identical copy, and `python integrations/test_skill_copies.py` fails if a copy, or its description in `skills-pack.json`, differs. The `@three-ws/assets` CLI ships [its own shorter skill](../packages/assets-cli/plugins/three-ws-assets/skills/find-3d-assets/SKILL.md) under the same name; the test checks that it gives the same advice on characters.

## License

Apache-2.0 unless a folder has its own `LICENSE`. The Blender extension is GPL-3.0-or-later and the WordPress plugin is GPL-2.0-or-later. The EmDash, Framer, n8n, Power BI, Raycast and Webflow packages are MIT.

The product names above belong to their owners, who do not make or endorse these plugins.
