# agent-3d

The source of `<agent-3d>`, a web component that puts a 3D avatar on any web
page with one tag. It can stand on the page as decoration, or talk, listen and
answer when you connect it to an agent.

To use it in a project, install [`@three-ws/avatar`](../../avatar-sdk), which
ships the built version. Work here to change the component itself.

## Try it

You need Node 22 or newer.

```bash
npm install
npm run build
npm run dev
```

`npm run dev` opens [example/index.html](./example/index.html), a page with one
avatar on it:

```html
<script type="module" src="./dist/agent-3d.js"></script>

<agent-3d body="https://three.ws/avatars/default.glb"></agent-3d>
```

`body` takes any GLB, glTF or VRM file. Give the element a height in CSS.

## Common attributes

| Attribute | What it does |
| --- | --- |
| `body` | The avatar file to show |
| `agent-id` | Loads a published three.ws agent, with its chat and voice |
| `chat` | Adds the chat box to a plain avatar |
| `environment` | The lighting, by name or HDRI address |
| `background` | A CSS colour or `transparent` |
| `ar` | Lets phone visitors place the avatar in their room |
| `editor` | Opens the material and texture editor |
| `api-base` | The server used for agents and animations |

The full list is in the [embed spec](../../specs/EMBED_SPEC.md).

## Hosting it yourself

The component asks one server for agents, chat, voice and body animations. That
is the site its script came from, unless you set `api-base`. If you host the
script yourself and want the three.ws animations and agents, set
`api-base="https://three.ws"`. Without them the avatar still loads and stands.

Payments, wallets and on-chain features run only when a page uses them. They
run in the visitor's own wallet, which asks before anything is signed.

A paid skill shows its price in the token the seller chose, with that token's own
decimals. If the price at checkout differs from the one on screen, the card shows
the new price and asks again. Payment works with Phantom's injected provider and
with wallet-adapter providers. Before a purchase starts, the card asks the visitor
to accept the three.ws real-funds agreements, unless they already have.

### Agents that buy skills on their own

`autoBuying` in `src/runtime/skill-access.js` pays from an agent's stored wallet
without asking anyone, so it needs a maximum price:

```js
autoBuying({
	buyerAgentId,
	sellerAgentId,
	// Atomic units of one token. USDC has 6 decimals, so this is 0.50 USDC.
	maxPrice: {
		amount: '500000',
		currency_mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	},
});
```

It reads the skill's listed price before each purchase, and does not buy when
there is no price, when the price is above the maximum, or when it is in another
token. The maximum applies to each purchase, not to the total. Creating it
without `maxPrice` throws a `TypeError`.

## Skills and memory

Code from a skill bundle runs in a worker inside a hidden sandboxed iframe with
an origin of its own. It has no direct access to the page, its storage or its cookies.
`import()` of a script at an address is refused. `ctx.fetch`, `ctx.loadJSON` and
`import()` of JSON or text (`with: { type: 'json' }`) can send a request to any
address, your own site included, but always without cookies, and can read the
answer only if the server allows any origin (`Access-Control-Allow-Origin: *`).
Files for `ctx.loadClip` and `ctx.loadGLB` are loaded by the page itself, also
without cookies. They must be self-contained, as a `.glb` normally is: a buffer
or image at another address is not requested, so the model fails to load or
loads without that image. The skill gets a handle that only `ctx.viewer` methods
accept, or an error that says only that loading failed. The request comes from
the page, so for an address on its own site, or one that allows it, the skill
can tell whether a visitor who is not signed in would get a model there. The
reason for a failure is logged as a warning in the page's console (in a
production build, add `?debug` to the address). `ctx.call` runs the agent's
other tools, and the skill gets their answers. That includes `see_screen`, which
returns a picture of the avatar's canvas or the text visible on the page. APIs
that browsers keep for secure pages, such as `crypto.subtle`, may be missing in
the sandbox. The exception is a bundle that asks for `trusted-main-thread` and
comes from your page's origin or the one that served the component: it runs in
the page itself.

If your page sets a Content-Security-Policy and uses skills, it must allow
`blob:` in `script-src` and `worker-src`, and inline scripts by nonce or
`'unsafe-inline'`. The frame reuses the nonce of the first script on the page
that has one, and sits in a closed shadow root so that the page's CSS cannot
read the copy.

With `encrypted-ipfs` memory, every pinned file is encrypted, including the
index, which holds the names and descriptions. Files are sent under neutral
names (`memory-1.md`, `memory-2.md`, `MEMORY.md`), so the pin service sees the
agent's id and how many memories there are, their sizes and when they are saved,
but not their keys. Names sent by older versions are not changed. Bundles saved
with a readable index still load, and the next `save()` pins an encrypted one;
copies already pinned stay readable. Versions of this component older than that
change cannot read an encrypted index. `recall()` matches by text in the browser
in this mode, unless you set `memory.rankFn`.

A payment or tip that was sent but not confirmed within a minute may still go
through. So may one whose sending was cut off by a network error or got no answer,
and a payment can be confirmed while the server check after it fails or does not
answer. A request that stalls is given up after 10 to 30 seconds. The visitor then
sees the transaction and a **Check payment** or **Check tip** button. They can pay
again only once the first one is known to have failed or expired; a failure counts
once the network has confirmed it. A payment that was
seen on chain never counts as failed, whatever the server check answers. This is
remembered until the page is reloaded; the tip panel also forgets it when the
wallet is removed from the page.

All payment dialogs on a page share this for the same agent and tool. While one of
them is paying, the others ask the visitor to wait.

The tip QR code asks for the amount and token shown under it.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/element.js` | The `<agent-3d>` element |
| `src/viewer.js`, `src/viewer/` | The 3D viewer |
| `src/agent-avatar.js`, `src/animation-*.js` | Movement, looks and gestures |
| `src/runtime/`, `src/voice/` | Chat, speech and lip sync |
| `src/memory/`, `src/skills/` | What an agent remembers and can do |
| `src/editor/` | The in-page editor |
| `src/onchain/`, `src/erc8004/`, `src/solana/` | Wallets, payments and on-chain agents |
| `src/ar/` | Augmented reality |

Some comments name files in the three.ws website (`api/_lib/...`, `scripts/...`,
`public/...`). Those are not part of this package.

## Test and build

```bash
npm test             # unit tests
npm run build        # dist/agent-3d.js, one file
npm run build:split  # dist-split/, smaller first download
```

## Licence

Apache-2.0. The 3D viewer is based on
[three-gltf-viewer](https://github.com/donmccurdy/three-gltf-viewer) by
Don McCurdy (MIT), and the hand-wave sensing on
[Sonar](https://github.com/nirholas/sonar.cool) by Emanuel Perez (MIT). See
[NOTICE](./NOTICE).
