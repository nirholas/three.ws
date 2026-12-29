# @three-ws/trading-mcp

An MCP server that quotes and fills Solana swaps from a three.ws agent wallet, within limits the owner sets.

## Install

```bash
claude mcp add trading -e THREE_WS_API_KEY=your-key -- npx -y @three-ws/trading-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "trading": { "command": "npx", "args": ["-y", "@three-ws/trading-mcp"] } } }
```

Needs Node.js 22.20 or newer.

| Variable | Default |
|---|---|
| `THREE_WS_API_KEY` | required, the agent owner's three.ws API key or OAuth token |
| `THREE_WS_BASE` | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | `60000` |

## Tools

| Tool | What it does |
|---|---|
| `list_positions` | Lists what the wallet holds, with cost and unrealized profit or loss |
| `quote_trade` | Shows price, fees, price impact and any limit the trade would break. Sends nothing |
| `execute_trade` | Fills the trade. Needs `confirm: true` |

## Before you use real money

- `execute_trade` moves real funds and cannot be undone. Trades can lose money.
- Always run `quote_trade` first and get a yes from the owner.
- The key needs the `wallet:trade` permission, and the owner must have signed the real-funds agreement.
- The server applies a per-trade cap, a daily budget, a price-impact limit, token safety checks and a kill switch.
- Pass the same `idempotencyKey` on a retry so a trade cannot fill twice.

## License

Apache-2.0
