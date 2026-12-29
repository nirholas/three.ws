# Build 3D with Grok and three.ws

Six runnable examples that pair xAI's Grok with the three.ws studio server: a
free catalog of CC0 3D assets, free text-to-3D generation, rigging and
rendering, all over MCP or plain HTTP. Each folder has its own README with what
it does, the prerequisites, the exact run command, output captured from a real
run, and what a run costs.

| Example | What it shows | Stack | Run it |
|---|---|---|---|
| [grok-python-mcp](../grok-python-mcp/) | Grok uses the studio server as a remote MCP tool: it searches the catalog for a chair and makes one if none fits. | Python, `xai-sdk` | `python main.py` |
| [grok-node-responses](../grok-node-responses/) | The same flow through xAI's Responses API with the `openai` package, then a rendered PNG of the model. | Node, `openai` | `npm start` |
| [grok-curl](../grok-curl/) | The whole flow in one shell script: Grok's remote MCP call, the job poll and the render. No SDK. | bash, `curl`, `jq` | `./run.sh` |
| [grok-x-search-to-3d](../grok-x-search-to-3d/) | Grok's X search sums up a topic from the last week and designs a prop for it. The studio makes the prop and the script drafts a post. It never posts. | Node, no dependencies | `node index.mjs "lunar landers"` |
| [grok-agent-avatar](../grok-agent-avatar/) | A 3D avatar with Grok as its brain: a small server keeps the xAI key, and the page shows the reply with a matching mood. | Node server + `<agent-3d>` | `npm start` |
| [grok-build-workflow](../grok-build-workflow/) | The three.ws plugin for Grok Build, xAI's coding agent, from install to `/make-3d`, plus a Vite + three.js starter that loads the GLB. | Grok Build, three.js | `npm run dev` |

A seventh, [grok-remote-mcp](../grok-remote-mcp/), is the zero-dependency Node
version that also collects a slow render across turns with
`previous_response_id`.

Three more reach Grok through other open-source tools:

| Example | What it shows | Stack | Run it |
|---|---|---|---|
| [grok-sentence-to-3d](../grok-sentence-to-3d/) | The remote MCP flow through xAI's official TypeScript SDK, printing each tool call as xAI runs it. | TypeScript, `@grok/sdk` | `cd typescript && npm start` |
| [litellm-grok-gateway](../litellm-grok-gateway/) | Grok and the three.ws 3D tools behind one OpenAI-compatible LiteLLM proxy, with the studio server in LiteLLM's MCP gateway. | Python, LiteLLM | `litellm --config config.yaml`, then `python main.py` |
| [metagpt-3d-studio](../metagpt-3d-studio/) | A MetaGPT team (Art Director, Modeler, Reviewer) with Grok as every role's model. It finds or makes a model, looks at the render and stops after two iterations. | Python 3.11, MetaGPT | `python main.py` |

The [Grok toolkit guide](https://three.ws/docs/grok-toolkit) maps these and the rest of the open Grok
toolkit to the three.ws surface each one uses.

## Keys

Every example reads keys from the environment and never from a file in the
repository.

- `XAI_API_KEY` (or `GROK_API_KEY`): an xAI API key from
  [console.x.ai](https://console.x.ai). Needed for every Grok call.
- `THREE_WS_API_KEY`: a free three.ws account key from
  [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). Needed only
  to make or rig a model. Catalog search and rendering need no account.

Every example also has a no-key mode (`--check`, `--catalog-only` or the
starter's catalog chair) that runs the three.ws side live, so you can see it work
before you add a key.

## Cost

- **three.ws:** free. Catalog search, rendering and embed code need no account,
  and making or rigging a model runs on the free lane with a free account.
- **xAI:** each example's README says what one run uses: Grok's tokens at your
  model's [xAI rate](https://docs.x.ai/docs/models), plus xAI's per-source price
  for X search in `grok-x-search-to-3d`.

## Related

- [The Grok guide](https://three.ws/docs/grok): every way to connect Grok to three.ws.
- [three.ws/grok](https://three.ws/grok): the live page, with the tool list read
  from the server.
