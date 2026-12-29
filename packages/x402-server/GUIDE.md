# @three-ws/x402-server

Charge for an HTTP endpoint with [x402](https://www.x402.org). A caller without payment gets a `402` answer with the price. They pay, call again, and your code runs.

```bash
npm install @three-ws/x402-server
```

Needs Node.js 22.20 or newer. The Solana packages listed as peer dependencies are only needed to run your own facilitator.

## Charge for a route

```js
import express from 'express';
import { paid } from '@three-ws/x402-server';

const app = express();

app.get(
	'/report',
	paid(
		{
			price: '10000', // $0.01, USDC has six decimals
			payTo: { solana: 'your-solana-address' },
			feePayer: 'your-facilitators-fee-payer-address',
		},
		(req, res) => res.json({ ok: true }),
	),
);

app.listen(3000);
```

Use an address whose key you hold. Payments sent to a wrong address cannot be returned.

The order is always: check the payment, run your code, take the payment, send the answer. If your code throws, the caller is not charged. With `streaming: true` the payment is taken first, because a stream cannot be held back.

To see the full exchange without a wallet or network, run `node examples/loopback-demo.mjs`. More are in [`examples/`](examples/README.md).

## Main options

| Option | Purpose |
|---|---|
| `price` | Amount in the token's smallest unit |
| `payTo` | Your address per network: `solana`, `base`, `base-sepolia` |
| `asset` | `'usdc'` (default) or `'three'` |
| `acceptThree` | Also accept $THREE on Solana |
| `feePayer` | The facilitator account that pays Solana network fees |
| `facilitator` | The service that checks and settles payments |
| `feeBps`, `feeTo` | Send part of the price to a second address, at most 10% |
| `onSettled` | Called after each payment |

For full control use `buildChallenge()`, `verifyPayment()` and `settlePayment()`. All types are in [`src/index.d.ts`](src/index.d.ts).

## Run your own facilitator

A facilitator checks payments and submits them to the network. The default is a public one. See [Run a facilitator](docs/run-a-facilitator.md) to host your own on Solana.

## License

Apache-2.0
