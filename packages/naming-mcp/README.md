<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/naming-mcp</h1>

<p align="center"><strong>The on-chain identity layer for AI agents: resolve .sol names and check agent names on three.ws.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/naming-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/naming-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/naming-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/naming-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/naming-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server that gives any AI assistant the three.ws **naming and identity** layer over stdio, for developers whose agents need to read Solana names. It resolves a Solana `.sol` name to the wallet that owns it, maps a wallet back to its primary name, and checks whether a `*.threews.sol` agent handle is still free to claim.

This is the three.ws identity layer: where avatars give your agent a *face* and scenes give it a *world*, names give it an *identity*. A `*.threews.sol` subdomain showcases an agent profile at `https://three.ws/u/<label>`, and claiming one gives your agent a name. No API key, no signer, no payment: every call hits the public `/api/sns` and `/api/threews/subdomain` endpoints, backed by the Solana Name Service (SNS) on mainnet.

> **Note:** minting a `*.threews.sol` subdomain is the **authenticated write path** on the three.ws HTTP API. This MCP server exposes the public **resolution + availability** reads; once you find a free handle, claim it from your three.ws account.

## Install

```bash
npm install @three-ws/naming-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/naming-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add naming -- npx -y @three-ws/naming-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"naming": {
			"command": "npx",
			"args": ["-y", "@three-ws/naming-mcp"]
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/naming-mcp
```

## Tools

| Tool                   | Type      | What it does                                                                                  |
| ---------------------- | --------- | -------------------------------------------------------------------------------------------- |
| `sns_resolve`          | read-only | Resolve a `.sol` name to the base58 wallet that owns it.                                     |
| `sns_reverse`          | read-only | Reverse-lookup a wallet to its primary `.sol` name.                                          |
| `threews_availability` | read-only | Check whether `<label>.threews.sol` is free to claim as a three.ws agent identity.            |

All three are live public reads against Solana mainnet. A `.sol` name with no owner (or a wallet with no favorite name) returns `resolved: false`, a routine, expected answer and not an error.

### Input parameters

**`sns_resolve`**: `name` (required: a `.sol` label, subdomain, or full name with or without the trailing `.sol`).

**`sns_reverse`**: `address` (required: a base58 Solana public key).

**`threews_availability`**: `label` (required: the handle to check, e.g. `nick` for `nick.threews.sol`; 1-63 chars of `[a-z0-9-]`).

## Example

```jsonc
// sns_resolve
> { "name": "bonfida" }
{
  "ok": true,
  "name": "bonfida.sol",
  "address": "Fw1ETanDZafof7xEULsnq9UY6o71Tpds89tNwPkWLb1v",
  "resolved": true
}

// threews_availability
> { "label": "test" }
{
  "ok": true,
  "full": "test.threews.sol",
  "label": "test",
  "available": true,
  "owner": null,
  "on_chain_check": "ok",
  "showcase_url": null
}
```

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `20000`            |

## FAQ

### How do I resolve a .sol name from Claude Code, Claude Desktop or Cursor?
Add the server with `claude mcp add naming -- npx -y @three-ws/naming-mcp` (Claude Code), or an `mcpServers` entry with `"command": "npx"` and `"args": ["-y", "@three-ws/naming-mcp"]` (Claude Desktop, Cursor). Then ask the assistant to call `sns_resolve` with a name such as `nick.threews` or `nick.threews.sol`. The trailing `.sol` is optional.

### Does naming-mcp need an API key, a wallet or a payment?
No. All three tools are read-only calls to the public three.ws `/api/sns` and `/api/threews/subdomain` endpoints, so the client holds no key, signs nothing and pays nothing. The only settings are `THREE_WS_BASE` (default `https://three.ws`) and `THREE_WS_TIMEOUT_MS` (default `20000`).

### How do I look up the .sol name for a wallet address?
Call `sns_reverse` with the base58 Solana public key as `address`. It returns the wallet's primary (favorite) `.sol` name. A wallet with no favorite name returns `resolved: false`, which is a normal answer and not an error.

### Can this server register a .sol name or claim a *.threews.sol handle?
No. It only reads. Minting a `*.threews.sol` subdomain is an authenticated write on the three.ws HTTP API, so use `threews_availability` here to confirm a handle is free and then claim it from your three.ws account.

### How do I check whether a three.ws agent handle is free?
Call `threews_availability` with a `label` of 1-63 lowercase letters, digits or hyphens, for example `nick` for `nick.threews.sol`. It returns `available`, the current `owner` wallet if the handle is taken, and a `showcase_url` for a claimed handle. If `on_chain_check` is `unavailable`, the Solana RPC was degraded and the availability answer was not confirmed on chain, so retry.

### Does it work on devnet or other chains?
No. `sns_resolve` and `sns_reverse` are documented as mainnet only, and the server resolves Solana Name Service (`.sol`) names exclusively. It does not resolve names on other chains.

## Developing in the monorepo

`sns_resolve` is authored with `@three-ws/tool-sdk`, which is private and never
published. So that this package installs for everyone, `src/vendor/tool-sdk/`
carries a byte-identical copy of the SDK's sources instead of a dependency on
it. Edit the SDK in `packages/tool-sdk/src/`, never the copy, then resync:

```bash
npm run vendor:tool-sdk   # recopy the SDK into src/vendor/tool-sdk
npm run check:vendored    # fails on drift between the SDK and the copy
```

Tests, from the repo root:

```bash
node --test "packages/naming-mcp/test/**/*.test.mjs"
```

`test/registration.test.mjs` checks the tool surface offline.
`test/packed-install.test.mjs` packs the tarball, installs it into an empty
directory with no workspace, and lists the tools over stdio, which proves the
published package resolves every dependency from the npm registry.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0. See [LICENSE](./LICENSE).

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite: 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>
