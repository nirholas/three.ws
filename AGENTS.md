# Notes for coding agents

This repository holds the three.ws SDKs, MCP servers, plugins, specs and examples. The website is not here.

## Layout

- There is no root build. Every folder with a `package.json`, `go.mod`, `*.sln` or `pyproject.toml` is its own project. Run install, build and test inside it.
- A folder's documentation is its `README.md`, or `GUIDE.md` in some packages.
- `specs/` defines the file formats and protocols. If code and spec disagree, say so instead of changing one to match the other without asking.

## Rules

- Change only the folder the task is about, and run its tests before you finish.
- Do not commit, push or publish unless the user asks.
- Never add keys, tokens or personal data, and never weaken a spending limit or a confirmation step.
- Some packages can move real money. Do not run anything that signs or sends a transaction on a live network without a clear yes from the user.
- Keep the licence and notice files of third-party code.

## Using three.ws instead of changing it

- MCP endpoint: `https://three.ws/api/mcp-studio?auth=oauth`
- Embed: see "Put a 3D avatar on a page" in [README.md](./README.md)
- Docs: https://three.ws/docs
