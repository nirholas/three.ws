# three.ws x402 for VS Code

Find paid APIs, see what a call costs, and pay for one call at a time without leaving the editor. Payments use [x402](https://www.x402.org), in USDC on Solana or Base, or in $THREE on Solana.

## What you can do

| Command | What it does |
|---|---|
| **x402: Search Bazaar** | Find a paid service |
| **x402: Inspect Endpoint** | Show the price of any address, without paying |
| **x402: Pay & Call Endpoint** | Pay once and show the answer |
| **x402: Scaffold a Paid Endpoint** | Write a starter file for a paid endpoint |
| **x402: Set Wallet Key** | Save a wallet key for Base |
| **x402: Set Solana Wallet Key** | Save a Solana wallet key |

The starter file imports helper modules from `api/_lib`, which are part of the three.ws server and not of this repository. Change those imports to your own x402 library, for example [`@three-ws/x402-server`](../x402-server/GUIDE.md).

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `threewsX402.maxPaymentUsd` | `0.1` | Never pay more than this for one request |
| `threewsX402.confirmEachPayment` | `true` | Ask before every payment |
| `threewsX402.preferToken` | `auto` | `auto` picks USDC first |
| `threewsX402.network` | empty | Prefer one network |

Keys are kept in the editor's secret storage. Use a wallet that holds only a small amount.

## Build it yourself

```bash
npm ci
npm test
npm run build
```

## License

Apache-2.0
