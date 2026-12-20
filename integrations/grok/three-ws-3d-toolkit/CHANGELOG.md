# Changelog

## Unreleased (0.1.1)

From a live Grok Build run against the 0.1.0 release:

- `screenshot_scene`: new `missing_decoder` finding. A meshopt-, Draco- or KTX2-compressed model loaded without its decoder (common right after `optimize_model`) used to show up only as `empty_scene`, with the cause in the console log. The finding now ranks first, names the extension and gives the exact line to add.
- `screenshot_scene`: renders into render targets (PMREMGenerator, shadow and reflection passes, post-processing passes) are no longer counted as frames or reported as the page camera. A page that crashed after building its environment map was reported with PMREM's internal `fov -90` cube camera. `no_render_calls` now says when the renderer drew only off-screen.
- `optimize_model`: when the output needs a decoder, the result names the three.js line for it, and says that `<model-viewer>` needs `meshoptDecoderLocation` for meshopt files.
- README: Grok Build gives an MCP server 30 s to start. On an empty npm cache the first `npx` start can take longer, so run `install-browser` first (it fills the cache), or set `GROK_MCP_STARTUP_TIMEOUT_SECS=120`.

From a newcomer test with Claude Code against 0.1.0:

- stdio: the server exits when its client goes away (stdin closes, broken pipe, SIGTERM, SIGINT or SIGHUP) and closes Chromium on the way out. Before, every session that rendered left a Node process and a headless Chromium (up to 620 MB) running.
- Chromium starts only for tools that render (`render_model`, `compare_models`, `optimize_model`, `screenshot_scene`). A read-only or refused call no longer launches it.
- Transmissive materials (`KHR_materials_transmission`, e.g. Khronos MosquitoInAmber): the renderer keeps `RoomEnvironment` where it was before three r183, whose move put a large light reflection over the front of glossy surfaces. The mosquito inside the amber now shows in `render_model` and in `optimize_model`'s before/after proof.
- Hosted server: `optimize_model` and `convert_model` results come back as a download link that works for 15 minutes, in place of an embedded file (which Claude Code saved as a `.bin`).
- `inspect_model` lists OBJ textures and material libraries that cannot be read under `missing`, and `audit_models` flags them `MISSING_FILE`, as for glTF.
- A GitHub `/blob/` page URL gets the matching raw URL in the error; a ZIP renamed to `.glb` is called a ZIP.
- File sizes show the exact byte count next to MB.
- For Claude Code, tool results also put their text in `structuredContent.summary` (detected from clientInfo `claude-code`, or the User-Agent on the stateless hosted server; other clients such as Grok read the text and do not get it twice). Claude Code shows the model only `structuredContent` when a result has it, so the verdicts, fixes and decoder notes never reached Claude (in the test it then told the user `<model-viewer>` decodes meshopt by itself, which the tool's own note says it does not).
- Run in a terminal, the server says it is an MCP server and how to add it to Claude Code, Cursor and Grok Build (on stderr; stdout stays JSON-RPC only).
- `install-browser` no longer shows Playwright's "npm install @playwright/test" warning and ends with a clear success line; the no-browser error gives the same command as the README.
- README: the local `claude mcp add` command comes first, with what the hosted server cannot do, plugin command names as Claude Code shows them, and `save_to`.

## 0.1.0 (2026-12-19)

First release: ten MCP tools (`inspect_model`, `render_model`, `validate_model`, `check_budget`, `optimize_model`, `convert_model`, `compare_models`, `audit_models`, `generate_embed`, `screenshot_scene`), four skills and five slash commands, as a plugin for Grok Build, Claude Code and Cursor, and as a hosted server at `https://3d-toolkit.three.ws/mcp`.
