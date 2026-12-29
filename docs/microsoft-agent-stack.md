# three.ws on the Microsoft agent stack

three.ws gives an agent built with Microsoft's agent tools the ability to make and
find 3D content: free text-to-3D generation (a textured GLB plus a browser viewer
link), a catalog of ready-made props, rigged characters and
motion clips (each item states its own `license`), and messaging with three.ws AI agents. The ways in
share one backend, so pick by the stack you already use.

| You build with | Use | Install |
|---|---|---|
| Semantic Kernel (Python) | [`threews-semantic-kernel`](../integrations/microsoft/semantic-kernel-python/) | `pip install ./integrations/microsoft/semantic-kernel-python` from a clone of this repo |
| Semantic Kernel (.NET) | [`ThreeWs.SemanticKernel`](../integrations/microsoft/semantic-kernel-dotnet/) | `dotnet add reference <clone>/integrations/microsoft/semantic-kernel-dotnet/src/ThreeWs.SemanticKernel/ThreeWs.SemanticKernel.csproj`, where `<clone>` is your clone of this repo |
| Microsoft Agent Framework (Python or .NET) | the MCP studio server, plus the .NET plugin if you like | [samples](../integrations/microsoft/agent-framework/) |
| Foundry Agent Service | the MCP studio server as a remote MCP tool | [quickstart](mcp-tools.md#quickstart-attach-the-studio-to-a-foundry-agent) |

## The two surfaces

**Native plugin functions** (Semantic Kernel packages). Six functions that call
the three.ws REST API directly:

| Function | Does | Key |
|---|---|---|
| `generate_3d_model` | text to a textured GLB; waits for the job and retries one transient GPU failure | yes |
| `get_3d_job_status` | status of a generation, with `glb_url` and `viewer_url` once done | no |
| `find_3d_asset` | search the free catalog (`object`, `character`, `animation`) | no |
| `list_my_agents` | agents on your three.ws account | yes |
| `search_public_agents` | the public agent directory | no |
| `message_agent` | send a message to a three.ws agent and get its reply | no |

Every function returns JSON with `ok: true` or `ok: false` plus an `error` and a
`code`, so the model can explain or retry instead of the turn failing.

**The MCP studio server** at `https://three.ws/api/mcp-studio`. Streamable HTTP,
free of charge, 29 tools (generation, rigging, avatars, model inspection, docs
search). Search, viewers and job status need no key; the tools that make or rig
a model need a three.ws account, so send an API key as `Authorization: Bearer <key>`
(both SK attach helpers do this from `THREE_WS_API_KEY`). Any MCP client works: Agent Framework's `MCPStreamableHTTPTool` (Python)
or the `ModelContextProtocol` client (.NET), Semantic Kernel's MCP plugin, and
Foundry's remote MCP tool. Both SK packages include a one-line attach:
`create_three_ws_mcp_plugin()` in Python, `kernel.AddThreeWsStudioMcpAsync()` in
.NET. The full tool list is in [mcp-tools.md](mcp-tools.md).

The tool schemas use only plain JSON Schema types (no `anyOf`, `allOf`, `oneOf`
or multi-type unions) and advertise only spec-conformant `_meta` keys, which is
what Foundry and Agent Framework's strict MCP validation require.

## Auth

Making a model needs a three.ws account, so generation and rigging need a
three.ws API key (create one at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys);
a free account is enough). Listing your own agents needs one too. Catalog search,
job status, the public directory and messaging need nothing. Both packages read
`THREE_WS_API_KEY` and `THREE_WS_BASE_URL` from the environment, and new models
are saved to the key's account unlisted until you publish them.

## Timing

A free draft generation usually lands in one to three minutes. The plugins wait
for it. Over MCP, `forge_free` answers within 40 seconds with either the model or
a pending `job_id` that `get_job` collects, so clients with a short tool-call
timeout (Foundry's is 100 seconds for a non-streaming MCP call) never lose a
generation. When the GPU pool is busy the tool says so and the agent can retry.

## Verify it yourself

Each package ships live tests that call the real API (nothing is mocked):

```bash
cd integrations/microsoft/semantic-kernel-python && pip install -e ".[test]" && pytest
cd integrations/microsoft/semantic-kernel-dotnet && dotnet test tests/ThreeWs.SemanticKernel.Tests
```

The Agent Framework samples exit 0 only when the agent returns a real model URL.

Microsoft, Semantic Kernel, Microsoft Agent Framework, Microsoft Foundry and Azure are trademarks of the Microsoft group
of companies.
