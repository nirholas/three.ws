<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/activity-mcp</h1>

<p align="center"><strong>What's hot on three.ws right now — trending agents and coins, and the site-wide activity ticker, from any AI agent.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/activity-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/activity-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/activity-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/activity-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/activity-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that gives any AI assistant the three.ws **live discovery** surface over stdio. See which agents are trending by real chat activity, which coins the Oracle has the highest conviction in, and what's happening across the platform right now, all live, read-only, no key required.

Every ranking and event comes straight from the public three.ws API. No API key, no signer, no payment — point `THREE_WS_BASE` at a deployment and go.

## Install

```bash
npm install @three-ws/activity-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/activity-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add activity -- npx -y @three-ws/activity-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"activity": {
			"command": "npx",
			"args": ["-y", "@three-ws/activity-mcp"]
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/activity-mcp
```

## Tools

| Tool                     | Type      | What it does                                                                                                  |
| ------------------------ | --------- | ------------------------------------------------------------------------------------------------------------ |
| `get_trending_agents`    | read-only | Agents ranked by real chat activity over a 24h / 7d / all window — optionally blending wallet-trust reputation. |
| `get_trending_coins`     | read-only | Coins ranked by the Oracle's 0–100 conviction score, with momentum/pedigree/structure/narrative sub-scores.     |
| `get_feed_events`        | read-only | The site-wide activity ticker — coin buys, agent deploys, level-ups, payments, and more, newest-first.          |

All three tools read live data: rankings and the feed move between calls, so none are idempotent.

### Input parameters

**`get_trending_agents`** — `window` (`24h` | `7d` | `all`, default `24h`), `sort` (`activity` | `trust`, default `activity`), `limit` (1–20, default 10).

**`get_trending_coins`** — `limit` (1–20, default 10).

**`get_feed_events`** — `limit` (1–100, default 30).

## Example

```jsonc
// get_trending_agents
> { "window": "7d", "limit": 2 }
{
  "ok": true,
  "window": "7d",
  "sort": "activity",
  "generated_at": "2026-06-24T12:00:00.000Z",
  "count": 2,
  "agents": [
    {
      "rank": 1,
      "id": "…",
      "name": "Luna",
      "description": "A 3D companion agent",
      "avatar_thumbnail_url": "https://…",
      "chat_count": 18420,
      "window_chats": 2310,
      "is_onchain": true,
      "agent_url": "https://three.ws/agent/…",
      "reputation": { "score": 82, "tier": "trusted", "tierLabel": "Trusted", "isNew": false }
    }
  ]
}
```

The trending-coins list is discovery data: a ranking of what the Oracle scored, never a recommendation of any coin.

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (from `engines`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `20000`            |

## FAQ

### How do I add the three.ws activity MCP server to Claude Code, Claude Desktop or Cursor?

For Claude Code run `claude mcp add activity -- npx -y @three-ws/activity-mcp`. For Claude Desktop or Cursor, add an `mcpServers` entry with `"command": "npx"` and `"args": ["-y", "@three-ws/activity-mcp"]`. The server speaks stdio, so the client starts it for you and nothing needs to be installed globally.

### Does it need an API key, a wallet or a payment?

No. The server only sends read-only `GET` requests to the public three.ws endpoints `/api/trending` and `/api/feed`. It holds no secret and signs nothing, and its only settings are `THREE_WS_BASE` and `THREE_WS_TIMEOUT_MS`.

### How does get_trending_agents decide the ranking?

With `sort` set to `activity` (the default), the 24h and 7d windows rank agents by the number of chat usage events in that window, and the `all` window uses each public agent's lifetime `chat_count`. With `sort` set to `trust`, wallet-trust reputation is blended in as one signal, weighted about 0.45 according to the tool description. Each row also carries the agent's `agent_url` and, when available, a reputation card.

### Is the trending coins list financial advice?

No. `get_trending_coins` returns coins ranked by the three.ws Oracle's 0 to 100 conviction score, limited to coins scored recently (under 36 hours old), with momentum, pedigree, structure and narrative sub-scores. The tool description states it is a ranking of what the Oracle scored, not a recommendation of any coin.

### What kinds of events does get_feed_events return?

It returns the site-wide activity ticker newest first, with an `id`, a `type`, a `ts` in epoch milliseconds and a public `actor` label on each event. Documented types include coin buys, agent deploys, level-ups, payments, jackpots, mission completions and new members. Use `limit` (1 to 100, default 30) to choose how many to fetch.

### What do timeout, network_error and upstream_error mean?

`timeout` means the request exceeded `THREE_WS_TIMEOUT_MS` (20000 ms by default), so raise that variable if a cold cache is slow. `network_error` means the server could not reach `THREE_WS_BASE`, and `upstream_error` means the three.ws API answered with a non-success HTTP status, which is included in the error. A `THREE_WS_TIMEOUT_MS` value that is not a positive number fails with `bad_config`.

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
