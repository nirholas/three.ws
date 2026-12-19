# Listing assets

| File | What |
|---|---|
| `demo.mp4` | 53.4 s, 1280×720, H.264. A real Grok Build session (grok 1.0.116, model `grok-4.20-0309-non-reasoning`, headless), with the plugin installed from GitHub (`grok plugin marketplace add` + `install`) and its MCP server started by the plugin's own `.mcp.json` (`npx -y @three-ws/3d-toolkit@0.1.0`). Three prompts: `/3d-why-blank`, `/3d-optimize`, `/3d-see`. The agent chose every tool call and wrote every edit itself; nothing in between is scripted. Recorded with `demo/record-agent.mjs` (from Grok's own session files, including the images the model was shown), replayed by `demo/make-video.mjs`. Waiting is shortened; each toolkit call shows its real duration. |
| `01-see-any-model.png` … `04-embed-code.png` | 1600×1000 listing screenshots built from the same session's real tool output. |
| `demo-transcript.json` | The recorded session: prompts, the agent's messages, every tool call with its result and duration, the agent's final diff, cost and token usage (local paths replaced by `<project>`). |
| `logo.png`, `logo.svg` | 512×512 logo. |

Model shown: AntiqueCamera from KhronosGroup/glTF-Sample-Assets (CC0-1.0; © 2018 UX3D, legal mark UX3D). Recorded 2026-12-19.
