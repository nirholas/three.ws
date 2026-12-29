# SDK & Library

This page is for developers who want to build with three.ws code in their own project, beyond pasting an embed snippet. If you just want a 3D agent on a page, start with the [web component](./web-component.md); come here when you need to import classes, register agents on-chain, or build the bundles yourself. There are two distributable artifacts you can import:

| Artifact | Package | Use case |
|---|---|---|
| **Web component bundle** | `agent-3d.js` (CDN or your own build) | Drop-in `<agent-3d>` element + programmatic viewer/runtime APIs |
| **AgentKit SDK** | `@three-ws/sdk` | Ship an ERC-8004 agent: chat panel, on-chain registration, `.well-known` manifests |

Both are open source under the [Apache License 2.0](https://github.com/nirholas/three.ws/blob/main/LICENSE) and free to install and use from npm. Neither requires the other.

> **Building payments?** The x402 buyer, seller, browser-modal, and MCP packages are
> published to npm as standalone libraries — `@three-ws/x402-fetch`,
> `@three-ws/x402-server`, `@three-ws/x402-modal`, `@three-ws/x402-payment-modal`,
> `@three-ws/x402-mcp`, and `@three-ws/ibm-x402-mcp` — plus the
> [x402 VS Code extension](https://marketplace.visualstudio.com/items?itemName=threews.vscode-x402).
> Install commands, one-line summaries, and repo links are in
> [x402 → Open-source packages](https://three.ws/docs/x402#open-source-packages).

---

## Web component bundle

### Installation

**CDN (recommended for most projects):**

```html
<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
<agent-3d body="https://three.ws/avatars/default.glb"></agent-3d>
```

**UMD (legacy bundlers or `<script>` without `type="module"`):**

```html
<script src="https://three.ws/agent-3d/latest/agent-3d.umd.cjs"></script>
```

**From source (if you want to import programmatic APIs and bundle yourself):**

```bash
# Build it yourself, or import src/lib.js directly
git clone https://github.com/nirholas/three.ws
cd three.ws/packages/agent-3d
npm install
npm run build   # → dist/agent-3d.js
```

The build bundles three.js, GLTFLoader, and all runtime dependencies into a single file. No other imports are needed.

### Programmatic API (lib.js)

The library entry ([`packages/agent-3d/src/lib.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/lib.js)) exports these classes and utilities for advanced use:

```js
import {
  Agent3DElement,
  AgentStageElement,
  Viewer,
  Runtime,
  SceneController,
  SkillRegistry,
  Skill,
  Memory,
  loadManifest,
  normalize,
  fetchRelative,
  resolveURI,
  fetchWithFallback,
  defineElement,
} from './src/lib.js';
```

**Custom element tag name:**

```js
import { Agent3DElement } from './src/lib.js';

// Ship under your own brand
customElements.define('my-avatar', class extends Agent3DElement {});
// <my-avatar body="https://three.ws/avatars/default.glb"></my-avatar>
```

The element self-registers as `<agent-3d>` on import. A browser allows one tag per class, so a second tag needs a subclass, as above.

### Viewer

Direct three.js viewer — loads GLB/glTF, manages camera, lighting, and animation. Used internally by `<agent-3d>` but available standalone:

```js
import { Viewer } from './src/lib.js';

const viewer = await Viewer.create(document.getElementById('canvas-container'));
viewer.load('https://three.ws/avatars/default.glb');
```

Full attribute and event API is documented in [Web Component reference](web-component.md).

### loadManifest and normalize

Load an agent manifest from any supported URI scheme:

```js
import { loadManifest, normalize } from './src/lib.js';

// Load from https, ipfs://, ar://, or agent://{chain}/{id}
const manifest = await loadManifest('ipfs://QmXyz...');

// Load from on-chain ERC-8004 registry
const manifest = await loadManifest('agent://base/42');

// Normalize a raw JSON object into the manifest shape the runtime expects
const normalized = normalize(rawJson, { baseURI: 'https://example.com/agents/aria/' });
```

`normalize` handles both the `agent-manifest/0.1` spec format and bare ERC-8004 registration JSON — it adapts either into the uniform object the runtime consumes.

**Load a relative file referenced by the manifest** (instructions, skill bundles, etc.):

```js
import { fetchRelative } from './src/lib.js';

const instructions = await fetchRelative(manifest, 'instructions.md');
```

### IPFS/Arweave resolution

```js
import { resolveURI, fetchWithFallback } from './src/lib.js';

// Resolve ipfs:// or ar:// to an HTTPS gateway URL
const url = resolveURI('ipfs://QmXyz...');
// → "https://ipfs.filebase.io/ipfs/QmXyz..."

const url = resolveURI('ar://txId123');
// → "https://arweave.net/txId123"

// Fetch with automatic gateway fallback (filebase → 4everland → pinata)
const res = await fetchWithFallback('ipfs://QmXyz...');
const json = await res.json();
```

`fetchWithFallback` cycles through the three public IPFS gateways and returns the first successful response, making it resilient to individual gateway outages.

---

## @three-ws/sdk

A separate package for shipping ERC-8004 agents. It does not depend on the viewer — it's backend-friendly and works in any JS environment (Node, browser, edge functions).

### Installation

```bash
npm install @three-ws/sdk
```

`ethers@^6` is a peer dependency — only needed for on-chain operations (`register`, `connectWallet`).

### Quick start

```js
import { AgentKit } from '@three-ws/sdk';
import '@three-ws/sdk/styles';

const agent = new AgentKit({
  name: 'Aria',
  description: 'Product guide',
  endpoint: 'https://yourapp.com',
  onMessage: async (text) => `You asked: ${text}`,
});

agent.mount(document.body);
```

This renders a floating chat panel in the bottom-left corner with voice I/O enabled by default.

### AgentKit options

| Option | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Agent display name |
| `endpoint` | `string` | Yes | Your agent's public HTTPS URL |
| `description` | `string` | | What the agent does |
| `image` | `string` | | Public URL to logo or avatar |
| `version` | `string` | | Semver version (default: `1.0.0`) |
| `org` | `string` | | Organization name for `agent-card.json` |
| `skills` | `Array` | | A2A skill definitions |
| `services` | `Array` | | Extra service entries (A2A, MCP endpoints) |
| `onMessage` | `async (text) => string` | | Your message handler |
| `welcome` | `string` | | Panel welcome message |
| `voice` | `boolean` | | Enable TTS on replies (default: `true`) |

### AgentKit methods

```js
agent.mount(element?)     // attach panel to DOM (default: document.body)
agent.open()              // show the chat panel
agent.close()             // hide the chat panel
agent.addMessage(role, text)  // role: 'ak-agent' or 'ak-user'
agent.dispose()           // remove panel from DOM
```

### On-chain registration

Register your agent on the ERC-8004 Identity Registry. Requires MetaMask (or any injected EIP-1193 wallet) and an IPFS API token. The call runs in the browser, so run it from a private page of your own and have the token typed in: never ship a token in a public page or bundle.

Uploads go to web3.storage's older upload API (`api.web3.storage/upload`). Test your token with `pinToIPFS()` first: the registration file is uploaded after the on-chain `register()` call, so if that upload fails you have paid gas for a registration without its file.

```js
const result = await agent.register({
  imageFile: avatarFile,          // optional — auto-pins to IPFS
  ipfsToken: tokenInput.value,    // web3.storage API token, typed in by you
  onStatus: (msg) => console.log(msg),
});

// result: { agentId: 42, registrationCID: 'Qm...', txHash: '0x...' }
```

Registration flow:
1. Connects wallet via `window.ethereum`
2. Pins image to IPFS (if provided)
3. Calls `register()` on the Identity Registry contract
4. Builds and pins the full ERC-8004 registration JSON
5. Calls `setAgentURI()` with the final IPFS CID

### .well-known manifest generation

Generate the three discovery documents to serve from your server:

```js
const { agentRegistration, agentCard, aiPlugin } = agent.manifests({
  openapiUrl: 'https://yourapp.com/.well-known/openapi.yaml',
});
```

Serve them at:
- `/.well-known/agent-registration.json` — ERC-8004 discovery
- `/.well-known/agent-card.json` — A2A protocol
- `/.well-known/ai-plugin.json` — OpenAI plugin manifest

### Low-level exports

For direct control without the `AgentKit` wrapper:

```js
import {
  AgentPanel,
  agentRegistration,
  agentCard,
  aiPlugin,
  connectWallet,
  registerAgent,
  pinToIPFS,
  buildRegistrationJSON,
  getIdentityRegistry,
  IDENTITY_REGISTRY_ABI,
  REGISTRY_DEPLOYMENTS,
  agentRegistryId,
} from '@three-ws/sdk';
```

**Connect a wallet:**

```js
const { signer, address, chainId } = await connectWallet();
```

**Pin a file to IPFS:**

```js
const cid = await pinToIPFS(fileBlob, tokenInput.value);
// Returns a bare CID string: "QmXyz..."
```

**Full registration flow (without AgentKit wrapper):**

```js
const { agentId, registrationCID, txHash } = await registerAgent({
  name: 'Aria',
  description: 'Product guide',
  endpoint: 'https://yourapp.com',
  imageFile: avatarFile,
  services: [{ name: 'MCP', endpoint: 'https://yourapp.com/mcp', version: '2025-06-18' }],
  apiToken: tokenInput.value,
  onStatus: console.log,
});
```

### Permissions

The package also exports `PermissionsClient` from `@three-ws/sdk/permissions`. See the [SDK README](../sdk/README.md) for how to use it.

### TypeScript support

The SDK ships full TypeScript declarations. The package's `exports` map points each entry at its declarations (`types/index.d.ts` for the main entry, `types/solana.d.ts` and `types/solana-attestations.d.ts` for the Solana entries), so `tsc` resolves them automatically, with no `@types` package needed:

```ts
import { AgentKit } from '@three-ws/sdk';
import type {
  AgentKitOptions,
  AgentKitRegisterOptions,
  AgentPanelOptions,
  WalletConnection,
  RegisterAgentOptions,
} from '@three-ws/sdk';

const options: AgentKitOptions = {
  name: 'Aria',
  endpoint: 'https://yourapp.com',
  description: 'Product guide',
};

const agent = new AgentKit(options);
const result = await agent.register({ ipfsToken: tokenInput.value });
// result: { agentId: number, registrationCID: string, txHash: string }
```

---

## Building from source

```bash
git clone https://github.com/nirholas/three.ws

# Build the web component library
cd three.ws/packages/agent-3d
npm install
npm run build
# Output: dist/agent-3d.js
```

The output is a self-contained bundle — no import map or module resolution needed by the consumer.

### Versioning

The platform follows semantic versioning. The AgentKit SDK is versioned in `sdk/package.json`. Read `https://three.ws/agent-3d/versions.json` for every published web component channel; see [CDN versioning](./web-component.md#cdn-versioning) for what each one guarantees. Breaking changes only ship in major releases. See [`sdk/CHANGELOG.md`](https://github.com/nirholas/three.ws/blob/main/sdk/CHANGELOG.md) for the AgentKit release history.

---

## LobeChat plugin

A pre-built integration that embeds a live 3D avatar in the LobeChat sidebar. The avatar reacts to the LLM's tool calls — speaking, gesturing, and emoting in real time.

### One-click install

1. In LobeChat, open **Plugins → Plugin Store → Custom plugins**.
2. Paste the manifest URL: `https://three.ws/.well-known/lobehub-plugin.json`
3. Click **Install** and enter your Agent ID from the dashboard.

That is the manifest to install. `/.well-known/chat-plugin.json` is an older descriptor of the same four tools. SperaxOS, a LobeChat-lineage host that speaks the same protocol, uses `https://three.ws/.well-known/sperax-plugin.json`.

The plugin exposes four LLM-callable tools, each declared in the manifest's `api` array and backed by a real endpoint under `/api/chat-plugin/`:

| Tool | Payload | Effect |
|---|---|---|
| `render_agent` | `{ agentId }` | Swap the avatar in the sidebar |
| `speak` | `{ text, sentiment? }` | Avatar speaks with emotional valence (−1 to 1) |
| `gesture` | `{ name }` | Trigger `wave`, `nod`, `point`, or `shrug` |
| `emote` | `{ trigger, weight? }` | Inject emotion into the Empathy Layer |

Source is in [`chat-plugin/`](https://github.com/nirholas/three.ws/tree/main/chat-plugin). React and react-dom are external (provided by LobeChat at runtime) — the output is a single `dist/bundle.js`.

```bash
cd three.ws/chat-plugin
npm install
npm run build
```

---

## Related

- [Web Component](./web-component.md): the `<agent-3d>` element the bundle ships
- [JavaScript API](https://three.ws/docs/js-api): viewer, validator, and component internals
- [REST API Reference](./api-reference.md): the HTTP surface the SDK talks to
- [x402](https://three.ws/docs/x402): the payment packages listed above

---

## Runnable example

[`sdk/example/`](https://github.com/nirholas/three.ws/tree/main/sdk/example) A browser demo that imports the SDK source next to it and mounts an agent with `AgentKit`.
