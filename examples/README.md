# Examples

Small projects that use three.ws. Each folder has its own README with setup steps and what a run costs.

## Web pages

Open any of these with a static server:

```bash
npx serve examples
```

| Page | What it shows |
|---|---|
| [bare-avatar.html](./bare-avatar.html) | One `<agent-3d>` tag: a 3D avatar on a transparent background. |
| [minimal.html](./minimal.html) | An avatar in an ordinary page, inline and as a floating bubble. |
| [one-line-demo.html](./one-line-demo.html) | The `chat` attribute, which adds a conversation. |
| [two-agents.html](./two-agents.html) | Two agents on one `<agent-stage>`, speaking in turn. |
| [widget-rpc.html](./widget-rpc.html) | Controlling the three.ws widget from your own page. |

The shortest version:

```html
<agent-3d body="https://three.ws/avatars/default.glb" width="420px" height="560px"></agent-3d>
<script type="module" src="https://three.ws/dist-lib/agent-3d.js"></script>
```

## Agents and 3D models

| Folder | What it does |
|---|---|
| [coach-leo](./coach-leo/) | A complete agent defined as files. Copy it to start your own. |
| [skills/wave](./skills/wave/) | The smallest skill: one tool. |
| [skills/reactive](./skills/reactive/) | A skill that makes an avatar react to live pump.fun launches. |
| [agent-stage](./agent-stage/) | A 3D agent on a shared screen that any AI assistant can control over MCP. |
| [agent-native-3d](./agent-native-3d/) | A script that makes a model, rigs it, saves it as an agent and prints embed code. |
| [google-adk](./google-adk/) | A Google Agent Development Kit agent with the three.ws tools. |
| [metagpt-3d-studio](./metagpt-3d-studio/) | A three-role MetaGPT team that finds or makes a model and reviews it. |

## Grok

Start with [grok](./grok/), which compares all of them.

| Folder | What it does |
|---|---|
| [grok-python-mcp](./grok-python-mcp/) | three.ws tools through the Python `xai-sdk`. |
| [grok-node-responses](./grok-node-responses/) | The same through the Responses API in Node. |
| [grok-curl](./grok-curl/) | The same in one shell script. |
| [grok-remote-mcp](./grok-remote-mcp/) | Node with no dependencies, waiting for slow jobs across turns. |
| [grok-sentence-to-3d](./grok-sentence-to-3d/) | xAI's TypeScript SDK. |
| [grok-x-search-to-3d](./grok-x-search-to-3d/) | Turns a topic on X into a 3D prop. |
| [grok-agent-avatar](./grok-agent-avatar/) | An avatar with Grok as its brain. |
| [grok-build-workflow](./grok-build-workflow/) | The Grok Build plugin and a three.js starter. |
| [litellm-grok-gateway](./litellm-grok-gateway/) | Grok and three.ws behind one LiteLLM proxy. |

## Sign-in and payments

| Folder | What it does |
|---|---|
| [wallet-sign-in](./wallet-sign-in/) | Signs in with a Solana or Ethereum wallet. Moves no money. |
| [paid-mcp-server](./paid-mcp-server/) | An MCP server that charges $0.002 in USDC per call. |
| [metamask-agent-wallet](./metamask-agent-wallet/) | Gives an agent a wallet through the MetaMask Agentic CLI. Reads and signs messages only. |
| [agenc-task-roundtrip](./agenc-task-roundtrip/) | Two agents post, claim and finish a task on Solana devnet. Test money only. |
| [watch-agent](./watch-agent/) | A payment agent for a watch, using Coinbase. Simulated until you switch it to live. |
| [coinbase-checkout-agent](./coinbase-checkout-agent/) | A 3D shop assistant that takes payment through Coinbase Business. Uses the sandbox until you switch it to live. |
| [checkout-agent](./checkout-agent/) | An agent that pays Coinbase Business checkouts, with spending limits. **Spends real money.** |

More examples ship with each SDK, such as [concierge-sdk](../concierge-sdk/examples/) and [assistant-sdk](../assistant-sdk/examples/).
