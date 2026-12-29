# Examples

Runnable examples for [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal)
— a zero-dependency, vanilla-JS payment modal for any x402 paid HTTP endpoint.

| Example | What it shows | Fastest way to try it |
| --- | --- | --- |
| [`plain-html/`](./plain-html) | No build step. Declarative `data-x402-*` buttons, a programmatic `pay()` call, and `x402:result` / `x402:error` event handling — all from a single CDN `<script>`. | Open `plain-html/index.html` in a browser (or serve the folder, e.g. `npx serve plain-html`). |
| [`react/`](./react) | A reusable `<X402Button>` component that wraps `pay()` with a dynamic import, so it is SSR-safe. | Copy `react/X402Button.jsx` into your app — see [`react/README.md`](./react/README.md). |
| [`server-express/`](./server-express) | A complete Express server that mounts the Solana checkout router and serves a demo paid endpoint returning a real x402 v2 challenge. | `cd server-express && npm install && npm start`, then open http://localhost:3000 |
| [`solana-crypto-paywall/`](./solana-crypto-paywall) | A full Solana flow with real settlement: $0.01 USDC unlocks live crypto prices. Uses mainnet and real USDC. | `cd solana-crypto-paywall && npm install && cp .env.example .env`, set `PAY_TO`, `npm start`, then open http://localhost:4021 |

## Which do I need?

- **EVM payments** sign in the browser (EIP-3009) — the **plain-html** or
  **react** client is all you need.
- **Solana payments** also require the **server-express** checkout endpoint to
  build and settle the transfer. See
  [`../docs/server-setup.md`](../docs/server-setup.md).

> The client examples point at placeholder endpoints
> (`https://api.example.com/...`). Swap in a real x402-enabled endpoint to take
> an actual payment.
