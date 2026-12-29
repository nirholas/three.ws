# @three-ws/autopilot-mcp

An MCP server that lets a three.ws agent suggest actions and carry out the ones its owner allows.

## Install

```bash
claude mcp add autopilot -e THREE_WS_API_KEY=your-key -- npx -y @three-ws/autopilot-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "autopilot": { "command": "npx", "args": ["-y", "@three-ws/autopilot-mcp"] } } }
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
| `get_autopilot_config` | Reads what the agent may do and its daily SOL limit |
| `set_autopilot_config` | Changes those limits |
| `generate_proposals` | Suggests actions from the agent's memories |
| `list_proposals` | Lists suggestions and their ids |
| `adjust_proposal` | Edits a pending suggestion |
| `dryrun_proposal` | Shows what an action would do and which checks it passes |
| `execute_proposal` | Carries out an action |
| `undo_action` | Reverses an alert or briefing |
| `dismiss_proposal` | Rejects a suggestion |
| `list_autopilot_activity` | Lists everything the agent did, newest first |
| `compute_trust` | Shows the agent's trust level from its history |

## Before you use real money

- `wallet_transfer` and `trade` actions move real SOL on Solana mainnet and cannot be undone.
- They need `confirm: true` unless the owner has pre-authorized them, and they stay within the daily SOL limit.
- Run `dryrun_proposal` first and show the owner the result.
- The server enforces the limits. This package cannot override them.

## License

Apache-2.0
