# coinbase-checkout-agent

A 3D shop assistant that creates a [Coinbase Business](https://www.coinbase.com/business) payment link when a shopper picks something, then notices when it has been paid. AI assistants can use the same shop over MCP.

- No dependencies. You need Node.js 22.9 or later.
- It uses Coinbase's sandbox until you set `COINBASE_ENV=live`. Sandbox payments use test USDC.
- The API key needs only the View permission, which [Coinbase says](https://docs.cdp.coinbase.com/coinbase-business/authentication-authorization/api-key-authentication) covers the Checkouts API and does not move funds out of your account.

This is the seller. [checkout-agent](../checkout-agent/) is the buyer: an agent that pays Coinbase links from its own wallet.

## Run it

You need a Coinbase Business account and a [secret API key](https://portal.cdp.coinbase.com/api-keys/secret) with the View permission. Create the key in the portal's Live mode, even for the sandbox. Sandbox-mode keys do not support the Checkouts API.

From `examples/coinbase-checkout-agent`:

```bash
cp .env.example .env   # then fill in CDP_API_KEY_ID and CDP_API_KEY_SECRET
npm run check          # lists checkouts to test the key; creates nothing
npm start              # http://localhost:4020
```

Pick an item, open the payment link and pay it with test USDC on Base Sepolia. Coinbase's [sandbox guide](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/sandbox) explains how to get some: one faucet claim gives 1 USDC, with at most 10 claims per 24 hours. The cheapest item costs 3.75, so claim four times first or lower a price in [catalog.json](./catalog.json). The page checks the payment every four seconds and the agent celebrates when it is complete.

Without a key the shop still opens, but creating a checkout returns an error that says what to set.

The page loads the 3D agent and its avatar from three.ws, so the browser needs internet access. The rest of the page works without them.

To let shoppers talk to the agent, set `THREE_WS_AGENT_ID` to an agent from your three.ws account. The page then installs the skill in [public/skill](./public/skill/), which gives the agent the three shop tools.

## Example

With the server running:

```bash
curl http://localhost:4020/api/checkouts \
  -H 'content-type: application/json' \
  -d '{"sku":"croissant","quantity":2}'
```

```json
{
  "id": "68f7a946db0529ea9b6d3a12",
  "item": "2 x Butter croissant",
  "amount": "7.50",
  "currency": "USD",
  "status": "ACTIVE",
  "paid": false,
  "url": "https://payments.coinbase.com/payment-sessions/...",
  "sandbox": true
}
```

## How it stays safe

- **The server sets every price.** Callers send a product code and a quantity. Any price they send is ignored.
- **The page shows the link from the tool result**, not one the model wrote. The server refuses links that are not on `coinbase.com`.
- **Paid means `COMPLETED`.** A redirect, a `PROCESSING` status or the shopper's word is not enough.

## API

| Route | What it does |
| --- | --- |
| `GET /api/shop` | Shop name, currency and products. |
| `POST /api/checkouts` | Creates a checkout from `{ "sku", "quantity" }`. Quantity is 1 to 20. |
| `GET /api/checkouts/:id` | The order and whether it is paid. Asks Coinbase at most once every two seconds per order. |
| `POST /webhooks/coinbase` | Receives signed Coinbase webhooks. |
| `POST /mcp` | MCP over Streamable HTTP, with `list_products`, `create_checkout` and `get_checkout`. Requests from web pages are refused. |

Each address can create 20 checkouts a minute. Errors look like `{ "error": "unknown_product", "message": "..." }`.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` | none | The Coinbase key. Ed25519 and ECDSA (P-256) keys both work. |
| `COINBASE_ENV` | `sandbox` | `live` takes real money. |
| `COINBASE_WEBHOOK_SECRET` | none | The secret Coinbase returns when you subscribe to webhooks. Without it, every webhook is refused. |
| `THREE_WS_AGENT_ID` | none | A three.ws agent that shoppers can talk to. |
| `PORT` | `4020` | The server listens on `127.0.0.1` only. |

To sell your own things, edit [catalog.json](./catalog.json).

## Going live

1. Set `COINBASE_ENV=live`. The same key works. Start with a cheap item and pay for it yourself.
2. Put the server behind an https proxy. All callers then share the proxy's address, so set your rate limits there.
3. Subscribe to [webhooks](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/webhooks) at `/webhooks/coinbase`. For sandbox events the subscription needs the label `"sandbox": "true"`.
4. Orders are kept in memory and are lost on restart. Only the last 500 are kept: the oldest is dropped, paid or not. Save them in a database before you rely on this.

With an https address you can add `https://YOUR_DOMAIN/mcp` to an assistant that accepts remote MCP servers. It gets a payment link for you to open.

Live checkouts can also include an `x402Url`, which a software agent with a wallet can pay in USDC on Base.

## Files

| Path | What it is |
| --- | --- |
| [src/cdp-auth.js](./src/cdp-auth.js) | Signs requests to Coinbase. |
| [src/coinbase.js](./src/coinbase.js) | Client for the Checkouts API. |
| [src/shop.js](./src/shop.js) | Prices and orders. |
| [src/webhook.js](./src/webhook.js) | Checks webhook signatures. |
| [src/mcp.js](./src/mcp.js) | The MCP server. |
| [src/app.js](./src/app.js) | HTTP routes and static files. |
| [public/](./public/) | The shop page and the agent skill. |

## Tests

```bash
npm test
```

The tests run offline with a stand-in for Coinbase. `npm run check` is the only command that tests against the real service.

## License

[Apache-2.0](../../LICENSE). Coinbase is a trademark of Coinbase, Inc. This is an independent example and is not endorsed by Coinbase.
