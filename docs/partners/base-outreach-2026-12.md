# Base outreach, December 2026

Record of our outreach to Rahul on the Base side about x402, sent on X on 2026-12-12. It has the public reply, the DM that followed it, and what we asked for, so whoever picks up the thread can see exactly what was said.

The Base and Coinbase programs we track (Base Builder Grants, Base Ecosystem Fund, CDP x402 Bazaar) are in the [Coinbase section of crypto-programs.md](./crypto-programs.md#coinbase). Follow-up cadence comes from [outreach-plan.md](./outreach-plan.md#cadence-and-follow-up). Contact with Coinbase Business, and what Coinbase offers for co-marketing, is in [coinbase-2026-12.md](./coinbase-2026-12.md).

## Status

| Date | Channel | Action | Status |
|---|---|---|---|
| 2026-12-12 | X, public reply | Replied to Rahul's post with the x402 pitch below | Sent |
| 2026-12-12 | X, DM | Sent the follow-up DM below | Sent, waiting on a reply |

Next step: if nothing comes back by 2027-01-02 (21 days), send one short follow-up. Add each reply, call or decline to the table above.

## Public reply

> Hey Rahul, this is basically what we built at three.ws. every datapoint is its own x402 endpoint: one URL, one value, one payment. a coin's price, a yield pool's APY, a token's security check, $0.0005 each. over 1.1M of them, plus 4,519 bigger endpoints.
>
> no API keys, no prepaid balance. we run our own facilitator and have 110K+ settlements through it on mainnet.
>
> our facilitator is merged into @x402scan
>
> http://github.com/Merit-Systems/x402scan/pull/1032
>
> we're building on Base and Solana today and would love to go deeper on Base. sending you a DM now

## DM

> hey Rahul, following up on my reply.
>
> quick context: three.ws runs a self-hosted x402 facilitator with 110K+ mainnet settlements. we have 1.1M+ single-datapoint endpoints (prices, APYs, token security checks, $0.0005 each) and 4,519 larger ones. no API keys, no prepaid balance. the facilitator is merged into x402scan: github.com/Merit-Systems/x402scan/pull/1032
>
> we're live on Base and Solana and want to push more of the volume to Base. a few things we'd love your take on:
>
> - getting our endpoints into whatever discovery or listing Base is building for x402 services
> - anything we should change in the facilitator to work better with Base's tooling
> - whether there's a builder program or co-marketing path that fits
>
> happy to do a 15 min call or just keep it here, whichever is easier. what's the best way to go deeper on Base from your side?

## What we asked for

1. **Discovery.** A listing for our endpoints in whatever Base offers for finding x402 services. The CDP x402 Bazaar is the known option. Its listing requires settling through the CDP facilitator, and we run our own, so ask whether that rule has any flexibility.
2. **Facilitator fit.** Anything we should change so our facilitator works better with Base tooling.
3. **Programs.** A builder program or co-marketing route. Base Builder Grants (Season 2) is the closest match. Builder Codes (ERC-8021) are its first eligibility step.

## Claims in these messages

Every number above was current when it was sent on 2026-12-12. Check them again with `npm run partners:proof` before using them in a follow-up:

- 1.1M+ single-datapoint x402 endpoints at $0.0005 each, plus 4,519 larger endpoints
- 110K+ mainnet settlements through the self-hosted facilitator
- Facilitator merged into x402scan: [Merit-Systems/x402scan#1032](https://github.com/Merit-Systems/x402scan/pull/1032)
