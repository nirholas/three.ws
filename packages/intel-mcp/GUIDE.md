# @three-ws/intel-mcp

A read-only MCP server for Solana market data from three.ws. It needs no key and makes no payments.

## Install

```bash
claude mcp add intel -- npx -y @three-ws/intel-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "intel": { "command": "npx", "args": ["-y", "@three-ws/intel-mcp"] } } }
```

Needs Node.js 22.20 or newer.

## Tools

| Tool | What it does |
|---|---|
| `smart_money_coin` | Scores a coin from 0 to 100 by who is buying it |
| `wallet_intel` | Shows one wallet's track record |
| `wallet_linkage` | Checks whether 2 to 10 wallets look controlled by the same person |
| `signal_feed` | Shows a signal feed's past accuracy and recent signals |
| `kol_leaderboard` | Ranks tracked traders by realized profit and loss |
| `kol_trades` | Lists their recent trades in one coin |

| Variable | Default |
|---|---|
| `THREE_WS_BASE` | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | `20000` |

Scores are estimates from public on-chain data. They are not financial advice, and past results do not predict future ones.

## License

Apache-2.0
