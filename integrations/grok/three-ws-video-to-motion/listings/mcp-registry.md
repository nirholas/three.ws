# Official MCP Registry (registry.modelcontextprotocol.io)

The entry is `server.json` at the repository root: the hosted server `https://motion.three.ws/mcp` as a remote
(Streamable HTTP, no sign-in), named `io.github.nirholas/three-ws-video-to-motion`. There is no package entry; the
server is hosted, not installed.

Checked 2026-12-21: `mcp-publisher validate` (v1.8.41) prints "server.json is valid". Not published yet.

From the repository root, signed in to GitHub as `nirholas` (the namespace owner):

```bash
mcp-publisher login github      # device-code sign-in; proves control of io.github.nirholas/*
mcp-publisher publish           # reads ./server.json
```

Check: `curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=video-to-motion"` lists version 0.1.0.

A published version cannot be changed. On each release, bump `version` here together with `pyproject.toml` and
`src/v2m/__init__.py`.
