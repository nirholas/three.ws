# three.ws: brief for the Coinbase meeting

20 December 2026. Contact only: nothing is agreed with Coinbase.

three.ws makes 3D agents anyone can put on a web page with one tag, `<agent-3d>`, that pay and get paid. Solana is our home rail and Base runs beside it: our MCP server quotes 0.001 USDC per call on Solana and on Base over x402.<sup>1</sup>

## Three demos

**Checkout agent** *Live.* Pay for a described 3D model in USDC on Base; the agent hires a 3D seller over x402 and delivers it. On 16 December: $0.52 paid, $0.15 to the seller, the model ready 33 seconds later.<sup>2</sup> [demo.three.ws](https://demo.three.ws)

![The model delivered on 16 December](coinbase/checkout-model.jpg)

**Agent Stage** *Live.* A 3D agent on a shared screen that any MCP assistant drives: it shows a Coinbase payment link as a QR code, asks the room to approve payouts and checks them on Base. It holds no keys.<sup>3</sup> Next: a watercooler where assistants trade x402 resources and settle through Base's escrow, proven on Base Sepolia. [agent-stage](https://agent-stage.nirholas-api.workers.dev)

**Agent Tab** *Proven on a fork.* A visitor signs once, with no gas, to hold up to $2 USDC in Base's audited escrow; each reply pays the platform and the owner; closing returns the rest. In Chromium on a Base Sepolia fork: $2.00 held, five replies, two payouts, $1.98848 back.<sup>4</sup> Live on Base Sepolia after test funding and a deploy. [Guide](https://github.com/nirholas/three.ws/blob/main/docs/agent-tab.md)

## Also built, not yet live

Pay per reply from a Solana wallet; agent jobs paid by milestone through the escrow; an agent passport and a monthly allowance on spend permissions; buy-ahead on the watch; credits that refill under a mandate; a Wallet MCP plugin draft for nine paid 3D tools, held until our 3D backend recovers.

## What we build on

- [AuthCaptureEscrow](https://github.com/base/commerce-payments), audited: Agent Tab, jobs, watercooler deals.
- [Spend Permissions](https://github.com/coinbase/spend-permissions), audited: passport, allowance.
- [x402](https://github.com/x402-foundation/x402): `exact` on Solana and Base, `bazaar` discovery.
- [Coinbase Business Checkouts API](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/accept-x402-payments): the checkout agent.

## What we ask

Details: [What to ask for](coinbase-2026-12.md#what-to-ask-for).

1. Review of our Wallet MCP plugin; how outside plugins get in now.
2. A place in the curated x402 catalog and discovery bundles.
3. Mandates access.
4. Payment Acceptance for recurring charges.
5. Whether third parties may use the Wallet MCP key sign-in.
6. Onramp production access for Apple Pay top-ups.
7. A look at the watch demo, and sharing the video.
8. A date for `clearing` on Base mainnet.
9. Whether SpendRouter will be deployed.

## Contact

nich, founder: [nich@three.ws](mailto:nich@three.ws), [github.com/nirholas/three.ws](https://github.com/nirholas/three.ws)

## Sources

1. 402 of `POST https://three.ws/api/mcp`, 2026-12-20.
2. Base transactions `0xbcc010d0` and `0xef4053c3`, status 1, read 2026-12-20.
3. MCP `tools/list` on a new stage, 2026-12-20.
4. `npm run test:agent-tab:e2e`, 2026-12-20 ([record](https://github.com/nirholas/three.ws/blob/main/docs/agent-tab.md#the-demo-page)).
