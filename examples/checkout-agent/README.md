# checkout-agent

A 3D agent that pays Coinbase Business checkout links. Paste a link, see the price, approve it, and the agent pays from its own wallet in USDC on Base. The seller gets a normal, paid checkout.

A second agent works the other way round: send it a payout and it makes a 3D model, spending part of its pay to hire another company's agent. Both run as web pages and as an MCP server, so an assistant can use them from a chat or a voice command.

| Page | What happens |
| --- | --- |
| `/` Get paid | You make a checkout, and the customer agent pays it. |
| `/hire` Hire | You send a payout, and the maker agent makes a 3D model you can download. |
| `/company` Company | Both together: one agent buys, one runs the shop, and the maker hires outside help. You approve the money. |

Also published on its own at [nirholas/checkout-agent](https://github.com/nirholas/checkout-agent). Not affiliated with Coinbase. For the seller side, see [coinbase-checkout-agent](../coinbase-checkout-agent/) and [paid-mcp-server](../paid-mcp-server/).

> **This spends real money.** Use a new wallet that holds only what you are willing to lose. The default limits are $1 per checkout and $5 in total.

## How the customer pays

1. A seller creates a checkout with the [Checkouts API](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/accept-x402-payments). Each one has a payment address for agents, called `x402_url`.
2. The agent reads the checkout's terms from Coinbase and shows you the amount.
3. After you approve, it signs a USDC authorization for exactly that amount. It needs no ETH.
4. Coinbase captures the payment and marks the checkout `COMPLETED`. A successful reply to the agent means the payment is authorized, so treat `COMPLETED` as the final word.

You can paste either the `x402_url` or the normal `https://payments.coinbase.com/payment-sessions/...` link.

## How the maker gets paid

1. You describe a 3D model and get an exact price, such as $0.51. Every job in a day has a different price, so a payment can only match one job.
2. You send that amount in USDC on Base to the maker's wallet.
3. The server watches Base for that payment. Then the maker plans the model and draws a concept image, both on Workers AI.
4. The maker pays [freeq.one](https://x402.freeq.one/tools), an unrelated service, $0.15 over x402 to turn the drawing into a 3D model. It keeps the rest.
5. You get the model as a GLB file, with a link to each payment on Base.

The maker only pays that one seller, at one fixed wallet, at most $0.15, once per job. Change `SELLER` in `src/studio.js` to use another. If the seller fails, the customer gets a custom 3D trophy instead, built in the browser.

The maker has its own wallet. Set `MAKER_PRIVATE_KEY` to choose it, or leave it out to derive one from `BUYER_PRIVATE_KEY` (see `makerKey()` in `src/service.js`). A payment for the wrong amount does not start a job and is not refunded automatically.

### Getting the maker's money out

Set your own `MAKER_PRIVATE_KEY` before anyone pays the maker, and you can open that wallet in any wallet app. If you left it out, this prints the derived key so you can import it. Run it on your own machine and keep the output private:

```bash
node --env-file=.dev.vars -e "import('viem').then(v => console.log(v.keccak256(v.concatHex([process.env.BUYER_PRIVATE_KEY, v.toHex('checkout-agent/maker')]))))"
```

## Status

A hosted demo is at [demo.three.ws](https://demo.three.ws); spending there is invite-only.

- **Maker:** works with real money on Base.
- **Customer:** experimental, not tried on a live checkout. Its tests run against a simulated Coinbase.

Two things to know before paying a checkout:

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

The AI models run on Cloudflare, so sign in first with `npx wrangler login`.

Open `http://localhost:8787/#YOUR_INVITE_CODE`.

Send a little USDC on Base to the agent's address. The page shows its balance, and `POST /api/wallet` returns the address.

## Deploy to Cloudflare

```bash
npx wrangler secret put BUYER_PRIVATE_KEY
npx wrangler secret put INVITE_CODE
npm run deploy
```

To use a domain held in another Cloudflare account, edit `edge/wrangler.jsonc` and run `npx wrangler deploy -c edge/wrangler.jsonc` with that account. Set `PUBLIC_URL` in `wrangler.jsonc` to your own address.

Anyone with the invite code can spend up to your limits, so use a long random one and share it carefully. Change the limits in `wrangler.jsonc` (1000000 is $1.00).

## Use it from an assistant

Add `https://YOUR_WORKER/mcp/YOUR_INVITE_CODE` as a remote MCP server (Streamable HTTP). The invite code is part of the address, so keep the whole URL private.

| Tool | What it does |
| --- | --- |
| `check_checkout` | Reads the price and who gets paid. Pays nothing. |
| `pay_checkout` | Pays, after you approve the amount. |
| `hire_agent` | Opens a 3D model job and returns the price and wallet to pay. Pays nothing. |
| `job_status` | Checks for the payment and returns the finished model's link. |
| `agent_wallet` | Shows the address, balance and remaining budget. |

## Safety

- It only contacts Coinbase's payment API, public Base nodes, Workers AI and the 3D seller, plus the download link that seller returns. It never opens the link you paste.
- It only signs USDC on Base, through the escrow contracts built into [`@x402/evm`](https://www.npmjs.com/package/@x402/evm).
- It refuses to pay if the price changed after you approved it.
- It reserves the money before signing, so two requests cannot both slip past a limit, and it pays each checkout once.
- If Coinbase does not confirm a payment, the agent keeps that money reserved and will not try again.

## License

[Apache-2.0](../../LICENSE)
