# three.ws

Give your AI a body. three.ws turns a sentence or a photo into a 3D model, rigs it, and puts it on a web page as an agent that can talk.

This repository holds the developer side of [three.ws](https://three.ws): SDKs, MCP servers, plugins, specs and examples. The website itself is not here.

[Website](https://three.ws) · [Docs](https://three.ws/docs) · [Guides](./docs) · [Examples](./examples) · [Discussions](https://github.com/threews/three.ws/discussions) · [Telegram](https://t.me/three_ws)

three.ws is a Google Cloud partner. See our listing in [Google Cloud Partner Finder](https://cloud.google.com/find-a-partner/partner/three).

## Start here

### Put a 3D avatar on a page

No account and no build step:

```html
<agent-3d body="https://three.ws/avatars/default.glb" width="420px" height="560px"></agent-3d>
<script type="module" src="https://three.ws/dist-lib/agent-3d.js"></script>
```

### Make a 3D model from code

Create a free API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys), then:

```bash
npm install @three-ws/forge
export THREE_WS_API_KEY=sk_live_...
```

```js
import { forge } from '@three-ws/forge';

const model = await forge('a chrome robot with neon trim', { tier: 'draft' });
console.log(model.glbUrl);
```

### Give your AI assistant 3D tools

In Claude Code:

```bash
claude mcp add --transport http three-ws-studio "https://three.ws/api/mcp-studio?auth=oauth"
```

Run `/mcp`, choose `three-ws-studio` and sign in with a free account. Then ask for "a low-poly treasure chest as a GLB". Any other MCP client can use the same address.

## What is in here

### SDKs

| Folder | Package | What it does |
|---|---|---|
| [sdk](./sdk) | `@three-ws/sdk` | A 3D agent with a chat panel and an on-chain identity |
| [avatar-sdk](./avatar-sdk) | `@three-ws/avatar` | Avatar viewer, creator, AR, and lip sync |
| [packages/agent-3d](./packages/agent-3d) | not published | Source of the `<agent-3d>` avatar component |
| [packages/forge](./packages/forge) | `@three-ws/forge` | Text, image or sketch to a 3D model |
| [packages/react](./packages/react) | `@three-ws/react` | React components |
| [packages/agents-sdk](./packages/agents-sdk) | `@three-ws/agents` | Create, run and automate agents through the API |
| [solana-agent-sdk](./solana-agent-sdk) | `@three-ws/solana-agent` | Solana wallet, transfers and payments for an agent |
| [sdk-dotnet](./sdk-dotnet) | build from source | The same API for .NET |

### Characters for your website

| Folder | Package | What it does |
|---|---|---|
| [assistant-sdk](./assistant-sdk) | `@three-ws/assistant` | A chat assistant with a 3D avatar, in one script tag |
| [concierge-sdk](./concierge-sdk) | `@three-ws/concierge` | Answers questions about your site |
| [page-agent-sdk](./page-agent-sdk) | `@three-ws/page-agent` | Greets visitors and reads the page to them |
| [tour-sdk](./tour-sdk) | `@three-ws/tour` | Walks visitors through your site |
| [walk-sdk](./walk-sdk) | `@three-ws/walk` | A character that walks on the page |
| [herald-sdk](./herald-sdk) | `@three-ws/herald` | Delivers a notification in person |
| [agent-ui-sdk](./agent-ui-sdk) | `@three-ws/agent-ui` | An avatar that reacts to your buttons and forms |

### Tools for AI assistants

| Folder | What it does |
|---|---|
| [mcp-server](./mcp-server) | MCP server for 3D generation, rigging and more |
| [packages/printer-mcp](./packages/printer-mcp) | Lets an AI app send checked files to your 3D printer at home |
| [mcp-bridge](./mcp-bridge) | Lets an assistant call paid x402 APIs |
| [packages](./packages) | About 100 smaller packages, most of them MCP servers and command-line tools |
| [marketplace](./marketplace), [.agents](./.agents) | Claude Code plugins and skills |
| [community-skills](./community-skills) | Skills anyone can write and any three.ws agent can use |
| [chatgpt-plugin](./chatgpt-plugin/three-ws), [chat-plugin](./chat-plugin) | Plugins for ChatGPT, LobeChat and SperaxOS |

### Payments

| Folder | Package | What it does |
|---|---|---|
| [x402-payment-modal](./x402-payment-modal) | `@three-ws/x402-payment-modal` | Checkout for paid web endpoints, as an ES module |
| [x402-modal-sdk](./x402-modal-sdk) | `@three-ws/x402-modal` | The same idea in one script tag |
| [packages/x402-server](./packages/x402-server) | `@three-ws/x402-server` | Charge for your own endpoint |
| [packages/x402-fetch](./packages/x402-fetch) | `@three-ws/x402-fetch` | A `fetch` that pays when asked |

Some packages can spend real money or trade. Read a package's documentation before you give it a wallet, and start with small amounts.

### Everything else

| Folder | What it is |
|---|---|
| [integrations](./integrations) | Plugins for Blender, ComfyUI, WordPress, n8n, Zapier and more |
| [satellites](./satellites) | Complete projects you can copy out, such as a Go command line and a GitHub Action |
| [apps](./apps), [apple](./apple) | Desktop and in-car apps, 3D bots and plugins, and iPhone and Mac widgets |
| [specs](./specs) | The file formats and protocols behind agents, avatars and payments |
| [public](./public) | JSON schemas and test models |

## Working on the code

There is no build for the whole repository. Each folder is its own project:

```bash
git clone https://github.com/threews/three.ws.git
cd three.ws/packages/forge
npm install
npm test
```

Use Node 22.20 or newer unless a folder says otherwise. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## Security

Report problems privately, as described in [SECURITY.md](./.github/SECURITY.md). The only real site is **three.ws**. Check the address before you connect a wallet.

## License

[Apache-2.0](./LICENSE), except where a folder has its own licence. For example, the Blender and WordPress plugins are GPL. Third-party notices are in [NOTICE](./NOTICE).
