# three.ws with Google ADK

Connect a [Google Agent Development Kit](https://google.github.io/adk-docs/)
agent to the three.ws 3D studio over `MCPToolset`, ADK's built-in Model Context
Protocol client. The studio server is free (no payment, no wallet). Listing
its tools needs no key; making, rigging or rendering a model needs a free
three.ws account, sent as an API key in `Authorization: Bearer <key>`.

**Runnable sample:** [examples/google-adk](../examples/google-adk/README.md)

## Connect

| | |
|---|---|
| **URL** | `https://three.ws/api/mcp-studio` |
| **Transport** | Streamable HTTP (JSON-RPC over `POST`) |
| **Auth** | None to connect and list tools; a free account's API key (Bearer) to make, rig or render a model |
| **Protocol** | MCP `2025-06-18` |
| **Tools** | The full free studio: the same tools as [`/api/mcp-studio`](./mcp-studio.md) |

## Use with an agent

```ts
import { LlmAgent, MCPToolset } from '@google/adk';

const toolset = new MCPToolset({
  type: 'StreamableHTTPConnectionParams',
  url: 'https://three.ws/api/mcp-studio',
  // Free account key from https://three.ws/dashboard/api-keys. ADK sends
  // `header` on every MCP request.
  header: { Authorization: `Bearer ${process.env.THREE_WS_API_KEY}` },
});

const agent = new LlmAgent({
  model: 'gemini-flash-latest',
  name: 'three_ws_agent',
  instruction: 'You help the user generate and rig 3D models with the three.ws studio tools.',
  tools: [toolset],
});
```

`MCPToolset.getTools()` discovers the live tool catalog (including `forge_free`,
`text_to_avatar`, `mesh_forge`, `rig_mesh`, `forge_avatar`, `refine_model`,
`look_at_model`, `search_catalog`, `get_catalog_item`, `get_item_source`,
`search_docs`, `create_agent_persona`, `get_agent_persona`, `persona_say`, and the job tools
`check_job`/`get_job`) and wraps each as an ADK `BaseTool` the model can call
during a conversation; ADK manages the MCP session underneath.

A tool can also be invoked directly, without a model in the loop, by calling
`runAsync({ args, toolContext })` on the `BaseTool` the toolset returns. That
path needs no Gemini credential at all, which is how the sample proves the
wiring: discover the catalog, then (with `THREE_WS_API_KEY` set) run a real
`rig_mesh` call and print the viewer, GLB and embed links it returns. Without a
key, a creator tool answers `sign_in_required` with the link to create one.

## Beyond the free lane

The full MCP server (`/api/mcp`) also exposes paid, x402-gated tools
(`text_to_animation` and others). Point `MCPToolset`'s `url` at it and add an
x402 client to `transportOptions.requestInit` to pay for those calls; the
free studio server above never needs a payment, only the free account key. See [the MCP docs](https://three.ws/docs/mcp) for the
full catalog, authentication and the x402 payment flow.

## See also

- [examples/google-adk](../examples/google-adk/README.md): the runnable sample.
- [The MCP docs](https://three.ws/docs/mcp): the full MCP server reference.
- [docs/mcp-studio.md](./mcp-studio.md): the free studio server this sample connects to.
