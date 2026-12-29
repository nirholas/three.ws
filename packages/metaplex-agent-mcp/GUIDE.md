# @three-ws/metaplex-agent-mcp

An MCP server that puts an AI agent on Solana. It mints a Metaplex Core asset and registers the agent's EIP-8004 identity, so the agent gets its own on-chain wallet. You sign with your own key or browser wallet.

## Install

```bash
claude mcp add metaplex-agent -- npx -y @three-ws/metaplex-agent-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "metaplex-agent": { "command": "npx", "args": ["-y", "@three-ws/metaplex-agent-mcp"] } } }
```

Needs Node.js 22.20 or newer.

## Tools

| Tool | What it does |
|---|---|
| `preview_agent_mint` | Shows the documents and cost. Sends nothing |
| `mint_onchain_agent` | Mints and registers with your configured key. Needs `confirm: true` |
| `prepare_agent_mint` | Builds the same mint for Phantom, Solflare or another wallet to sign |
| `send_signed_transaction` | Sends what the wallet signed |
| `preview_agent_identity`, `register_agent_identity` | Registers an asset you already minted |
| `get_onchain_agent`, `list_onchain_agents` | Reads registered agents |
| `agent_wallet` | Shows a wallet's address and SOL balance |
| `build_registration` | Builds the registration document offline |

## Cost

About 0.007 SOL in rent and network fees. three.ws adds no fee. Devnet is free, so rehearse there first with `network: "devnet"`. A mint cannot be undone.

| Variable | Default |
|---|---|
| `SOLANA_SECRET_KEY` | only for `mint_onchain_agent` and `register_agent_identity` |
| `SOLANA_RPC_URL` | the public endpoint for the network |
| `METAPLEX_AGENT_NETWORK` | `mainnet` |
| `REQUIRE_CONFIRM` | `true` |

To mint from your own code, import from `@three-ws/metaplex-agent-mcp/lib`.

## License

Apache-2.0
