# Contributing

Thanks for helping improve the three.ws 3D Toolkit.

## Getting set up

You need Node.js 20.19 or later.

```bash
npm ci
npx playwright-core install chromium-headless-shell
npm run typecheck && npm run lint && npm run build
npm run test:unit
npm run test:render
```

Rendering runs on the CPU (SwiftShader), so the render tests need no GPU, but they are slow: they run one browser
at a time. To try your build in an agent, point an MCP client at `node <repo>/dist/cli.js` (stdio), or run
`npm run start:http` and connect to `http://127.0.0.1:8787/mcp`.

[AGENTS.md](AGENTS.md) has a code map and the project's conventions, and
[docs/BUILD-NOTES.md](docs/BUILD-NOTES.md) explains why things are the way they are.

## Pull requests

- Add or update tests for any behavior change. A new blank-canvas probe check needs a deliberately broken page in
  `test/pages/` and a test that finds it.
- Make sure `npm run typecheck`, `npm run lint`, `npm run test:unit` and, for rendering, probe, embed or transport
  changes, `npm run test:render` pass.
- Keep file access inside the workspace sandbox and network access behind the SSRF guard (see AGENTS.md).
- Don't print to stdout from server code: in stdio mode it is the MCP channel.
- Test models must be CC0 or CC-BY 4.0, listed in [NOTICE](NOTICE). Prefer generating a small model in
  `scripts/make-fixtures.mjs` over committing a large one.
- Keep the version, name and description in step across `package.json`, `.mcp.json` and the plugin manifests, and the version in `server.json` (top level and `packages[0]`).
- Don't add benchmark or timing numbers to the docs unless a command in the repo produced them.

## Reporting problems

Open an issue with the tool you called, its arguments, the tool's output and, if you can share it, a link to the
model or a minimal page. Remove private paths and secrets first. For security problems, follow
[SECURITY.md](SECURITY.md) instead.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
