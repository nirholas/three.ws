# Official MCP Registry (registry.modelcontextprotocol.io)

Lists the server as `io.github.nirholas/three-ws-3d-toolkit`, in the `io.github.nirholas` namespace that the maintainer's other registry entries use. Listed: published 2026-12-20 at 0.1.1 with `mcp-publisher publish` (status active, latest); the search below returns it with the npm package and the hosted remote. The entry is `server.json` at the repo root: the npm package (stdio, `npx`) plus the hosted endpoint `https://3d-toolkit.three.ws/mcp` as a remote.

Prerequisite (met): `@three-ws/3d-toolkit` is on npm at the version in `server.json` (0.1.1). The registry checks that the published `package.json` has `"mcpName": "io.github.nirholas/three-ws-3d-toolkit"`, and `npm view @three-ws/3d-toolkit@0.1.1 mcpName` returns it (checked 2026-12-20).

Checked 2026-12-19: `server.json` validates against its `$schema` (`2025-12-11`; the description is 100 characters, the schema maximum), and `mcp-publisher validate` (v1.8.41) prints "server.json is valid".

From the repo root, signed in to GitHub as `nirholas` (the namespace owner):

```bash
mcp-publisher login github      # device-code sign-in; proves control of io.github.nirholas/*
mcp-publisher publish           # reads ./server.json
```

Check: `curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/three-ws-3d-toolkit"` lists version 0.1.1.

On each release, bump `version` in `server.json` (top level and `packages[0].version`) together with `package.json`, `.mcp.json` and the plugin manifests; `test/unit/manifests.test.ts` fails when they disagree and validates `server.json` against the vendored registry schema (`test/vendor/mcp-server.schema.json`).
