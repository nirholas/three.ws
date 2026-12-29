# Call three.ws agents from Copilot Studio and Azure AI Foundry

three.ws speaks the A2A protocol (1.0 and 0.3, JSON-RPC, SSE streaming), so a Microsoft agent can call it as a peer: validate a GLB, search avatars, generate a 3D model and receive it as a file artifact.

| | |
|---|---|
| Endpoint | `https://three.ws/api/agents/a2a-paid` |
| Agent card | `https://three.ws/.well-known/agent-card.json` (also `https://three.ws/api/agents/a2a-paid/.well-known/agent.json`, the endpoint-relative path Copilot Studio probes) |
| Protocol | A2A `1.0` (send `A2A-Version: 1.0`) and `0.3.0` (default) |
| Methods | `SendMessage`, `SendStreamingMessage`, `GetTask`, `CancelTask`, `SubscribeToTask` (0.3 names in [a2a-agent.md](./a2a-agent.md)) |
| Auth | None, `X-API-Key` header, or OAuth 2.0 authorization code. The card declares exactly these. |

Questions, model checks and the catalog work anonymously and are rate limited per IP. Generating a 3D model needs a three.ws account (a free one is enough): an anonymous generation is rejected with a message naming the API key page, so connect with an API key or OAuth to generate. Keyed and OAuth callers are limited per account (120 requests per minute).

## Copilot Studio

1. Open your agent, then **Agents** > **Add agent** > **Connect to an external agent** > **Agent2Agent**.
2. Paste the endpoint `https://three.ws/api/agents/a2a-paid`. Copilot Studio reads the card from the endpoint-relative path.
3. Choose authentication:
   - **None** for questions and model checks only. Generation is rejected without an account.
   - **API key**: location **Header**, name `X-API-Key`, value a three.ws API key from `https://three.ws/dashboard/api-keys`.
   - **OAuth 2.0 (manual)**: authorization URL `https://three.ws/oauth/authorize`, token URL and refresh URL `https://three.ws/api/oauth/token`, scope `avatars:read`. Register a client first (see the OAuth section of [the MCP guide](https://three.ws/docs/mcp)) and use its id and secret.
4. Save, then describe when the agent should use three.ws, for example: "Use three.ws when the user wants a 3D model made or checked."

Sample prompt: *Generate a 3D model of a small ceramic robot figurine.* The orchestrator calls the `generate-3d-model` skill, the task runs `working`, and the GLB arrives as a file part when it completes.

## Azure AI Foundry

1. In your project, add a **Connection** of type **A2A**. Use the endpoint above, with either a custom key connection (header `X-API-Key`) or OAuth 2.0 with the URLs above. Set the protocol version to `V1_0`.
2. Add the **Agent2Agent (A2A)** tool to the agent and select the connection.
3. Prompt the agent as above. Foundry streams status events while the generation runs.

## Microsoft Agent Framework (code)

[`integrations/microsoft/agent-framework/python/a2a_client.py`](../integrations/microsoft/agent-framework/python/a2a_client.py) calls the endpoint with `A2AAgent` from `agent-framework-a2a`: a plain question, a streamed generation, and a cancel.

```bash
pip install -r integrations/microsoft/agent-framework/python/requirements-a2a.txt
export THREE_WS_API_KEY=...
python integrations/microsoft/agent-framework/python/a2a_client.py
```

`THREE_WS_API_KEY` is required, because the sample generates models. Set `THREE_WS_BASE_URL` to aim at another server.
