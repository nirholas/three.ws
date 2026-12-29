---
description: Configure the @three-ws/mcp-server in Claude Desktop, Claude Code, or Cursor — outputs the exact JSON snippet and optionally writes it to your config file.
---

You are helping the user add the `@three-ws/mcp-server` to their MCP client config. Follow these steps precisely:

## Step 1 — Detect OS and find the config file

Check the user's platform:

- **macOS Claude Desktop:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows Claude Desktop:** `%APPDATA%\Claude\claude_desktop_config.json`
- **Claude Code (project):** `.mcp.json` in the current working directory
- **Claude Code (global):** run `claude mcp add --scope user 3d-agent -- npx -y @three-ws/mcp-server` instead of editing a file
- **Cursor:** `~/.cursor/mcp.json`

Use `uname -s` or `$OS` to detect the platform. Check which of these files already exists with the shell.

## Step 2 — Ask what they want to set

All of these are optional. Ask in a single message:

1. **three.ws API key** — needed to make or rig a model. Free, from three.ws/dashboard/api.
2. **Solana receiving address** — only if they want to collect the USDC paid for tools. It is a public address and does not pay for anything. If unset, payments go to three.ws. Say this to the user.
3. **Helius API key** — adds token data to `pump_snapshot`.

Never ask for a private key or seed phrase.

## Step 3 — Generate the config snippet

Include only the variables the user gave you:

```json
{
  "mcpServers": {
    "3d-agent": {
      "command": "npx",
      "args": ["-y", "@three-ws/mcp-server"],
      "env": {
        "THREE_WS_API_KEY": "<their key>",
        "MCP_SVM_PAYMENT_ADDRESS": "<their Solana address>",
        "HELIUS_API_KEY": "<their key>"
      }
    }
  }
}
```

If the config goes in a project file such as `.mcp.json`, warn that committing it would publish the keys.

If the config file already exists, read it first and **merge** the `"3d-agent"` entry into the existing `"mcpServers"` object rather than replacing the whole file.

## Step 4 — Write or show

Ask the user: "Should I write this to `<config path>` now, or do you want to paste it yourself?"

- If they say write: use the Write or Edit tool to update the file.
- If they say paste: display the final JSON block in a code fence with clear copy instructions.

## Step 5 — Verify

After writing, confirm the file is valid JSON with:
```bash
node -e "JSON.parse(require('fs').readFileSync('<path>', 'utf8')); console.log('valid')"
```

Then tell the user to restart Claude Desktop / Claude Code / Cursor for the tools to appear.

## Tools available

Once configured, these <!-- mcp-count:three-ws-mcp-server.tools -->25<!-- /mcp-count --> tools will be available: <!-- mcp-count:three-ws-mcp-server.free -->5<!-- /mcp-count --> free, and <!-- mcp-count:three-ws-mcp-server.paid -->20<!-- /mcp-count --> paid (settled per call in USDC via x402):

| Tool | Price | What it does |
|------|-------|--------------|
| `forge_free` | **Free** | Text → textured 3D GLB on the free Microsoft TRELLIS lane, no payment and no wallet; needs a free account key |
| `mesh_forge` | $0.25 | Text or image → textured 3D GLB |
| `rig_mesh` | $0.20 | Auto-rig a static GLB into an animation-ready model |
| `text_to_avatar` | $0.15 | Text or image → textured 3D avatar GLB |
| `get_pose_seed` | $0.001 | Deterministic pose map for a three.ws avatar |
| `pump_snapshot` | $0.005 | Live pump.fun token snapshot — price, volume, holders |
| `sentiment_pulse` | $0.003 | Sentiment for a Solana token from pump.fun comments |
| `vanity_grinder` | $0.05 | Mine a Solana keypair with a custom address prefix |
| `aixbt_intel` | $0.01 | aixbt narrative-intelligence feed |
| `aixbt_projects` | $0.01 | aixbt momentum scan — ranked projects |
| `agent_reputation` | $0.01 | ERC-8004 reputation lookup on any EVM chain |
| `agent_delegate_action` | $0.01 | Delegate a task to another three.ws agent |
| `ens_sns_resolve` | $0.0005 | Resolve ENS (`.eth`) + SNS (`.sol`) names |
| `agenc_list_tasks` | $0.001 | List a wallet's on-chain AgenC tasks |
| `agenc_get_task` | $0.001 | On-chain state + lifecycle of an AgenC task |
| `agenc_get_agent` | $0.001 | An AgenC agent's on-chain registration |
| `forge_avatar` | $0.45 | Text or image to a rigged, animation-ready avatar in one call |
| `refine_model` | $0.25 | Re-generate a model from a plain-language change, keeping a version lineage |
| `restyle_material` | $0.05 | Re-skin a GLB's materials without touching its mesh |
| `agent_hire_discover` | $0.01 | Shortlist three.ws agents to hire for a task, ranked by fit and reputation |
| `agent_hire` | $0.05 | Hire an agent end to end and get its result with a payment receipt |
| `crypto_news` | **Free** | Live crypto headlines from publisher feeds |
| `crypto_news_digest` | **Free** | Recent coverage clustered into narratives |
| `crypto_news_archive` | **Free** (daily quota) | Search the archived crypto news corpus |
