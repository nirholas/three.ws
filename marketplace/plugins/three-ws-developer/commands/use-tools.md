---
description: "Show ready-to-run code for calling any @three-ws/mcp-server tool (free or paid). Pass a tool name: /use-tools forge_free"
---

You are producing a working code example for a specific three.ws MCP tool. `$ARGUMENTS` is the tool name the user wants to use. If blank, show a menu of all tools.

## Tool catalog

| Tool | Price | Input | Output |
|------|-------|-------|--------|
| `forge_free` | **Free** | `{ prompt: string, tier?: 'draft'\|'standard'\|'high' }` | Textured GLB `glbUrl` + viewer `preview`, free Microsoft TRELLIS text→3D, no payment |
| `mesh_forge` | $0.25 | `{ prompt?: string, image_url?: string }` | Textured GLB `glbUrl`, viewer `preview`, `directedPrompt`, timing |
| `rig_mesh` | $0.20 | `{ glb_url: string }` | `riggedGlbUrl` + pose-studio link |
| `text_to_avatar` | $0.15 | `{ prompt?: string, image_urls?: string[] }` | Avatar GLB URL, model version, prediction id |
| `get_pose_seed` | $0.001 | `{ prompt: string }` | Pose map with Euler rotations (radians) + previewUrl |
| `pump_snapshot` | $0.005 | `{ mint: string }` | USD price, 24h volume, holders, metadata, bundle signals |
| `sentiment_pulse` | $0.003 | `{ mint: string, snippets?: string[] }` | Overall + per-source sentiment with examples |
| `vanity_grinder` | $0.05 | `{ prefix: string, suffix?: string }` | Solana keypair whose address starts with `prefix` |
| `aixbt_intel` | $0.01 | `{ category?: string, chain?: string }` | aixbt narrative-intelligence items |
| `aixbt_projects` | $0.01 | `{ names?: string[], chain?: string }` | Momentum-ranked projects with market metrics |
| `agent_reputation` | $0.01 | `{ agentId: string, chainId?: number }` | Reputation score, stake, recent ReputationRegistry events |
| `agent_delegate_action` | $0.01 | `{ agentId: string, message: string }` | The delegated agent's response |
| `ens_sns_resolve` | $0.0005 | `{ name: string }` | Resolved ENS (`.eth`) / SNS (`.sol`) address |
| `agenc_list_tasks` | $0.001 | `{ creator: string, cluster?: string }` | A wallet's on-chain AgenC tasks |
| `agenc_get_task` | $0.001 | `{ taskPda?: string, creator?: string, taskId?: string }` | Task state + lifecycle timeline |
| `agenc_get_agent` | $0.001 | `{ agentPda?: string, agentId?: string }` | An AgenC agent's on-chain registration |

## If `$ARGUMENTS` is blank

List all tools in a table and ask: "Which tool do you want to use?"

For tools not listed here, read the input schema from the server's `tools/list`.

## If `$ARGUMENTS` names a tool

Produce a complete Node.js script. Check the tool's real input schema first if the MCP server is connected.

### Free tools

`forge_free`, `crypto_news`, `crypto_news_digest` and `news_resolve` need no wallet. `crypto_news_archive` is free up to a daily quota.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
  command: 'npx',
  args: ['-y', '@three-ws/mcp-server'],
  // forge_free needs a free account key from three.ws/dashboard/api
  env: { ...process.env, THREE_WS_API_KEY: process.env.THREE_WS_API_KEY ?? '' },
});
const mcp = new Client({ name: 'demo', version: '1.0.0' });
await mcp.connect(transport);

const res = await mcp.callTool(
  { name: 'forge_free', arguments: { prompt: 'a friendly round robot mascot, glossy white plastic', tier: 'draft' } },
  undefined,
  { timeout: 240_000 },
);
console.log(res.structuredContent ?? res.content[0].text);
await mcp.close();
```

### Paid tools

Paid tools accept USDC on Solana only. **This spends real money**, so keep the limit in the script and tell the user the price before they run it.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { wrapMCPClientWithPayment } from '@x402/mcp';
import { x402Client } from '@x402/core/client';
import { registerExactSvmScheme } from '@x402/svm/exact/client';
import { createKeyPairSignerFromBytes } from '@solana/kit';
import bs58 from 'bs58';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MAX_ATOMIC = 1_000n; // $0.001. Set this to the tool's price.

const transport = new StdioClientTransport({ command: 'npx', args: ['-y', '@three-ws/mcp-server'] });
const mcp = new Client({ name: 'demo', version: '1.0.0' });
await mcp.connect(transport);

// A new wallet that holds only a little USDC. Never use your main wallet.
const payer = await createKeyPairSignerFromBytes(bs58.decode(process.env.AGENT_SOLANA_SECRET_KEY));
const x402 = new x402Client();
registerExactSvmScheme(x402, { signer: payer });
x402.onBeforePaymentCreation(async ({ selectedRequirements: r }) => {
  if (r.asset !== USDC || BigInt(r.amount) > MAX_ATOMIC) return { abort: true, reason: 'Over the spending limit' };
});
const paid = wrapMCPClientWithPayment(mcp, x402, { autoPayment: true });

const res = await paid.callTool('get_pose_seed', { prompt: 'warrior stance' });
console.log(res.structuredContent ?? res.content[0].text);
await mcp.close();
```

Install with `npm install @modelcontextprotocol/sdk @x402/core @x402/mcp @x402/svm @solana/kit bs58`.

After the code, say which environment variables it needs, what one run costs, and that payments go to three.ws unless the server sets `MCP_SVM_PAYMENT_ADDRESS`. For `vanity_grinder`, warn that the result contains a private key that the MCP client may log.
