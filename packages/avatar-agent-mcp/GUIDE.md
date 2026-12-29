# @three-ws/avatar-agent

An MCP server that gives an AI agent a 3D avatar, a voice and an optional Solana wallet. It also checks and shrinks any GLB model.

## Install

```bash
claude mcp add avatar-agent -- npx -y -p @three-ws/avatar-agent three-avatar-agent-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "avatar-agent": { "command": "npx", "args": ["-y", "-p", "@three-ws/avatar-agent", "three-avatar-agent-mcp"] } } }
```

Needs Node.js 22.20 or newer.

## Tools

| Group | Tools |
|---|---|
| Any GLB | `inspect_glb`, `validate_glb`, `optimize_glb`, `thumbnail_glb`, `viewer_url` |
| Avatar | `list_avatars`, `list_animations`, `spawn_avatar`, `dress_avatar`, `render_avatar`, `generate_avatar`, `speak` |
| Wallet | `wallet_create`, `wallet_balance`, `wallet_send_preview`, `wallet_send` |
| pump.fun | `pump_snapshot`, `pump_buy_quote`, `pump_buy`, `pump_collect_preview`, `pump_collect_fees` |
| Names | `ens_sns_resolve` |

## Settings

The GLB and avatar tools need no key.

| Variable | Needed for |
|---|---|
| `NVIDIA_API_KEY` or `OPENAI_API_KEY` | `speak` |
| `REPLICATE_API_TOKEN` | `generate_avatar` |
| `SOLANA_SECRET_KEY` | wallet and pump.fun tools that sign |
| `SOLANA_RPC_URL` | your own Solana RPC |
| `MAX_SOL_PER_TX` | most SOL one transaction may move, default `0.5` |
| `REQUIRE_CONFIRM` | default on, refuses to spend without `confirm: true` |

## Before you use real money

`wallet_send`, `pump_buy` and `pump_collect_fees` send real transactions that cannot be undone. Run the matching preview or quote first. Use a separate wallet that holds only what you can afford to lose.

## License

Apache-2.0
