# Changelog

## Unreleased

- OBJ: opacity (`d`, `Tr`) and roughness (`Ns`) from the `.mtl` file are applied. Before, every OBJ material came out opaque with roughness 0.6.
- OBJ files with very long runs of blank lines no longer take minutes to read, and ASCII STL files that open many solids or facets without closing them are refused at once.
- OBJ files that switch material very often (`usemtl` before every few faces) convert in seconds instead of close to a minute, and an OBJ with more than 200,000 objects and material groups is refused, as a glTF file already was.
- An OBJ that names the same `mtllib` many times reads it once, and more than 200,000 materials across its libraries are refused.
- Chromium no longer starts without its sandbox on its own when the sandboxed start fails. If Playwright's headless shell cannot start its sandbox, an installed system Chrome or Chromium is tried with its sandbox on. Where none can, the rendering tools say so; set `THREE_WS_3D_NO_SANDBOX=1` to go on without it (the Docker image already does).
- `--trust-proxy` rate limits by the last `X-Forwarded-For` hop only. For `CF-Connecting-IP`, use `--trust-proxy=cloudflare`. `true`, `1`, `false`, `0` and `cloudflare` are accepted in any case, in the flag and in `THREE_WS_3D_TRUST_PROXY`; with any other value the HTTP server does not start.
- HTTP: a request path that is not a valid URL gets a 400, and an unexpected error in the handler a 500, instead of no answer.
- Demo scripts: `agent-project.mjs` refuses a folder that is not the demo project unless `--reset` is given, and checks the model file before deleting anything; the recorders remove only an earlier run's files from `--out`.

## 0.1.1 (2026-12-20)

- `screenshot_scene`: new `missing_decoder` finding. A meshopt-, Draco- or KTX2-compressed model loaded without its decoder (common right after `optimize_model`) used to show up only as `empty_scene`, with the cause in the console log. The finding now ranks first, names the extension and gives the exact line to add.
- `screenshot_scene`: renders into render targets (PMREMGenerator, shadow and reflection passes, post-processing passes) are no longer counted as frames or reported as the page camera. A page that crashed after building its environment map was reported with PMREM's internal `fov -90` cube camera. `no_render_calls` now says when the renderer drew only off-screen.
- `optimize_model`: when the output needs a decoder, the result names the three.js line for it, and says that `<model-viewer>` needs `meshoptDecoderLocation` for meshopt files.
- README: Grok Build gives an MCP server 30 s to start. On an empty npm cache the first `npx` start can take longer, so run `install-browser` first (it fills the cache), or set `GROK_MCP_STARTUP_TIMEOUT_SECS=120`.
- `screenshot_scene` notes when nothing the page loads (HTML, scripts, styles, models) changed since the previous call for the same URL and the page still has errors, so an agent whose fix never reached the file is told the fix has not reached the page. Local mode only.
- `no_lights` and `metal_without_env` give complete code for the environment map, including where `PMREMGenerator` comes from (three.js core). `no_lights` says when the materials are metallic, so lights alone would still leave the model dark.
- `/3d-why-blank` and the `web-3d-debugging` skill: edit the file in the same turn, stay on the blank-canvas problem, and re-edit when the re-check shows the same error or an unchanged page.
- The demo project (`demo/agent-project.mjs`) now contains the `serve.mjs` its `package.json` and README name.
- README: which Grok model to use. With `grok-4.3`, `/3d-why-blank` passed 9 of 9 runs; with `grok-4.20-0309-non-reasoning`, 6 of 10 (each failure ended its turn after a correct diagnosis, saying it had fixed the file without writing it).
- stdio: the server exits when its client goes away (stdin closes, broken pipe, SIGTERM, SIGINT or SIGHUP) and closes Chromium on the way out. Before, every session that rendered left a Node process and a headless Chromium (up to 620 MB) running.
- Chromium starts only for tools that render (`render_model`, `compare_models`, `optimize_model`, `screenshot_scene`). A read-only or refused call no longer launches it.
- Transmissive materials (`KHR_materials_transmission`, e.g. Khronos MosquitoInAmber): the renderer keeps `RoomEnvironment` where it was before three r183, whose move put a large light reflection over the front of glossy surfaces. The mosquito inside the amber now shows in `render_model` and in `optimize_model`'s before/after proof.
- Hosted server: `optimize_model` and `convert_model` results come back as a download link that works for 15 minutes, in place of an embedded file (which Claude Code saved as a `.bin`).
- `inspect_model` lists OBJ textures and material libraries that cannot be read under `missing`, and `audit_models` flags them `MISSING_FILE`, as for glTF.
- A GitHub `/blob/` page URL gets the matching raw URL in the error; a ZIP renamed to `.glb` is called a ZIP.
- File sizes show the exact byte count next to MB.
- For Claude Code, tool results also put their text in `structuredContent.summary` (detected from clientInfo `claude-code`, or the User-Agent on the stateless hosted server; other clients such as Grok read the text and do not get it twice). Claude Code shows the model only `structuredContent` when a result has it, so the verdicts, fixes and decoder notes never reached Claude.
- Run in a terminal, the server says it is an MCP server and how to add it to Claude Code, Cursor and Grok Build (on stderr; stdout stays JSON-RPC only).
- `install-browser` no longer shows Playwright's "npm install @playwright/test" warning and ends with a clear success line; the no-browser error gives the same command as the README.
- README: the local `claude mcp add` command comes first, with what the hosted server cannot do, plugin command names as Claude Code shows them, and `save_to`.

## 0.1.0 (2026-12-19)

First release: ten MCP tools (`inspect_model`, `render_model`, `validate_model`, `check_budget`, `optimize_model`, `convert_model`, `compare_models`, `audit_models`, `generate_embed`, `screenshot_scene`), four skills and five slash commands, as a plugin for Grok Build, Claude Code and Cursor, and as a hosted server at `https://3d-toolkit.three.ws/mcp`.
