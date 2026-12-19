# Build: a Web 3D toolkit plugin for coding agents (Grok Build, Cursor, Grok Bot)

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Coding agents are **blind to 3D**. Ask Grok Build or Cursor to "add this model to the page" or "why is my three.js canvas black?" and the agent can't see the model, can't see the scene, and has no idea that the GLB weighs 48 MB. Build the plugin that gives them eyes and hands for web 3D:

- **See:** render any model file, or a running three.js, React Three Fiber, or Babylon page, to images the agent can look at.
- **Understand:** inspect the scene graph, triangle counts, materials, textures, animations, bounds, units, and up axis.
- **Fix:** validate against the official Khronos glTF validator, and optimize for the web with a proof that nothing visible changed.
- **Ship:** write correct embed code for three.js, React Three Fiber, or `<model-viewer>`, framed to the model.

Why this one:
- **Basic, but missing everywhere** as of 2026-12-18:
  - The official Grok Build catalog (`xai-org/plugin-marketplace`) has 37 plugins, and only Unity touches 3D. Nothing covers three.js, WebGL, or glTF.
  - The Cursor Marketplace has about 400 plugins and none for 3D.
  - grok-bot.directory has 13,459 listings, with **zero** containing "gltf" or "glb", and only 2 three.js listings.
- Every web developer who has touched 3D has hit these problems: a blank canvas, a huge GLB, a model that's tiny, sideways, or black. A plugin that fixes them gets installed.

**Venues (prepare all of them; submitting is an owner action):**
- `grok-build.directory`: self-submit, both a plugin and an MCP server.
- **Cursor Marketplace**: the form at `cursor.com/marketplace/publish`.
- **`xai-org/plugin-marketplace`**: the official Grok Build catalog, by PR.
- **`grok-bot.directory`**: as an app. Grok Bot is xAI's AI teammate for Slack and Teams. An app there is a remote MCP server URL or a GitHub plugin repo.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws (a 3D and AI agent platform; repo `nirholas/three.ws`). This plugin may carry the three.ws name as its maintainer, the way Stripe or Unity publish theirs. It must work fully with no three.ws account, key, or payment.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- For repos the owner owns: commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: their accounts, money, credentials, and anything public. That means making a repo public, forking, or opening a PR on someone else's repo, submitting to a directory or marketplace, publishing to npm, deploying to a live host, or posting anywhere. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- **Disk guard:** the root disk (where `/tmp` lives) is often above 95% full, and other builds share it. Check `df -h / /home` before any install, Docker build, or download over 200 MB. If less than 1.5 GB is free, don't start it. Push your work, write "paused: disk" in the ledger, and stop with a clear report. Share caches where possible (for example, one `PLAYWRIGHT_BROWSERS_PATH` for all builds) and delete your own large temporary files when you're done with them.
- `/home` is about 4.8 GB and shared with other sessions. Check `df -h /home` first. Install `node_modules` and Playwright browsers in your session scratchpad (or `/tmp`).
- The machine can reboot without warning and wipe `/tmp`, so push after every chunk of work.
- Node is at `/usr/local/nvm/versions/node/v26.14.0/bin` and may be off PATH. Support Node 20 and newer.
- There is no GPU.
- Headless WebGL works in Playwright Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. `page.screenshot()` can stall on WebGL pages. Instead, set `preserveDrawingBuffer: true` through an init script and read the canvas back with `toDataURL`. Rendering takes about 5 to 15 s per frame at 1080p under load, so render at smaller sizes by default.
- No xAI key is needed. This plugin calls no model API itself.

## Public wording rules

- Never say or imply that xAI/SpaceXSI, Cursor, or X partners with, endorses, sponsors, or uses three.ws or this plugin.
- No Elon Musk, Tesla, SpaceX, or Starship themes, names, or imagery.
- **No crypto, tokens, wallets, or payments anywhere in the plugin.** three.ws has crypto features. None of them may appear here.

## Resumability: this prompt may run more than once

1. **Pick the name.**
   - Before creating anything, check what already exists: list `nirholas/three.ws` `packages/`, and run `npm search @three-ws` and `npm view @three-ws/<candidate>`.
   - If three.ws already has a fitting glTF or MCP package, extend it rather than duplicate it, and record that decision.
   - Otherwise choose a clear name that's free on npm and GitHub (working name: **`three-ws-3d-toolkit`**, npm `@three-ws/3d-toolkit`).
2. Run `gh repo view nirholas/<name>`. If the repo exists, read its `LEDGER.md` and continue from where it stops.
3. If it doesn't exist, create it **private**.
4. Keep a `LEDGER.md` in the repo: decisions and why, phase status, evidence (commands and outputs), and open items. Update it and push after each phase.
5. Re-verify the gap in all four venues before building. If a direct competitor has shipped, study it and make sure ours is clearly better. Note how in the ledger.

## Study the plugin formats first (required)

Clone shallowly and read:
- **Grok Build:** `xai-org/plugin-marketplace`: its README (catalog format, plugin layout, first-party versus third-party, remote sources), its contributing rules, CI checks, and PR template. Read three or four existing plugins that ship an MCP server and skills (for example `figma`, `unity`, `supabase`, `modern-web-guidance`). Also read `xai-org/grok-build` docs on plugins, skills, commands, and `.mcp.json`.
- **Cursor:** `cursor/plugins` (the spec, `.cursor-plugin/plugin.json`, the `third_party/` entries) and `cursor/plugin-template`. Read the publish page at `cursor.com/marketplace/publish`, using WebFetch or a browser, for the fields and review rules.
- **grok-build.directory and grok-bot.directory:** `cursor/community-plugins` (`apps/cursor` and `apps/grok-bot`; the submit actions show exactly what gets checked, including `parseGitHubPlugin` and `inspectMcpServer`). Make sure our repo and server pass those checks.
- **Claude Code plugin format:** make the same repo installable there too, for free extra reach.

**One repo, several manifests**, all pointing to the same skills, commands, and MCP server.

## What to build

### 1. The MCP server (TypeScript, MIT)

- **Transports:** stdio for local use, and Streamable HTTP (MCP 2025-06-18) for remote hosting.
- **Inputs and safety:**
  - Inputs are a file path inside the workspace root, or an https URL.
  - The server is sandboxed to the workspace root: no paths outside it, and no following symlinks out of it.
  - Remote URLs go through an SSRF guard: no private, loopback, or link-local addresses, no metadata IPs, a check after DNS resolution, a redirect cap, a size cap (default 200 MB), and timeouts.
  - Image tool results are real MCP `image` content, so agents can see them.

**Tools.** Each has a precise schema and a description written for agents:

| Tool | What it does |
|---|---|
| `render_model` | GLB, glTF, OBJ, STL, PLY, and FBX if a library with a permissive license can do it reliably (otherwise state that FBX isn't supported and why). Renders a contact sheet, 6 angles by default, with configurable size, background, wireframe, normals, and UV-checker modes. Optionally a turntable GIF or WebP. Auto-frames using bounds. Default lighting is neutral studio light plus an environment map. |
| `inspect_model` | The scene graph tree; counts of nodes, meshes, primitives, triangles, and vertices; draw-call estimate; materials (PBR values, transparency, double-sided); textures (resolution, format, estimated GPU memory); animations (names, durations, channels); skins and bone counts; morph targets; bounds; likely units and up axis, with a warning when a model is tiny, huge, or rotated; and extensions used and required. |
| `validate_model` | The official Khronos glTF-Validator, with output grouped by severity and a plain-language fix hint for common codes. |
| `optimize_model` | glTF-Transform pipelines with presets: `web` (meshopt, WebP, dedupe, prune, weld, resize to 2K), `mobile` (stronger simplification, 1K textures), `ar` (Quick Look and Scene Viewer budgets), and `custom`. Writes to a new file and never overwrites the input unless asked. **Proof of no regression:** renders before and after from the same cameras, and returns a perceptual diff score per view (SSIM or similar) plus a side-by-side image. Warns or refuses when the diff passes a threshold. Reports size, triangles, and texture memory before and after. |
| `convert_model` | OBJ, STL, PLY, or glTF to GLB, and GLB to glTF with separate files. Only what permissive libraries can do correctly. Document what's out of scope. |
| `compare_models` | Two models rendered side by side, plus a diff of their stats. |
| `screenshot_scene` | Open a URL (by default only localhost and dev servers; other hosts need an allowlist flag), wait for the canvas, and capture it. Also capture console errors and warnings, WebGL errors, failed asset requests (404s, CORS, wrong MIME type), and `renderer.info` (draw calls, triangles, textures, programs) when the page exposes a three.js renderer. A `probe` mode runs a fixed, non-arbitrary set of checks, such as camera inside the object, near or far clipping, a missing light on a lit material, an unloaded texture, an sRGB or color-space mistake, or a zero-size canvas. **This is the "why is my canvas black" tool.** |
| `generate_embed` | Correct code for `three` (vanilla), `@react-three/fiber` with drei, or `<model-viewer>`: camera framed from the bounds, sensible lights, a loader with Draco or meshopt decoders when the model needs them, an animation mixer when the model has clips, and attributions. Every snippet in the test suite must actually render. |
| `check_budget` | Compare a model against a named budget (mobile web, desktop web, AR Quick Look, AR Scene Viewer, VR) and list exactly what's over. |

### 2. Skills (Markdown, agent-facing, short and specific)

- `web-3d-debugging`: a decision tree for a blank or black canvas, a model that's invisible, too small, sideways, or dark, z-fighting, a low frame rate, and memory leaks (dispose patterns). Each step names the tool call to make.
- `gltf-asset-pipeline`: how to get a model from DCC or download to web-ready: units, axes, textures, compression, LODs, and licensing checks (CC0, CC-BY attribution, no NC for commercial use).
- `threejs-r3f-best-practices`: current patterns for three.js, React Three Fiber, and drei. Check the versions against current releases while you build, and say which versions the skill targets.
- `3d-performance-budgets`: concrete numbers per platform, with sources.

### 3. Commands

`/3d-see <file|url>`, `/3d-inspect`, `/3d-optimize`, `/3d-why-blank <url>`, `/3d-embed`. Use the syntax for slash commands that each host supports.

### 4. Remote mode for Grok Bot

- A `Dockerfile` with headless Chromium for rendering, and a health endpoint.
- Rate limits that don't treat shared agent IPs as abuse: key on session or token where possible, with generous per-IP ceilings.
- A request-size cap, a per-request time cap, temporary files cleaned up after every request, and no storage of user models.
- In remote mode, `screenshot_scene` is off unless an allowlist is set, and file tools accept URLs only.
- A deploy script and runbook for the owner's Oracle VM (Docker, behind a Cloudflare tunnel, for example at `3d-toolkit.three.ws`). Model it on the shape of `deploy/oracle/*.sh` in `nirholas/three.ws`. **Don't run it; deploying is an owner action.**

## Phases (push and update the ledger after each)

1. Name check, scaffold, both transports, path sandbox, and SSRF guard, with their tests.
2. `inspect_model`, `validate_model`, and `check_budget`.
3. The rendering engine (headless Chromium and three.js), `render_model`, and `compare_models`.
4. `optimize_model` with the visual-diff proof, and `convert_model`.
5. `screenshot_scene` with probes, and `generate_embed` with snippets that are verified to render.
6. Skills, commands, and the plugin manifests for Grok Build, Cursor, and Claude Code. Validate each against its official rules and CI checks.
7. Remote mode: Docker, the deploy script, and the runbook.
8. Tests and audit, docs, the demo, and the listing copy.
9. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, fake renders, or tools that "succeed" without doing the work. Every README claim is backed by a command you ran.

**Tests (vitest or node:test):**
- Unit tests for every tool against fixtures. Use models from the Khronos glTF-Sample-Assets and other assets **with licenses that allow redistribution only** (record each source and license in `NOTICE`).
- Deliberately broken fixtures: wrong scale, Y-up versus Z-up, a missing texture, an invalid accessor, a 50 MB texture, a non-manifold mesh.
- A deliberately broken three.js test page, one for each `probe` check.
- Golden-image tests with a tolerance.
- An MCP protocol conformance test over both transports, using the official MCP inspector or SDK client.
- An end-to-end test that installs the plugin into Grok Build and drives it in headless mode. The `grok` CLI installs from `x.ai/cli`; if that can't be installed or signed into here, say so and make the Grok Build run an owner action. Do the same for Cursor if its CLI is available.
- A type check with zero errors, lint, and a GitHub Actions workflow. Actions may be billing-locked on the owner's account, so also run everything locally and paste the results into the ledger.

**Security audit, written up in `SECURITY-REVIEW.md`:**
- A threat model for both local and remote use.
- Path traversal and symlink escape.
- SSRF, including DNS rebinding.
- Decompression bombs in Draco, meshopt, KTX2, and PNG.
- Very large accessors and buffers.
- Malicious glTF URIs (`file:`, `data:` sizes, `../`).
- Browser sandboxing for `screenshot_scene`.
- Resource limits.
- `npm audit` shows zero high or critical issues.
- A license audit of every dependency and fixture: no GPL, no NC.

**Measurements:** time per tool on the fixtures, and size reductions from `optimize_model` on 5 real models with SSIM scores. Use these in the README.

**Review:**
- Run the `code-review` skill at high effort, and the `security-review` skill if available.
- Then start a fresh subagent with none of your context. Give it this spec and the repo, and ask it to find bugs and gaps between the spec and the build.
- Fix every verified finding, and record the findings and their fixes in the ledger.

**Demo:** a 45 to 60 s MP4 of a real agent session. Example: a three.js page shows a black canvas, the agent calls `/3d-why-blank`, sees the screenshot and the probe result, fixes the code, then optimizes the 30 MB GLB to 3 MB with the side-by-side proof. If you can't drive a real Grok Build or Cursor session here, record the same flow through the MCP inspector, and make re-recording with a real agent an owner action. Also produce 4 PNG screenshots of at least 1000 px, sized for the marketplace listing.

**Listing copy:** a `listings/` folder with ready-to-paste text and assets for each venue:
- grok-build.directory, for both the plugin and the MCP server.
- The Cursor Marketplace publish form, one answer per field.
- The `xai-org/plugin-marketplace` PR: the exact `marketplace.json` entry, the files laid out by their rules, and the PR description following their template. Prepare it as a patch file, because forking is an owner action.
- grok-bot.directory as an app.

## Final report (your last message)

1. What was built, with the private repo URL and the final commit.
2. Evidence: test counts and the commands to reproduce them, the measured numbers, and the results of validating each manifest.
3. Known limits, such as unsupported formats or the cost of the remote renderer.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact command or text. Expected items:
   - Make the repo public.
   - `npm publish` the package (exact command and the npm scope it needs).
   - Deploy remote mode to Oracle (the exact script call) and connect the hostname.
   - Submit to grok-build.directory (sign in with GitHub or X).
   - Submit the Cursor Marketplace form.
   - Fork `xai-org/plugin-marketplace` and open the PR from the prepared patch.
   - Submit to grok-bot.directory as an app, once the remote URL is live.
   - Re-record the demo with a real agent if it was recorded through the inspector.
   - Run the Grok Build end-to-end check if it couldn't run here.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
