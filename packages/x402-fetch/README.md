# @three-ws/x402-fetch

@three-ws/x402-fetch is a zero-dependency JavaScript library for browser, Node.js and agent developers that wraps `fetch` so it automatically pays x402 payment challenges with a signed USDC authorization and retries the request.

A drop-in `fetch` that silently answers [x402](https://x402.org) payment
challenges. Wrap a wallet once, then call any paid [three.ws](https://three.ws)
(or CDP-x402 / agentic.market) endpoint as if it were free.

```bash
npm install @three-ws/x402-fetch
```

- **Zero production dependencies.** The secp256k1 / keccak256 / EIP-712 signing
  stack is inlined — no `viem`, `ethers`, or `@wagmi/core` pulled into your bundle.
- **Works in the browser and Node.** MetaMask / EIP-1193 providers, the three.ws
  agent SDK wallet, or a raw private key all work.
- **Safe by default.** A `maxPaymentUsd` guard refuses to auto-pay more than you
  authorize. Descriptive errors instead of silent failures.
- **USDC on Base.** Signs EIP-3009 `transferWithAuthorization` — the same payload
  MetaMask's `eth_signTypedData_v4` produces, byte-for-byte.

## Quick start

```js
import { withX402 } from '@three-ws/x402-fetch';

// Browser: pass the injected wallet provider.
const pay = withX402(window.ethereum, { maxPaymentUsd: 0.1 });

const res = await pay('https://three.ws/api/mcp', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});

const data = await res.json(); // paid + unlocked, transparently
```

On a `402 Payment Required`, the wrapper parses the challenge, selects the USDC-on-Base
requirement, signs the authorization, and retries with the `X-PAYMENT` header — all
before your `await` resolves. Non-402 responses pass through untouched.

## Wallet forms

**Browser (MetaMask / any EIP-1193 provider):**

```js
withX402(window.ethereum);
```

**Node.js (private key):**

```js
import { withX402 } from '@three-ws/x402-fetch';
import { privateKeyToWallet } from '@three-ws/x402-fetch/wallet';

const pay = withX402(privateKeyToWallet(process.env.WALLET_PRIVATE_KEY));
```

**Pre-built signer (three.ws agent SDK / viem account):**

```js
withX402({ address, signTypedData });
```

## Options

```js
withX402(wallet, {
	maxPaymentUsd: 1.0, // refuse to auto-pay more than this per request (default 0.10)
	onPayment: ({ amount, to, requestUrl }) => console.log(`paying $${amount} to ${to}`),
	timeout: 30000, // ms to wait for payment authorization (default 15000)
	network: 'eip155:8453', // prefer a specific CAIP-2 network from accepts[]
});
```

`maxPaymentUsd` is a hard guard: a challenge above the limit throws rather than
paying, so a misconfigured or hostile server can never silently overcharge you.

## When is a payment charged?

The wrapper only signs an EIP-3009 authorization. The seller decides whether to
settle it on-chain. The x402 reference middleware verifies the authorization, runs
the paid handler, and settles only when that handler answers below 400, so a
compliant seller does not charge you for its own 5xx. An authorization that is
never settled expires on its own at `validBefore` (the challenge's
`maxTimeoutSeconds`, 600 seconds when the challenge omits it).

What a seller sends inside a successful response (a CAPTCHA page, a refusal, a
wrong answer) is not something a generic `fetch` wrapper can judge. Bound that risk
with `maxPaymentUsd` and `onPayment`, and check whether a given call was actually
charged with `getPaymentReceipt`:

```js
import { withX402, getPaymentReceipt } from '@three-ws/x402-fetch';

const res = await pay(url);
const receipt = getPaymentReceipt(res); // decoded PAYMENT-RESPONSE / X-PAYMENT-RESPONSE
if (!res.ok && receipt?.success) {
	console.warn(`charged for a ${res.status}: tx ${receipt.transaction} on ${receipt.network}`);
}
```

`getPaymentReceipt` returns null when the seller attached no settlement receipt.

The paid retry resends the original request body. `Request` objects and streamed
bodies are copied before the first send, so a paid `POST` delivers the same bytes
both times.

## Compatibility alias

For parity with the upstream `x402-fetch` package, `wrapFetchWithPayment` is
exported with the fetch-first signature:

```js
import { wrapFetchWithPayment } from '@three-ws/x402-fetch';
const pay = wrapFetchWithPayment(fetch, wallet);
```

## Errors

| Message | Meaning |
| --- | --- |
| `no supported network/asset was found in accepts[]` | The server only offered networks/assets this wrapper can't sign (it signs USDC on Base / EVM EIP-3009). |
| `payment of $X exceeds maxPaymentUsd limit` | The challenge asked for more than your authorized ceiling. |
| `user rejected payment` | The wallet user cancelled the signature. |
| `payment submitted but server still returned 402` | The retry was still gated — usually an amount/recipient mismatch. |
| `server returned 402 but no parseable payment challenge was found` | The 402 response carried neither a `PAYMENT-REQUIRED` header nor a JSON body with an `accepts` list. |

## Examples

Runnable scripts live in [`examples/`](./examples): a zero-spend 402 discovery probe and a real env-gated paid call against the live three.ws Market Data API.

## FAQ

### How do I call a paid x402 endpoint from Node.js?
Wrap a private-key wallet once and use the result like `fetch`: `const pay = withX402(privateKeyToWallet(process.env.WALLET_PRIVATE_KEY), { maxPaymentUsd: 0.05 }); const res = await pay(url);`. The first request goes out unchanged, and only if the server answers `402` does the wrapper sign a USDC authorization and retry once with an `X-PAYMENT` header. Any response that is not a 402 is returned untouched.

### Can it pay Solana x402 endpoints?
No. This package signs EVM EIP-3009 `transferWithAuthorization` messages for USDC only, so a server that offers only a Solana requirement makes it throw `no supported network/asset was found in accepts[]`. For paying x402 services in USDC or $THREE from a Solana key, use the `@three-ws/x402-mcp` server instead.

### How do I stop it overspending?
Set `maxPaymentUsd`, which defaults to `0.10` per request. The price is computed from the atomic amount using USDC's fixed 6 decimals and only for USDC contracts the package has pinned, never from values the server claims, and a challenge above the limit throws before anything is signed. Use `onPayment` to log or veto-by-throwing before each signature.

### Does it need an API key or an account?
No account. You supply a signer: a private key for Node, an EIP-1193 browser provider (the injected wallet object shown in the Browser example above), or any object with `address` and `signTypedData`. The wrapper builds and signs the authorization locally and sends the signed `X-PAYMENT` header to the server you are calling.

### Does it work in the browser?
Yes. It has no production dependencies and uses `globalThis.fetch`, `crypto.getRandomValues` and `btoa`, so it bundles for browsers. Pass the injected EIP-1193 provider and it will be asked for accounts and an `eth_signTypedData_v4` signature when a payment is needed.

### How is it different from the upstream x402-fetch package?
The signing stack (secp256k1, keccak256, EIP-712) is inlined, so there is no EVM client library dependency. `wrapFetchWithPayment(fetch, wallet, options)` is exported with the upstream fetch-first signature for drop-in use, and `withX402` also accepts that order.

### Why did my call throw `payment of $X exceeds maxPaymentUsd limit`?
The endpoint priced the call above your ceiling. Check the price with a free probe first (`examples/discover.mjs` prints the parsed challenge without paying), then raise `maxPaymentUsd` for that wrapper if you accept the price.

## License

Apache-2.0. See [LICENSE](./LICENSE).
