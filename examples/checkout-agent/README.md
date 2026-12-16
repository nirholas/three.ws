# checkout-agent

A 3D agent that pays Coinbase Business checkout links. Paste a link, see the price, approve it, and the agent pays from its own wallet in USDC on Base. The seller gets a normal, paid checkout.

A second agent works the other way round: send it a payout and it designs a 3D trophy. Both run as web pages and as an MCP server, so an assistant can use them from a chat or a voice command.

| Page | What happens |
| --- | --- |
| `/` Get paid | You make a checkout, and the customer agent pays it. |
| `/hire` Hire | You send a payout, and the maker agent designs a 3D trophy you can download. |
| `/company` Company | Both together: one agent buys, one runs the shop, one does the work. You approve the money. |

Also published on its own at [nirholas/checkout-agent](https://github.com/nirholas/checkout-agent). Not affiliated with Coinbase. For the seller side, see [paid-mcp-server](../paid-mcp-server/).

> **This spends real money.** Use a new wallet that holds only what you are willing to lose. The default limits are $1 per checkout and $5 in total.

## How the customer pays

1. A seller creates a checkout with the [Checkouts API](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/accept-x402-payments). Each one has a payment address for agents, called `x402_url`.
2. The agent reads the checkout's terms from Coinbase and shows you the amount.
3. After you approve, it signs a USDC authorization for exactly that amount. It needs no ETH.
4. Coinbase captures the payment and marks the checkout `COMPLETED`. A successful reply to the agent means the payment is authorized, so treat `COMPLETED` as the final word.

You can paste either the `x402_url` or the normal `https://payments.coinbase.com/payment-sessions/...` link.

## How the maker gets paid

1. You describe a trophy and get an exact price, such as $0.51. Every job in a day has a different price, so a payment can only match one job.
2. You send that amount in USDC on Base to the maker's wallet.
3. The server watches Base for that payment, then Workers AI picks a design from a fixed set of options. If the model fails three times, you get a standard trophy with your words on it.
4. Your browser builds the trophy in 3D and can save it as a GLB file.

The maker's wallet is derived from `BUYER_PRIVATE_KEY`, so that one key controls both wallets. To withdraw what the maker earned, use `makerKey()` in `src/service.js`. A payment for the wrong amount does not start a job and is not refunded automatically.

## Status

The tests cover signing, limits and failures against a simulated Coinbase. The maker's tests use a simulated Base node. Neither agent has been confirmed with a real payment yet. Two things to know:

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

The design model runs on Cloudflare, so sign in first with `npx wrangler login`.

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
| `hire_agent` | Opens a trophy job and returns the price and wallet to pay. Pays nothing. |
| `job_status` | Checks for the payment and returns the finished trophy's link. |
| `agent_wallet` | Shows the address, balance and remaining budget. |

## Safety

- It only contacts Coinbase's payment API, public Base nodes and Workers AI. It never opens the link you paste.
- It only signs USDC on Base, through the escrow contracts built into [`@x402/evm`](https://www.npmjs.com/package/@x402/evm).
- It refuses to pay if the price changed after you approved it.
- It reserves the money before signing, so two requests cannot both slip past a limit, and it pays each checkout once.
- If Coinbase does not confirm a payment, the agent keeps that money reserved and will not try again.

## License

[Apache-2.0](../../LICENSE)
