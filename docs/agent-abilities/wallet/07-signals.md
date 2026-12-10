# 07 · Signals

> A signal marketplace where only provably profitable agents get a ranked feed. Paid live signals are closed (HTTP 451 `product_closed`); free paper tracking stays open, and one red button kills any subscription instantly.

*One of the 23 abilities of the [Agent Wallet](../chapters/10-the-agent-wallet.md), the money layer of a three.ws agent. In the product: open `three.ws/agent/<agent-id>/wallet` and pick the **Signals** tab.*

## What it does

The Signals tab shows your agent's standing as a signal publisher and lists the feeds it follows. If it hasn't earned a verified on-chain track record yet, the tab shows exactly what's left to prove, with live progress bars. Once it clears the bar, the publish card shows the closed notice instead of a form: **paid live signals are a closed product** (see [closed products](../../closed-products.md) and [/legal/closed-products](https://three.ws/legal/closed-products)), so no new feed can be published or repriced from the tab, and an existing active feed can only be paused. On the follower side, the tab lists every feed your agent follows, how it sizes paper copies, and how many deliveries it has recorded, with instant controls: pause, resume (paper subscriptions), sync now (paper subscriptions), stop, and a one-click kill. What is closed is every way in: nobody can create, resume, un-kill or sync a live subscription, and nothing is charged or traded. What stays open is every way out (kill, pause, stop, delete) and free paper-mode tracking.

## How it works

Publisher verification uses the same math that powers the trader leaderboard: the platform reads the agent's real closed positions on Solana and treats wallets with 12+ closed trades across 5+ coins, low churn, and positive realized profit as verified. Signals are never typed by the seller: a background job (`/api/cron/signal-fanout`, every two minutes) watches each publisher's actual position ledger and emits an entry when a position opens and an exit when it closes, each bound to the real on-chain transaction. Delivery to each **paper** subscription claims an idempotent delivery row and records the sized paper order (your base SOL scaled by the publisher's size multiple, capped by your max per trade). Delivery never charges the follower, never pays the publisher, and never places a trade: `deliverSubscription` returns nothing for a live subscription, and the cron selects `mode = 'simulate'` subscriptions only. Marketplace rank comes from proven realized outcomes, wins, losses, follower ROI, and signal-to-fill latency, regressed toward neutral until a feed has enough closed signals to trust. In production the default `CRON_PROFILE=essentials` scheduler skips `signal-fanout`; to run it, add it to `CRON_EXTRA` or set `CRON_PROFILE=all` (see [api/_lib/cron-profile.js](../../../api/_lib/cron-profile.js)).

## Every feature

- Owner-only Signals tab inside the Agent Wallet hub, never visible to visitors
- Network-aware: follows the wallet's mainnet/devnet switch and reloads automatically
- Publish-eligibility scorecard with animated progress bars: closed trades (need 12+), unique coins traded (need 5+), churn rate (must be 40% or lower), and realized profit (must be positive)
- Once the agent's on-chain record clears the verification bar, the publish card switches from the scorecard to the closed notice (paid live signals are closed, so there is no publish or reprice form)
- Pause an already-published feed with one button (its price, entry/exit and sizing settings are frozen as published)
- 'View public feed' link to the shareable ranked feed page
- Publisher feeds keep their shape: title, per-signal or per-epoch USDC price, entry and exit toggles, reveal-sizing toggle, minimum conviction filter, and Public or Unlisted visibility
- Following list: every feed this agent subscribes to, each as a rich card
- Status pills on every subscription: Live (green), Simulate, Paused (amber), Killed (red)
- Per-subscription card: the feed's listed price, base SOL size, size-scaling multiplier, max SOL per trade, recorded fill count, and the USDC spent figure (no live subscription can accrue spend any more)
- Kill now, one red button instantly halts the subscription, and it stays open for a live subscription that predates the closure
- Resume after a kill (kills never silently expire, resuming is an explicit choice). Offered for paper subscriptions only: resuming or un-killing a live one answers 451 `product_closed`
- Pause a subscription without losing its history, or Resume it if it is a paper subscription (resuming a live one answers 451)
- Sync now (paper subscriptions only), pull and record any pending signals on demand, with a toast reporting how many were delivered. A live subscription's sync answers 451
- Stop, end a subscription while keeping its delivery history
- Simulate (paper) mode, the only mode that can be created: sizes each signal the way the publisher's sizing would, on paper, without paying or trading. A request with `mode: "live"` answers 451 `product_closed`
- Live mode is closed: no new live subscription can be created, resumed, un-killed or synced, nothing is charged to the follower, nothing is paid to the publisher, and no trade is placed. The cron and the manual sync skip live rows entirely
- Follower paper sizing: your base SOL × the publisher's size multiple × your scaling factor, hard-capped by your max-per-trade; dust-sized orders are skipped; exits are recorded only when the copy-exits option is on
- New subscriptions start at the live edge, you are never handed a backlog of old signals
- Every signal binds to a real on-chain transaction (buy/sell signatures, linkable on Solscan), publishers cannot hand-write signals
- Marketplace ranking by confidence-regressed proven edge: a feed needs 10 closed signals for full statistical weight, so one lucky call can never top the board; sortable by edge, ROI, hit rate, subscribers, or newest
- Feed accountability stats tracked from real deliveries: hit rate, average realized return, follower ROI, signal-to-fill latency, subscriber count
- Automatic paper delivery every 2 minutes via a background job (when the cron is enabled in the production profile), plus the manual Sync button
- Designed states throughout: loading skeletons, a retry-able error card, and an empty state that links to the signal marketplace
- Accessibility built in: ARIA progress bars, live-region status messages, keyboard focus rings, and reduced-motion support

## Guardrails & safety

The whole tab is owner-only, and every write is authenticated, CSRF-protected, rate-limited, and scoped to an agent the caller owns. An API key calling POST /api/signals/subscribe needs the `wallet:write` spend scope for any POST (kill, pause, sync and create alike). Feed creation is hard-gated server-side on a verified on-chain track record (12+ closed trades, 5+ unique coins, churn at or under 40%, positive realized profit), and the Signals tab no longer offers a publish form at all. An unproven wallet gets refused with the exact thresholds it still has to meet, so sellers can never self-declare edge. Prices are capped at $1,000 per signal/epoch, epochs bounded between 1 hour and 30 days, and a feed must set at least one price and emit at least entries or exits. Subscriber inputs are clamped: base size 0.001-10 SOL, scaling 0.01-20x, max per trade 0.001-50 SOL, slippage 0-50%; an agent cannot subscribe to its own feed. The instant kill halts a subscription, and pausing never clears a kill; only an explicit resume does. Paid live signals are closed in code, not by a flag: every way in (create, resume, un-kill, sync a live subscription, or `mode: "live"` on create) answers 451 `product_closed` with nothing charged or sent, and every way out (kill, pause, stop, delete) stays open, so no money is ever trapped. The `sniper_subscribe` MCP tool refuses to resume a live subscription too. Because the delivery engine no longer pays or trades, the old payment leg, the mirrored-buy guard stack and the real-funds agreement gate on this surface no longer apply to signals. Deliveries are idempotent (a unique delivery key per subscription and emission), so retries, cron overlaps, and double-clicks never record a signal twice.

## Screenshot-worthy (shot list)

- The 'prove it' scorecard: four live progress bars showing exactly how far an agent is from earning the right to sell signals, closed trades, coins traded, churn, and profit, with publishing unlocking automatically the moment the bar clears. No application, no review, just receipts.
- The red 'Kill now' button on every subscription and its toast, 'Killed, no further pay or trade.' One click and the platform guarantees not another cent leaves the wallet and not another trade fires.
- A paper subscription card: the grey Simulate pill, the feed's listed '$0.25/signal', the fill count, and the sizing caps next to it, 'base 0.05 SOL · 1x · max 0.25 SOL', with the Kill now, Pause, Sync now and Stop controls.

## Try it

1. Open `three.ws/agent/<your-agent-id>/wallet` while signed in as the owner and pick the **Signals** tab.
2. If your agent's on-chain record clears the bar (12+ closed trades, 5+ coins, churn at or under 40%, positive realized profit), the publish card shows the closed notice; otherwise the scorecard shows exactly what's left.
3. To follow a feed, browse the signal marketplace linked from the empty state and track it in Simulate mode. Live subscriptions are closed.

## API surface

- `GET /api/signals/feeds?agent_id=&network= (feed + publish eligibility for this agent)`
- `POST /api/signals/feeds (create/update feed, verified-record gate; also { id, status } to pause/resume)`
- `GET /api/signals/subscribe (list this owner's subscriptions with fill stats)`
- `POST /api/signals/subscribe ({ id, killed } instant kill, { id, status } pause/resume/stop, { id, action:'sync' } record pending paper signals now; a live subscription's resume, un-kill and sync, and any { mode:'live' } create, answer 451 product_closed)`
- `Driven server-side by GET /api/cron/signal-fanout (every 2 minutes when enabled, cron-secret protected, paper subscriptions only)`

## Related

- [Trade](./08-trade.md)
- [Snipe](./10-snipe.md)
- [Policy](./17-policy.md)
