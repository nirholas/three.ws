# chatgpt-plugin

The package we upload to the OpenAI plugin directory, and the contract its tools keep.

- `three-ws/` is the package: listing, server address, skills and icons.
- `tool-metadata.lock.json` lists the tools and inputs that published versions rely on.
- `dist/` holds the built ZIP and is not committed.

Run `npm run plugin:check` after any change here or in `api/_mcp-plugin/`. The full runbook is [docs/chatgpt-plugin.md](../docs/chatgpt-plugin.md).
