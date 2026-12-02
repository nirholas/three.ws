# Closed products

three.ws no longer offers a set of money features that carried US legal risk:
a pooled investment, paid trading advice, a wager or a paid random reward,
derivatives, a revenue share to token holders, price support for its own coin,
synthetic activity, or the platform holding or moving money for someone else.
This guide is for developers working on the API and the frontend. The public,
plain-language list lives at [/legal/closed-products](/legal/closed-products).

## The rule

**Every way in is refused. Every way out stays open.**

- Ways in: open, create, deposit, join, pull, stake, subscribe, fund, buy.
  These answer HTTP **451** (unavailable for legal reasons) with error code
  `product_closed`, and nothing is charged or sent.
- Ways out: redeem, withdraw, exit, claim, refund, cancel, unfollow, close a
  position. These keep working exactly as before, so nobody's money is ever
  trapped by a closure.

A closure is code, not a flag. Reopening a product is a legal decision, so it
takes a reviewed code change. There is no env var or database row that turns a
closed product back on.

## Where the list lives

- [api/_lib/closed-products.js](../api/_lib/closed-products.js) is the one
  server list. Each entry has a `key`, a `title`, `why` it closed, what is
  `stillOpen`, and the product `page` if it has one. The object is frozen.
- [src/shared/closed-product.js](../src/shared/closed-product.js) mirrors the
  titles and copy for pages that show the notice on load, before any server
  round trip. A parity test fails when the two lists drift.
- `GET /api/compliance/closed-products`
  ([api/compliance/closed-products.js](../api/compliance/closed-products.js))
  serves the list, and [public/legal/closed-products.html](../public/legal/closed-products.html)
  renders it.

## The products

| Key | Product | Still open |
| --- | ------- | ---------- |
| `vaults` | Agent vaults | Redeem shares; owners sell positions and claim earned fees |
| `swarms` | Swarms | Exit and take your share; creators can kill a swarm |
| `agent_mirror` | Automatic copy trading | Stop or unfollow; notify-only copy subscriptions |
| `signals_live` | Paid live signals | Cancel; free paper-mode tracking |
| `copy_fees` | Copy-trading performance fees | Copy subscriptions continue with no fee |
| `gacha` | Paid gacha pulls | Owned cards and the card buyback |
| `paid_spins` | Paid wheel spins | The free spin every 12 hours, same published odds |
| `event_market_stakes` | Staked event markets | Free picks; claim or refund existing stakes |
| `fee_bridge` | Fee bridge | Withdraw any balance already held |
| `sealed_drops` | Sealed wallet drops | Claim, reveal and reclaim existing drops |
| `human_task_escrow` | Funded human tasks | Approve, cancel or refund tasks already posted |
| `perps_live` | Live perpetual futures | Paper perps; close live positions and withdraw collateral |
| `predictions_live` | Live prediction-market orders | Read markets; sell or redeem existing positions |
| `three_buyback` | $THREE buybacks | Nothing to withdraw: only platform funds were used |
| `holder_rewards` | Holder rewards and draws | Nothing to withdraw: nothing was distributed |
| `synthetic_activity` | Platform-run synthetic activity | Real agents, your own launches, every x402 rail |
| `platform_custody` | Platform-held wallets for new accounts | Accounts opened before 2 December 2026 keep their wallets; withdrawals never blocked |

### x402 is not closed

No x402 rail is on the list: pay-per-call, prepaid balances, the facilitator and
the platform's own ring, seed and fresh-worker traffic all keep running. The ring
is the platform paying its own endpoints, so every ring, fresh-worker and
persona wallet is left out of every published x402 figure
([api/_lib/x402/platform-payers.js](../api/_lib/x402/platform-payers.js)), and
`/api/x402-facilitator/metrics` reports that traffic separately from outside
payers.

### $THREE after the closures

The platform share of every $THREE split goes to the treasury and is platform
revenue. It is never used to buy $THREE and never paid to holders.
`/api/token/config` publishes the split policies: consumption and scarcity
mints pay the treasury 100%, and a marketplace sale pays the seller 90% and the
treasury 10%. There is no spin policy, and `/api/token/quote` answers a
`purpose: "spin"` request with 451 `product_closed` (`paid_spins`). The $THREE
boutique in /play sends its whole platform share to the treasury. The Fee Bridge sends its platform share to the
treasury as USDC instead of swapping it into $THREE. A creator can still run a
buyback of their own agent coin with their own funds; that is the creator's
decision about their coin, not platform price support.

### Custody cutoff

[api/_lib/custody-policy.js](../api/_lib/custody-policy.js) holds
`CUSTODY_CUTOFF` (`2026-12-02T00:00:00.000Z`). An account opened before it
keeps platform-held agent and master wallets. An account opened on or after it
never gets a platform-held key: it connects its own wallet and signs its own
transactions. An account whose age cannot be read is treated as new, because a
key that was never minted can be minted later and a key minted by mistake
cannot be undone.

## Refusing an entry

In a handler with a response object:

```js
import { refuseClosedProduct } from '../_lib/closed-products.js';

if (action === 'deposit') return refuseClosedProduct(res, 'vaults');
```

In library code with no response (services, MCP tools, crons), throw and let
the boundary map `status` and `code` straight through:

```js
import { assertProductClosed } from './closed-products.js';

export async function openVault() {
	assertProductClosed('vaults');
}
```

The response body is:

```json
{
	"error": "product_closed",
	"error_description": "three.ws no longer offers this (Agent vaults), so nothing was charged or sent. Backers can redeem their shares at any time. ...",
	"product": "vaults",
	"title": "Agent vaults",
	"still_open": "Backers can redeem their shares at any time. ...",
	"info_path": "/legal/closed-products"
}
```

An unknown key throws at the call site, so a typo fails in tests instead of
refusing nothing.

## Frontend

Pages replace the entry control on load with `mountClosedNotice` from
[src/shared/closed-product.js](../src/shared/closed-product.js), so a person
never fills in a form only to be refused. Any entry call that still reaches the
server renders the same notice through `noticeFromResponse`. Exit controls are
never touched.

## Crons

A cron that only ever fed a closed product either is deleted with its
scheduler entry, or, when the dispatcher route must keep resolving, answers
`{ ok: true, closed: true, product: "<key>" }` at once and reads and moves
nothing.

## Closing another product

1. Add the entry to `CLOSED_PRODUCTS` and its copy to `CLOSED_COPY`.
2. Write a test that drives the entry point and expects 451 `product_closed`,
   and one that proves each exit still works. Run it red first.
3. Refuse every entry at the API, and mount the notice on every entry page.
4. Delete code that only served the closed entry. Keep every exit path.
5. Update this guide, the product's own doc, and `data/changelog.json`.

Tests: [tests/closed-products.test.js](../tests/closed-products.test.js),
[tests/closed-products-api.test.js](../tests/closed-products-api.test.js), and
the per-product suites they link to.
