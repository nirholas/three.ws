# checkout-agent

A 3D agent that pays Coinbase Business checkout links. Paste a link, see the price, approve it, and the agent pays from its own wallet in USDC on Base. The seller gets a normal, paid checkout.

It also runs as an MCP server, so an assistant can do the same thing from a chat or a voice command.

Also published on its own at [nirholas/checkout-agent](https://github.com/nirholas/checkout-agent). Not affiliated with Coinbase. For the seller side, see [paid-mcp-server](../paid-mcp-server/).

> **This spends real money.** Use a new wallet that holds only what you are willing to lose. The default limits are $1 per checkout and $5 in total.

## How it works

1. A seller creates a checkout with the [Checkouts API](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/accept-x402-payments). Each one has a payment address for agents, called `x402_url`.
2. The agent reads the checkout's terms from Coinbase and shows you the amount.
3. After you approve, it signs a USDC authorization for exactly that amount. It needs no ETH.
4. Coinbase captures the payment and marks the checkout `COMPLETED`. A successful reply to the agent means the payment is authorized, so treat `COMPLETED` as the final word.

You can paste either the `x402_url` or the normal `https://payments.coinbase.com/payment-sessions/...` link.

## Status

The tests cover signing, limits and failures against a simulated Coinbase. A payment against a live checkout has not been confirmed yet. Two things to know:

- Turning a normal link into an agent link relies on both using the same session id, as they do in Coinbase's docs. If that fails, paste the `x402_url`.
- The seller's account must be enabled for agent payments. If a checkout has no `x402_url`, it is not. Coinbase's sandbox does not return one either.

## Run it

From `examples/checkout-agent`:

You need Node.js 22.18 or later.

```bash
npm install
npm test
cp .dev.vars.example .dev.vars   # then fill in both values
npm run dev
```

Open `http://localhost:8787/#YOUR_INVITE_CODE`.

Send a little USDC on Base to the agent's address. The page shows its balance, and `POST /api/wallet` returns the address.

## Deploy to Cloudflare

```bash
npx wrangler secret put BUYER_PRIVATE_KEY
npx wrangler secret put INVITE_CODE
npm run deploy
```

Anyone with the invite code can spend up to your limits, so use a long random one and share it carefully. Change the limits in `wrangler.jsonc` (1000000 is $1.00).

## Use it from an assistant

Add `https://YOUR_WORKER/mcp/YOUR_INVITE_CODE` as a remote MCP server (Streamable HTTP). The invite code is part of the address, so keep the whole URL private.

| Tool | What it does |
| --- | --- |
| `check_checkout` | Reads the price and who gets paid. Pays nothing. |
| `pay_checkout` | Pays, after you approve the amount. |
| `agent_wallet` | Shows the address, balance and remaining budget. |

## Safety

- It only contacts Coinbase's payment API and public Base nodes. It never opens the link you paste.
- It only signs USDC on Base, through the escrow contracts built into [`@x402/evm`](https://www.npmjs.com/package/@x402/evm).
- It refuses to pay if the price changed after you approved it.
- It reserves the money before signing, so two requests cannot both slip past a limit, and it pays each checkout once.
- If Coinbase does not confirm a payment, the agent keeps that money reserved and will not try again.

## License

[Apache-2.0](../../LICENSE)
