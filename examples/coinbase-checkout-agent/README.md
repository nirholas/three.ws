# coinbase-checkout-agent

A 3D shop assistant that creates a [Coinbase Business](https://www.coinbase.com/business) payment link in the middle of a conversation, then notices when it has been paid.

- **Zero dependencies.** Node 22.9 or newer, nothing to install.
- **Sandbox by default.** Payments are simulated until you set `COINBASE_ENV=live`.
- **The key cannot spend.** Creating checkouts needs only the "View" scope, which cannot move money out of your account.
- **Assistants can shop here too.** The same shop answers MCP at `/mcp`.

The step-by-step version is the tutorial [Let your 3D agent take a payment with Coinbase](https://three.ws/tutorials/coinbase-checkout-agent).

## Run it

You need a Coinbase Business account and a [CDP secret API key](https://portal.cdp.coinbase.com/api-keys/secret) with the View scope.

```bash
cd examples/coinbase-checkout-agent
cp .env.example .env      # then fill in CDP_API_KEY_ID and CDP_API_KEY_SECRET
npm run check             # asks Coinbase to list checkouts; creates nothing
npm start                 # http://localhost:4020
```

Pick an item, open the payment link, and pay it with test USDC on Base Sepolia ([Coinbase's sandbox guide](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/sandbox) covers the free test funds). The agent celebrates when Coinbase reports the checkout as `COMPLETED`.

To **talk** to the agent, set `THREE_WS_AGENT_ID` to an agent from [three.ws/my-agents](https://three.ws/my-agents). It then learns the shop through the skill in [public/skill](./public/skill). Without an agent id, shoppers click and the agent reacts.

## How it fits together

```
shopper → 3D agent ─┐
shopper → page ─────┼→ this server (prices, API key) → Coinbase Checkouts API
assistant → /mcp ───┘
```

Three rules keep a confused model from costing money:

1. **The server sets every price.** Callers send a product code and a quantity. Any price they send is ignored.
2. **The page shows the link from the tool result**, never a link the model typed, and only if it is on `coinbase.com`.
3. **Paid means `COMPLETED`.** Not a redirect, not "the shopper said so", not `PROCESSING`.

## Files

| Path | What it is |
| --- | --- |
| [catalog.json](./catalog.json) | The shop. Change it to sell your own things. |
| [src/cdp-auth.js](./src/cdp-auth.js) | Signs requests for Coinbase, for both CDP key types. |
| [src/coinbase.js](./src/coinbase.js) | The Checkouts API client. |
| [src/shop.js](./src/shop.js) | Prices and orders. |
| [src/webhook.js](./src/webhook.js) | Checks that a webhook is really from Coinbase. |
| [src/mcp.js](./src/mcp.js) | `list_products`, `create_checkout` and `get_checkout` for assistants. |
| [src/app.js](./src/app.js) | HTTP routes. Also used by [watch-agent](../watch-agent). |
| [public/skill/](./public/skill) | The agent skill, in the standard four-file format. |

## Let an assistant shop

Put the server behind your own https address and add `https://your-domain/mcp` as a connector in an assistant that accepts remote MCP servers. Then ask it to buy a flat white. It gets a payment link for you to open; it cannot pay by itself and cannot change a price.

Live checkouts also return an `x402Url`, which a software agent with its own wallet can pay directly in USDC on Base. [checkout-agent](../checkout-agent) is the buyer for that: an agent that pays these links within spending limits you set. Coinbase's sandbox does not return one.

## Going live

1. Set `COINBASE_ENV=live`. The same key works. Start with a small item and pay it yourself.
2. Put the server behind https. It listens on `127.0.0.1` on purpose.
3. Behind a proxy every caller shares one address, so set your rate limits at the proxy.
4. Subscribe to [webhooks](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/webhooks) at `/webhooks/coinbase` and set `COINBASE_WEBHOOK_SECRET`.
5. Orders are kept in memory. Save them in your own database before you rely on this.

## Tests

`npm test` runs offline with Coinbase replaced by a recorder. It covers signing with both key types, server-side prices, what counts as paid, forged and old webhooks, MCP and file access. `npm run check` is the test against the real service.

Coinbase is a trademark of Coinbase, Inc. This is an independent example and is not endorsed by Coinbase.
