<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/tutor-mcp</h1>

<p align="center"><strong>Manage a Pay-As-You-Learn tutoring session from any AI agent — read its itemized running tab and close it for an attested invoice.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/tutor-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/tutor-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/tutor-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/tutor-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/tutor-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server, run over stdio, for developers and AI agents that need to read and close the three.ws **Pay-As-You-Learn tutor ledger**. It reads a tutoring session's itemized tab (one line item per answered question, with per-item cost and a running total) and closes the session to seal an attested invoice.

The tutor bills per answered question; **this server's tools are free**. Viewing the running tab and closing the session never charge the learner — a learner must never pay to see what they owe or to end the session. Sessions are addressed by an opaque `sessionId`, so no API key and no signer are required — point `THREE_WS_BASE` at a deployment and go.

## Install

```bash
npm install @three-ws/tutor-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/tutor-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add tutor -- npx -y @three-ws/tutor-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"tutor": {
			"command": "npx",
			"args": ["-y", "@three-ws/tutor-mcp"]
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/tutor-mcp
```

## Tools

| Tool            | Type  | What it does                                                                                                                  |
| --------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------- |
| `load_session`  | read  | Read a session's itemized running tab by `sessionId` — line items (question, level, tokens, cost), status, and running total. |
| `close_session` | write | Finalize a session and return its attested invoice — seals the ledger with a SHA-256 attestation and locks further billing.    |

Both tools are **free** and move no funds: the per-question answers are the paid action (handled elsewhere). `load_session` reads live data — the tab grows as questions are billed, so it is not idempotent. `close_session` mutates state (open → closed) but is itself idempotent: re-closing returns the same itemized total.

### Input parameters

**`load_session`** — `sessionId` (required, ≤100 chars).

**`close_session`** — `sessionId` (required, ≤100 chars).

## Example

```jsonc
// load_session
> { "sessionId": "learn-abc123" }
{
  "ok": true,
  "sessionId": "learn-abc123",
  "status": "open",
  "createdAt": "2026-06-24T03:40:00.000Z",
  "questionCount": 2,
  "lineItems": [
    { "n": 1, "question": "What is a Solana PDA?", "level": "intro", "outputTokens": 180, "costAtomics": 10000, "costUsd": "0.010000", "at": "2026-06-24T03:41:00.000Z" },
    { "n": 2, "question": "How do CPIs work?", "level": "intro", "outputTokens": 220, "costAtomics": 10000, "costUsd": "0.010000", "at": "2026-06-24T03:42:00.000Z" }
  ],
  "totalAtomics": 20000,
  "totalUsd": "0.020000"
}
```

```jsonc
// close_session
> { "sessionId": "learn-abc123" }
{
  "ok": true,
  "sessionId": "learn-abc123",
  "createdAt": "2026-06-24T03:40:00.000Z",
  "closedAt": "2026-06-24T03:45:00.000Z",
  "questionCount": 2,
  "lineItems": [ /* same itemized line items */ ],
  "totalAtomics": 20000,
  "totalUsd": "0.020000",
  "attestation": "sha256:…"
}
```

A `sessionId` with no stored history returns an empty open session (`questionCount: 0`) rather than an error — an honest "nothing billed yet", not a failure.

## Requirements

- **Node.js ^22.20.0 or >= 24.5.0** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `20000`            |

## FAQ

### How do I add the tutor MCP server to Claude Code, Claude Desktop or Cursor?

For Claude Code run `claude mcp add tutor -- npx -y @three-ws/tutor-mcp`. For Claude Desktop or Cursor add an `mcpServers` entry with `command: "npx"` and `args: ["-y", "@three-ws/tutor-mcp"]`, as shown in Quick start. The server speaks MCP over stdio and registers two tools.

### Does it need an API key, a wallet or a signer?

No. Sessions are addressed by an opaque `sessionId`, and the server holds no secret and signs nothing. The only settings are `THREE_WS_BASE` (default `https://three.ws`) and `THREE_WS_TIMEOUT_MS` (default `20000`).

### Does viewing or closing a session cost anything?

No. Both `load_session` and `close_session` are free and move no funds. The learner is billed per answered question when the answer is produced, which happens outside this server. Closing only seals the ledger, and the line items carry costs in USDC atomics plus a `$x.xxxxxx` string.

### What does close_session actually do?

It posts `action: "end"` for the `sessionId` to the three.ws tutor session endpoint. The session status becomes `closed`, a SHA-256 attestation is stamped over the line items and total, and no further questions can be billed to it. Calling it again on a closed session returns the same total.

### What happens if I load a session id that does not exist?

You get an empty open session with `questionCount: 0` and a total of `0.000000`, not an error. Treat that as "nothing billed yet". A real failure (network, timeout or an HTTP error) comes back as `ok: false` with an `error` code such as `timeout`, `network_error` or `upstream_error`.

### Can this server start a tutoring session or ask the tutor a question?

No. It only reads and closes the ledger. Answering questions is the paid action and is handled by the three.ws tutor itself, not by this package.

### Can I point it at my own deployment?

Yes. Set `THREE_WS_BASE` to the base URL of a deployment that serves `/api/tutor/session`, for example when self-hosting or testing a preview. A trailing slash is stripped.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0, see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite — 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>
