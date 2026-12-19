# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot, Grok Build and others) working in this repository.

## What this is

The three.ws 3D Toolkit is an MCP server (`@three-ws/3d-toolkit`, CLI `three-ws-3d-toolkit`) plus a plugin for
Claude Code, Grok Build and Cursor. It renders, inspects, validates, optimizes, converts and embeds
glTF/GLB/OBJ/STL/PLY models, and diagnoses blank three.js canvases on a running page. The same repository is the
npm package, the plugin (`.claude-plugin/`, `.grok-plugin/`, `.cursor-plugin/`, `.mcp.json`, `skills/`,
`commands/`) and the Docker image for the hosted server.

## Setup and commands

Node.js 20.19 or later. Run from the repo root.

```bash
npm ci
npx playwright-core install chromium-headless-shell   # headless Chromium for rendering, once
npm run typecheck      # tsc --noEmit
npm run lint           # eslint .
npm run build          # tsc -p tsconfig.build.json, then scripts/postbuild.mjs (dist/)
npm run test:unit      # vitest project "unit": sandbox, SSRF, bombs, inspect, pipeline, HTTP, manifests
npm run test:render    # vitest project "render": needs Chromium; golden images, probe pages, embeds, stdio
npm test               # both projects
npm start              # node dist/cli.js (stdio MCP server)
npm run start:http     # node dist/cli.js --http (127.0.0.1:8787)
```

Other scripts: `npm run fixtures` regenerates `test/fixtures/made/` (deterministic), `npm run audit:licenses`
rewrites `docs/LICENSES.md`, and `node scripts/bench.mjs` (after a build) downloads Khronos sample models into
`bench/models/` and rewrites `bench/RESULTS.md`. The benchmark is slow (minutes per large model on a CPU); don't
run it unless asked. CI (`.github/workflows/ci.yml`) runs typecheck, lint, build, unit tests, the licence audit
and `npm audit --audit-level=high` on Node 20, 22 and 24, then the render tests on Node 22.

## Code map

- `src/cli.ts`: argument parsing, stdio / `--http` / `--remote`, `install-browser`
- `src/server.ts`: MCP server, tool registration, progress notifications
- `src/config.ts`: `DEFAULT_LIMITS` and `REMOTE_LIMITS` (sizes, timeouts, render caps) and mode config
- `src/tools/`: one module per tool. `analyze.ts` backs `inspect_model`; the others match their tool names
- `src/io/`: model sources (files and URLs), glTF loading, OBJ/STL/PLY conversion, image header sizing
- `src/render/`: headless Chromium engine, warm page pool (up to 50 jobs per page), image composition and SSIM
- `src/security/paths.ts`: the workspace sandbox (`Workspace`); `src/security/ssrf.ts`: `guardedFetch` with pinned DNS
- `src/http/server.ts`: Streamable HTTP transport, Host/Origin checks, rate limits, landing page
- `src/stdio-guard.ts`: routes console output to stderr in stdio mode
- `renderer/render.js`, `renderer/render.html`: browser side of the renderer (three.js r187, virtual origin)
- `renderer/probe.js`: blank-canvas checks injected into the page under test
- `workers/draco-decode.mjs`: Draco decoding in a separate, killable process
- `skills/*/SKILL.md`, `commands/*.md`: the plugin's skills and slash commands
- `test/unit/`, `test/render/`: tests; `test/pages/`: one deliberately broken page per probe check;
  `test/fixtures/`: Khronos samples and generated models; `test/golden/`: golden images
- `docs/BUILD-NOTES.md`: decisions, results and review findings; read it before changing behavior

## Conventions

- ESM TypeScript with `.js` extensions in relative imports. Keep `npm run typecheck`, `npm run lint` and the
  tests passing, and add a test with any behavior change. A new probe check gets a broken page in `test/pages/`.
- In stdio mode stdout is the MCP channel. Never write to stdout from server code; log to stderr.
- Every file path goes through the workspace sandbox in `src/security/paths.ts`, and every network fetch through
  `guardedFetch` in `src/security/ssrf.ts`. Don't add direct `fs` access to user paths or direct `fetch` calls.
- Check sizes before decoding (see `src/config.ts` limits); never decode a model or image of unknown size.
- The renderer's browser must not reach the network: model bytes are served to it by Node.
- Heavy modules (Playwright, sharp, glTF-Transform, the validator) are lazy-loaded so the server answers
  `initialize` quickly (Grok Build gives a stdio server 30 s, `npx` download included).
- Name, description and version must match across `package.json`, `.mcp.json` and the three plugin manifests, and the
  version also in `server.json` (the Official MCP Registry entry, whose `name` is `package.json`'s `mcpName`);
  `test/unit/manifests.test.ts` checks this, validates `server.json` against the registry schema, and checks the
  skill and command formats.
- Test models must be CC0 or CC-BY 4.0 and listed in `NOTICE`. Generated fixtures come from
  `scripts/make-fixtures.mjs`; don't hand-edit them.
- Numbers in the README come from `bench/RESULTS.md` or `docs/BUILD-NOTES.md`. Don't add numbers that no
  command produced.
- The package has no install scripts (`preinstall`, `install`, `postinstall`, `prepare`); keep it that way.
