# three.ws — x402 for VS Code

three.ws x402 (`@three-ws/vscode-x402`) is a Visual Studio Code extension that lets developers browse paid x402 APIs and MCP tools, decode their `402 Payment Required` challenges, and pay for a call from a local wallet key, with the amount, token and network confirmed before anything is signed.

Browse the [x402](https://three.ws/x402.md) bazaar, decode `402 Payment Required`
challenges, and pay per call for paid APIs and MCP tools in **USDC or $THREE on
Solana**, or **USDC on Base** and other EVM chains, without leaving your editor.
Powered by [three.ws](https://three.ws).

x402 is a protocol for developers and agents, not end users, so unlike a 3D
viewer this is genuinely editor-native: the people wiring up paid endpoints and
calling them live in VS Code.

## Pay with $THREE on Solana

Set `threewsX402.preferToken` to `three` to prefer endpoints that accept the
three.ws ecosystem token.

- **Symbol:** `$THREE`
- **Network:** Solana
- **Contract address:** `FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`
- **Payment scheme:** x402 `exact` through `@x402/svm`

The extension only selects $THREE when the endpoint advertises that exact mint
in its 402 challenge. It shows the amount, network, paying address, and
recipient, then requires explicit confirmation before signing. Read the full
[x402 for VS Code guide](https://three.ws/docs/x402-vscode).

## Features

- **Bazaar sidebar** — live list of paid x402 HTTP APIs and MCP tools, merged
  across every facilitator via the three.ws discovery proxy
  (`/api/bazaar/list`, `/api/bazaar/search`). Filter by type, price, and tag;
  full-text search.
- **Inspect an endpoint** — paste any URL and decode its 402 challenge: every
  accepted network, asset, scheme, price (in USD), and `payTo`, with the rail
  each accept settles on (`[solana]` / `[evm]`) and the one this wallet can
  satisfy flagged.
- **Pay & call** — make a real paid request and settle it on the right rail
  automatically: **USDC or $THREE on Solana** via the real `@x402/svm` `exact`
  scheme, or **USDC on Base** and other EVM chains via
  [`@three-ws/x402-fetch`](../x402-fetch). The exact USD amount, token, and
  network are shown and confirmed before signing; a spending cap blocks anything
  above your limit. The response body and on-chain settlement receipt (tx hash)
  render inline.
- **Two secure wallets** — an EVM key and a Solana key, each stored only in VS
  Code SecretStorage (the OS keychain). Never in settings, never on disk in
  plaintext. The status bar shows both derived addresses.
- **Scaffold a paid endpoint** — generate a working `api/x402/<slug>.js` that
  follows the repo's canonical `paidEndpoint()` pattern, wired end-to-end from
  the first deploy.

## Setup

1. Install the extension and open the **x402 Bazaar** view in the activity bar.
2. Set a wallet key for the rail you want to pay on:
   - **x402: Set Solana Wallet Key** — a base58 secret key (or JSON byte array)
     for a funded Solana wallet holding USDC and/or $THREE.
   - **x402: Set EVM Wallet Key** — a `0x` + 64 hex key for a funded Base USDC
     wallet.
   Either or both; keys are stored in your OS keychain.
3. Browse or search the bazaar, open a service, and **Pay & call**.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `threewsX402.origin` | `https://three.ws` | Host of the bazaar discovery API. |
| `threewsX402.maxPaymentUsd` | `0.10` | Per-request spending cap, in USD. |
| `threewsX402.confirmEachPayment` | `true` | Confirm the exact amount before signing. |
| `threewsX402.network` | `""` (auto) | Preferred CAIP-2 network when a service accepts several (`solana:…` or `eip155:…`). Auto prefers USDC on Solana, then Base. |
| `threewsX402.preferToken` | `auto` | Token to pay when several are offered: `auto` (USDC first, then $THREE), `usdc`, or `three`. |
| `threewsX402.filters` | `{ "type": "http" }` | Default bazaar filters. |

The USD spending cap applies to USDC payments. A non-stable token such as
`$THREE` is always shown in token units and always requires explicit
confirmation because the 402 challenge does not provide a fiat conversion.

## How payment works

The extension reads the 402 challenge and picks a payable requirement across both
rails, honouring `network` and `preferToken`.

- **Solana** (`solana:*`): the real `@x402/svm` `exact` scheme signs an SPL
  transfer of the selected token (USDC or **$THREE**, mint
  `FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`) from your key and retries with
  the `X-PAYMENT` proof. This is the same buyer `@three-ws/x402-mcp` uses.
- **EVM** (`eip155:*`): [`@three-ws/x402-fetch`](../x402-fetch) signs a USDC
  **EIP-3009** `transferWithAuthorization` on Base (or another EVM chain) and
  retries with the proof.

Either way the merchant settles on-chain and returns the work plus a settlement
receipt, rendered inline with the token, network, and transaction hash. A
service that only accepts a rail you have no key for is flagged, and the
extension offers to set the matching wallet.

## FAQ

### How do I install and run it?

The documented way is to run it from this package. Run `npm install` and `npm run build` in `packages/vscode-x402`, open the folder in VS Code and press F5 to launch an Extension Development Host. Then open the **x402 Bazaar** view in the activity bar and set a wallet key (see Setup). It needs VS Code 1.85 or newer.

### Do I need a three.ws account or an API key?

No. Browsing the bazaar is a plain request to the discovery API at `threewsX402.origin` (default `https://three.ws`) and sends no credentials. You only need a funded wallet key for the rail you want to pay on, either a Solana key (USDC or $THREE) or an EVM key (USDC).

### Where are my wallet keys stored, and can the extension spend without asking?

Keys go only into VS Code SecretStorage (the OS keychain), never into settings or files, and you can remove either one with the Clear Solana or Clear EVM Wallet Key command. Unless you turn off `threewsX402.confirmEachPayment`, every payment shows a modal with the amount, token, network and paying address first. If a USDC price is above `threewsX402.maxPaymentUsd` (default 0.10 USD) you are asked whether to raise the cap for that call, and cancelling stops the request.

### Does the spending cap apply to $THREE payments?

No. The cap compares USD amounts, and a 402 challenge for a non-stable token such as $THREE carries no fiat price, so that amount is shown in token units and always needs your explicit confirmation. An endpoint that answers without a 402 is simply called and nothing is signed.

### Which token and network does it choose when an endpoint accepts several?

If `threewsX402.network` is set and the endpoint offers that CAIP-2 network, that one wins. Otherwise `threewsX402.preferToken` applies (`three` picks $THREE and `usdc` picks USDC when offered). In `auto` mode the order is USDC on Solana, then any other Solana option such as $THREE, then USDC on an EVM network. Only requirements for rails where you have set a key are considered.

### What does "No requirement this wallet can satisfy" mean?

The endpoint's 402 challenge has nothing this extension can sign with the keys you have set. It pays the x402 `exact` scheme on Solana, and USDC through EIP-3009 authorizations on EVM networks. If the endpoint is payable on a rail you have no key for, the Pay & call flow offers to set that key.

### Can I look at what an endpoint charges without paying?

Yes. **x402: Inspect Endpoint (decode 402 challenge)** makes one unpaid GET request and prints every accepted network, scheme, price and `payTo` in the x402 output channel, marking the one your keys can pay. It never signs or pays.

### What does "Scaffold a Paid Endpoint" generate?

It writes `api/x402/<slug>.js` into the first workspace folder, with the price you enter and Solana listed before the EVM network in the challenge. The file imports `paidEndpoint()` from `../_lib/x402-paid-endpoint.js` and two related helpers, so it only runs inside a three.ws-style project that has those modules. The handler body is an echo that you replace with real work.

## Development

```bash
npm install
npm run build        # bundle to dist/extension.cjs
npm run watch        # rebuild on change
npm test             # requirement selection, token rules, scaffold template
```

Press <kbd>F5</kbd> in VS Code to launch an Extension Development Host.

Apache-2.0 (see [LICENSE](./LICENSE)) · part of the
[three.ws](https://three.ws) monorepo.
