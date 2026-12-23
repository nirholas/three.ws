# Install three.ws in your agent

> three.ws is a set of hosted MCP servers (Streamable HTTP, JSON-RPC 2.0). Add one URL to any MCP client, or run one command to configure several clients at once.

## One command

Signs you in, writes the servers into every MCP client it finds, and verifies each with a live `tools/list`. Requires Node.js 20.12 or newer.

```bash
npx @three-ws/cli setup
```

One command signs you in (OAuth or API key), writes these servers into Claude Code, Claude Desktop, Cursor, Windsurf, VS Code, Codex, Gemini CLI or Hermes, prints a ready Grok Bot connector (npx @three-ws/cli setup --client grok-bot), and verifies each with a live tools/list.

Full CLI reference: https://three.ws/docs/cli.md

## Per client

### Claude (claude.ai and Claude desktop)

Server: https://three.ws/api/mcp. Auth: oauth2.1.
Where: Customize, Connectors, Add custom connector.

- name: three.ws
- url: https://three.ws/api/mcp

### Claude Code

Server: https://three.ws/api/mcp. Auth: oauth2.1.
Where: claude mcp add, or /mcp inside Claude Code.

```bash
claude mcp add --transport http three-ws-main https://three.ws/api/mcp
```

### ChatGPT

Server: https://three.ws/api/mcp. Auth: oauth2.1.
Where: Settings, Apps and Connectors, Advanced settings (turn on Developer mode), then Create.

- name: three.ws
- url: https://three.ws/api/mcp
- authentication: OAuth

### Cursor

Server: https://three.ws/api/mcp. Auth: oauth2.1.
Where: mcp.json or the Add to Cursor button on the connect page.

```json
{
  "mcpServers": {
    "three-ws": {
      "url": "https://three.ws/api/mcp"
    }
  }
}
```

### VS Code

Server: https://three.ws/api/mcp. Auth: oauth2.1.
Where: .vscode/mcp.json or the Add to VS Code button on the connect page.

```json
{
  "servers": {
    "three-ws": {
      "type": "http",
      "url": "https://three.ws/api/mcp"
    }
  }
}
```

### Grok Bot (xAI)

Server: https://three.ws/api/mcp-grok. Auth: none.
Where: Connectors, add a custom MCP connector.

- transport: streamable-http
- url: https://three.ws/api/mcp-grok
- authentication: none

The URL must be public: Grok Bot connects from xAI's cloud, so a localhost URL never works.

Add sign-in later for making and rigging 3D models as the free account, plus the account's agent, memory, skill and avatar tools; never a wallet or payment tool: https://three.ws/api/mcp-grok?auth=oauth

### IBM Bob

Server: https://three.ws/api/mcp-studio. Auth: none.
Where: .bob/mcp.json in the project, or ~/.bob/settings/mcp.json for every workspace (Bob panel, MCP tab, Edit Project MCP or Edit Global MCP).

```json
{
  "mcpServers": {
    "three-ws": {
      "type": "streamable-http",
      "url": "https://three.ws/api/mcp-studio"
    }
  }
}
```

Bob Shell reads the same files but names the URL key httpURL.

Add sign-in later for making and rigging 3D models as your free three.ws account, through Bob's built-in OAuth on first connect: https://three.ws/api/mcp-studio?auth=oauth

## Hosted MCP servers

| Server | Endpoint | Auth |
|---|---|---|
| three.ws | https://three.ws/api/mcp | OAuth 2.1 (end-user), API key (server-to-server), or x402 pay-per-call |
| three.ws (unified) | https://three.ws/mcp | OAuth 2.1 (one sign-in for every tool), API key (server-to-server), or x402 pay-per-call |
| three.ws 3D suite | https://three.ws/mcp/3d | a free three.ws account: OAuth 2.1 (one sign-in) or an API key. Catalog search, docs search and job status also answer without one. No payment is ever taken |
| 3D Studio | https://three.ws/api/mcp-3d | OAuth 2.1 or x402 pay-per-call |
| 3D Studio (free) | https://three.ws/api/mcp-studio | none to connect, search the catalog and check jobs; a free three.ws account (OAuth 2.1 or an API key) to make or rig a model |
| Grok | https://three.ws/api/mcp-grok | none to connect and search the catalog; a free three.ws account (OAuth 2.1 or a connector API key) to make or rig a model and for the account's agent tools |
| 3D Studio for teams | https://three.ws/api/mcp-studio/teams | a free three.ws account: OAuth 2.1 (sign in once; the account is the workspace) or a connector API key. Connecting without one lists the tools, and each tool answers with how to sign in |
| Agent wallet | https://three.ws/api/mcp-agent | OAuth 2.1 |
| x402 Bazaar | https://three.ws/api/mcp-bazaar | OAuth 2.1 or x402 |
| Oracle | https://three.ws/api/mcp-oracle | none for the read tools; OAuth 2.1 for oracle_arm_watch and oracle_watch_status |
| pump.fun | https://three.ws/api/pump-fun-mcp | none for the read-only tools; API key or x402 for pumpfun_upload_metadata |
| IBM x402 | https://three.ws/api/ibm-mcp | x402 pay-per-call (authenticated three.ws principals call without per-call payment) |

No account is needed for the keyless servers (3D Studio free, read-only pump.fun tools).

## More

- [Connect page](https://three.ws/connect): one-click install for Claude, Cursor and VS Code.
- [MCP directory](https://three.ws/.well-known/mcp.json): every endpoint, machine-readable.
- [MCP guide](https://three.ws/docs/mcp.md): tools, authentication and local testing.
- [llms.txt](https://three.ws/llms.txt): curated index for AI agents.
