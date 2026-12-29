# three.ws with Google ADK

A [Google Agent Development Kit](https://google.github.io/adk-docs/) agent that
calls the free three.ws MCP server through `MCPToolset`. The server is
`https://three.ws/api/mcp-studio`, the free studio surface: nothing to pay, and
listing its tools needs no key. Making or rigging a model needs a free three.ws
account, so set `THREE_WS_API_KEY` (from
[three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys)) and the
sample sends it as a Bearer token.

## Run it

```bash
cd examples/google-adk
npm install

# 1. Prove the MCP wiring end to end: list the tool catalog, then run a real
#    tool call (rig a known public GLB) against the live server. No model key.
#    Without THREE_WS_API_KEY it stops after discovery and says why.
THREE_WS_API_KEY=... npm run check

# 2. The full thing: an LlmAgent conversation that picks the tool itself.
#    Needs a Gemini credential (see below).
THREE_WS_API_KEY=... GOOGLE_API_KEY=... node index.mjs "rig this GLB: https://three.ws/avatars/cesium-man.glb"
```

| Variable | Default | Purpose |
|---|---|---|
| `THREE_WS_API_KEY` | none | A three.ws API key (free account). Needed to make, rig or render a model; sent as `Authorization: Bearer <key>`. |
| `GOOGLE_API_KEY` | none | A Gemini API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey). Required for a full conversation. |
| `GOOGLE_GENAI_USE_VERTEXAI` | unset | Set to `true` to use Vertex AI instead, with `GOOGLE_CLOUD_PROJECT`/`GOOGLE_CLOUD_LOCATION` and `gcloud auth application-default login`. |
| `THREE_WS_MCP_URL` | `https://three.ws/api/mcp-studio` | Point at a local server while developing. |

## How it works

```js
import { LlmAgent, MCPToolset } from '@google/adk';

const toolset = new MCPToolset({
  type: 'StreamableHTTPConnectionParams',
  url: 'https://three.ws/api/mcp-studio',
  // ADK sends `header` on every MCP request.
  header: { Authorization: `Bearer ${process.env.THREE_WS_API_KEY}` },
});

const agent = new LlmAgent({
  model: 'gemini-flash-latest',
  name: 'three_ws_agent',
  instruction: 'You help the user generate and rig 3D models with the three.ws studio tools.',
  tools: [toolset],
});
```

`MCPToolset.getTools()` discovers the full free studio catalog (`forge_free`,
`forge_avatar`, `rig_mesh`, `look_at_model`, `search_catalog`, and more) and
wraps each as an ADK `MCPTool`. The model picks the right tool from the
instruction and the user's prompt; ADK handles the `tools/call` round trip
over `MCPSessionManager`.

## Beyond the free lane

The full three.ws MCP server (`/api/mcp`) also exposes paid, x402-gated tools
(`text_to_animation` and others). It accepts an API key instead of a payment: with
a key, change only the `url` in the code above. To pay per request instead, leave
the key out and give the toolset a `fetch` that pays and sends the request again,
for example from
[`@three-ws/x402-fetch`](https://www.npmjs.com/package/@three-ws/x402-fetch),
which pays in USDC on Base. That package pays only when the status is 402. The
server can also send its payment terms with status 401, so `fetchTerms` turns
such an answer into a 402 first:

```js
import { MCPToolset } from '@google/adk';
import { withX402 } from '@three-ws/x402-fetch';
import { privateKeyToWallet } from '@three-ws/x402-fetch/wallet';

async function fetchTerms(input, init) {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  const body = await res.clone().json().catch(() => null);
  const terms = res.headers.has('payment-required') || Array.isArray(body?.accepts);
  return terms ? new Response(res.body, { status: 402, headers: res.headers }) : res;
}

const wallet = privateKeyToWallet(process.env.WALLET_PRIVATE_KEY);

const toolset = new MCPToolset({
  type: 'StreamableHTTPConnectionParams',
  url: 'https://three.ws/api/mcp',
  transportOptions: {
    fetch: withX402(fetchTerms, { wallet, maxPaymentUsd: 0.1 }), // refuses to pay more than this per request
  },
});
```

This spends real money without asking, and the limit is per request, not in
total. Any MCP request can be charged, connecting and listing tools included, and
ADK connects again for every tool call, so one call can cost several payments.
Use a wallet that holds only what you are willing to spend. The free studio
server above never needs a payment, only the free account key.

## See also

- [docs/google-adk.md](https://three.ws/docs/google-adk): the three.ws-side integration doc.
- [docs/mcp.md](https://three.ws/docs/mcp): the full MCP server reference.
- [examples/grok-remote-mcp](../grok-remote-mcp): the same free server, driven by Grok over xAI's Responses API instead of ADK.
