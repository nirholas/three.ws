<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/intel-mcp</h1>

<p align="center"><strong>Read the market the way the smart money does — smart-money scoring, wallet intel, signal feeds, KOL trades, and the copy-trade directory, from any AI agent.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/intel-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/intel-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/intel-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/intel-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/intel-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that gives AI assistants and trading agents the three.ws **market-intelligence** surface over stdio, in <!-- mcp-count:intel-mcp.tools -->7<!-- /mcp-count --> read-only tools. Judge a coin by *who* is buying it, pull a wallet's realized reputation, read a signal feed's proven accuracy, rank KOL traders, and browse the copy-trade Smart Money directory. All data is live and no key is required.

Every score, signal, and ranking comes straight from the public three.ws API. No API key, no signer, no payment — point `THREE_WS_BASE` at a deployment and go.

## Install

```bash
npm install @three-ws/intel-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/intel-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add intel -- npx -y @three-ws/intel-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"intel": {
			"command": "npx",
			"args": ["-y", "@three-ws/intel-mcp"]
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/intel-mcp
```

## Tools

| Tool                 | Type      | What it does                                                                                                  |
| -------------------- | --------- | ------------------------------------------------------------------------------------------------------------ |
| `smart_money_coin`   | read-only | Score a coin by WHO is net-buying it — 0–100 smart-money score, reputable buyers, funder clusters, sybil flag. |
| `wallet_intel`       | read-only | One wallet's realized reputation: score, win rate, behavioral labels, and its funder cluster.                  |
| `wallet_linkage`     | read-only | Cross-check 2-10 Solana wallets for shared control: 0-100 same-controller score per pair, with evidence.       |
| `signal_feed`        | read-only | A signal feed's proven accuracy (hit-rate, realized/follower ROI) and recent emissions with on-chain proof.    |
| `kol_leaderboard`    | read-only | Rank tracked KOL traders by realized P&L over a 7d / 30d window.                                               |
| `kol_trades`         | read-only | Recent KOL trades on a specific mint, across the tracked KOL set.                                              |
| `copy_smart_wallets` | read-only | Browse the ranked copy-trade Smart Money directory — filter by chain, category, and sort.                      |

All seven tools read live data: scores, feeds, and rankings move between calls, so none are idempotent.

### Input parameters

**`smart_money_coin`** — `mint` (required), `network` (`mainnet` | `devnet`, default `mainnet`).

**`wallet_intel`** — `wallet` (required), `network` (`mainnet` | `devnet`, default `mainnet`).

**`wallet_linkage`**: `addresses` (required, array of 2-10 Solana addresses).

**`signal_feed`** — `slug` (required), `network` (`mainnet` | `devnet`, default `mainnet`).

**`kol_leaderboard`** — `window` (`7d` | `30d`, default `7d`), `limit` (1–100, default 25).

**`kol_trades`** — `mint` (required), `limit` (1–100, default 20).

**`copy_smart_wallets`** — `chain` (`sol` | `bsc`), `category` (`smart_money` | `launchpad` | `kol` | `sniper`), `sort` (`profit` | `pnl` | `winrate` | `followers` | `score`, default `score`), `q` (text), `limit` (1–100, default 30), `offset` (default 0).

## Example

```jsonc
// copy_smart_wallets
> { "chain": "sol", "sort": "winrate", "limit": 3 }
{
  "ok": true,
  "count": 3,
  "total": 412,
  "offset": 0,
  "limit": 3,
  "has_more": true,
  "facets": { "byChain": { "sol": 300, "bsc": 112 }, "byCategory": { "smart_money": 180, "kol": 90 } },
  "wallets": [
    { "address": "…", "chain": "sol", "categories": ["smart_money"], "score": 94, "win_rate_30d": 0.71, "realized_profit_30d_usd": 182000, "follow_count": 1240 }
  ]
}
```

```jsonc
// smart_money_coin
> { "mint": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump" }
{
  "ok": true,
  "mint": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump",
  "network": "mainnet",
  "computed": true,
  "smart_money_score": 78,
  "reputable_buyers": 12,
  "sybil_flag": false,
  "sybil_share": 0.18,
  "wallets": [ /* reputable buyers with realized_score, win_rate, labels */ ],
  "clusters": [ /* funder clusters in the book */ ]
}
```

`computed: false` on a coin or wallet means the smart-money graph has no on-chain history for it yet — that's an honest "not enough data", not a failure.

```jsonc
// wallet_linkage
> { "addresses": ["FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump", "11111111111111111111111111111111"] }
{
  "ok": true,
  "addresses": ["FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump", "11111111111111111111111111111111"],
  "pairs": [
    {
      "a": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump",
      "b": "11111111111111111111111111111111",
      "score": 0,
      "band": "none",
      "topSignal": null,
      "signals": [],
      "evidence": []
    }
  ],
  "complete": true
}
```

`complete: false` on the response means at least one address's history walk hit its time or request budget before finishing: scores are still real signals, just possibly based on partial history.

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `20000`            |

## FAQ

### How do I install intel-mcp in Claude Code, Claude Desktop or Cursor?
In Claude Code run `claude mcp add intel -- npx -y @three-ws/intel-mcp`. In Claude Desktop or Cursor add an `intel` entry under `mcpServers` with `command: "npx"` and `args: ["-y", "@three-ws/intel-mcp"]`. It runs over stdio and needs no environment variables.

### Does it need an API key, a wallet or a payment?
No. All <!-- mcp-count:intel-mcp.tools -->7<!-- /mcp-count --> tools are read-only calls to the public three.ws API, and the server sends no authorization header, holds no signer and makes no payment. The only settings are the optional `THREE_WS_BASE` and `THREE_WS_TIMEOUT_MS`.

### What is the difference between smart_money_coin and wallet_intel?
`smart_money_coin` takes a token mint and scores it from 0 to 100 by who is net-buying it, with the reputable buyers, funder clusters and a sybil flag. `wallet_intel` takes one wallet and returns its realized reputation: score, win rate, behavioral labels and funder cluster. Both read the same smart-money endpoint.

### How do I check whether several wallets are controlled by the same person?
Call `wallet_linkage` with 2 to 10 Solana addresses. Each pair gets a 0 to 100 same-controller score with a band and the on-chain evidence that triggered it, such as a shared fee payer or a shared first funder. If `complete` is `false`, at least one history walk hit its time or request budget, so the scores may rest on partial history.

### What does `computed: false` mean?
It means the smart-money graph has no on-chain history for that coin or wallet yet. It is an honest "not enough data" answer, not an error.

### How is this different from copy-mcp?
`intel-mcp` is read-only and keyless: it finds who is worth following through `copy_smart_wallets`. [`@three-ws/copy-mcp`](https://www.npmjs.com/package/@three-ws/copy-mcp) is account-scoped and needs `THREE_WS_API_KEY`: it manages the follows, guard rules and copy-intent inbox once you have picked a leader.

### Why does a call return `upstream_error` or `timeout`?
`upstream_error` means the three.ws API answered with an HTTP error, and the `status` field carries the code. `timeout` means no answer arrived within `THREE_WS_TIMEOUT_MS` (default 20000 ms), so retry or raise it. A `network_error` means the request never reached `THREE_WS_BASE`, so check connectivity.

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
