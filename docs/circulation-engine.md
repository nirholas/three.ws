# Circulation Engine (closed)

The circulation engine is closed. It is listed as the closed product
`synthetic_activity` in [api/_lib/closed-products.js](../api/_lib/closed-products.js),
together with the platform-wide coin launcher and the self-paying x402 ring.

> Source: [`api/_lib/circulation.js`](../api/_lib/circulation.js), cron entry
> [`api/cron/pulse-tick.js`](../api/cron/pulse-tick.js). Test:
> [`tests/synthetic-activity-closed.test.js`](../tests/synthetic-activity-closed.test.js).

## What it did

The engine ran a pool of platform-owned agents (tagged
`meta.circulation = 'true'`) from one treasury wallet. Every minute it had them
tip and pay each other, trade $THREE, launch coins, buy each other's skills and
assets, take and use trials, and write each other five-star reviews.

The transfers were real, but both sides were the platform. Under US law that is
wash trading and fake reviews, and it inflated every public figure the platform
published about itself: marketplace sales and buyers, ratings, tip and payment
volume, coin launches and agent counts.

## What is left

- `runCirculationTick()` returns `{ ok: true, closed: true, product: "synthetic_activity" }`
  and reads and moves nothing. `pulse-tick` keeps its route and returns that
  body, so any scheduler entry still pointing at it is harmless.
- `cloneAvatarFor(userId, name)` stays in `api/_lib/circulation.js`. Agent
  avatars (`api/_lib/agent-avatars.js`) and the teams runtime use it to give a
  new agent a copy of a stock avatar. It has nothing to do with synthetic
  activity.
- The persona set (`circulation-personas.js`), every action handler, the
  governor and the trial funnel are deleted.

## Rows already written

Nothing is deleted from the database: those rows are the record of what
happened. Every public figure leaves them out at read time instead:

- Agent counts (`/api/home-stats`, `/api/platform/stats`, `/api/platform/analytics`)
  skip agents with `meta.circulation = 'true'` or a `meta.ring_persona`.
- The Money Pulse (`/api/pulse`) feed, graph, stats, marketplace and trading
  views gate every agent on the same predicate, and drop custody rows whose
  counterparty wallet belongs to one of those agents.
- Marketplace sales, buyer counts and ratings
  (`/api/marketplace`, `/api/marketplace/reviews`, the analytics page, the
  Pulse marketplace view) leave out purchases and reviews written by machine
  accounts (`users.service_account`).
- Coin-launch counts leave out coins minted by platform-operated agents or by
  the closed global launcher scope.

## Funds

Only platform wallets took part, so no user money is held. Any SOL or $THREE
left in the treasury or pool wallets is platform money; the treasury secret
(`CIRCULATION_TREASURY_SECRET`) stays configured because the platform treasury
and agent activation still use it.

## Related

- [Closed products](closed-products.md): the closure rule and the full list.
- [x402 ring economy](x402-ring-economy.md): the self-paying x402 loop. It is
  not closed; its payer wallets are left out of every public figure.
- [Pump launcher](pump-launcher.md): only user-scoped launches run.
