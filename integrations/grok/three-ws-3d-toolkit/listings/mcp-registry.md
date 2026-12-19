# Official MCP Registry (registry.modelcontextprotocol.io)

Lists the server as `io.github.nirholas/three-ws-3d-toolkit`, the same GitHub namespace as the other three.ws servers (https://registry.modelcontextprotocol.io/?q=io.github.nirholas). The entry is `server.json` at the repo root: the npm package (stdio, `npx`) plus the hosted endpoint `https://3d-toolkit.three.ws/mcp` as a remote.

Prerequisite: `@three-ws/3d-toolkit` is on npm at the version in `server.json`. The registry checks that the published `package.json` has `"mcpName": "io.github.nirholas/three-ws-3d-toolkit"`; it is in `package.json` from 0.1.0 on, so publish npm first and the registry accepts that version.

From the repo root, signed in to GitHub as `nirholas` (the namespace owner):

```bash
mcp-publisher login github      # device-code sign-in; proves control of io.github.nirholas/*
mcp-publisher publish           # reads ./server.json
```

Check: `curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.nirholas/three-ws-3d-toolkit"` lists version 0.1.0.

On each release, bump `version` in `server.json` (top level and `packages[0].version`) together with `package.json`, `.mcp.json` and the plugin manifests; `test/unit/manifests.test.ts` fails when they disagree and validates `server.json` against the vendored registry schema (`test/vendor/mcp-server.schema.json`).
