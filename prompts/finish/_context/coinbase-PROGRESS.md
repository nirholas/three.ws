# coinbase: progress log

Handoff log for the `coinbase-` campaign: one work order per buildable item of [docs/partners/coinbase-todo.md](../../../docs/partners/coinbase-todo.md) (orders `550` and up in [../../incomplete/](../../incomplete/); owner runbooks in [../../awaiting-owner/](../../awaiting-owner/)). The orders are independent: none needs another to run first. Append a dated entry when you stop, finished or not: the order, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. Tick the matching box in coinbase-todo.md with the commit when an item lands.

## 2026-12-18: filed

Orders written from coinbase-todo.md as of commit 5e4ba217. Nothing built yet by these orders.

## 2026-12-20: orders 550 to 557 and 560 to 570 run in parallel

One agent per order pair, each in its own worktree, pushing to main; this entry is the coordinator's close-out (the agents did not edit this log or the to-do).

- **Archived, done:** 551 (`2ea0fe0b9e`), 552 (`2f3a3e1970`), 553 (`db2adbc704`, `ac24a34205`, `441353b5b2`), 554 (`da9271a92a`, `0f57a45c3b`), 555 (`e1d1a8c76e`, `5044909b31`), 557 (`e10aff5a33`, `9a28d6ca97`), 561 (`b40c6d7436`, `1fd036644b`, `e0977476b2`), 562 (`a27df9e546`, prototype, off), 563 (`55b57110ba`, `263656f6ec`, `3a9b9a73c0`), 565 (`a945824776`, `03863a8318`), 566 (`fe1b6fef1c`), 569 (`2ca8aa222b`).
- **Left in incomplete with a status line, owner or Coinbase steps only:** 550 (`750d8f95e8`, `afef4912cd`: validate again after deploy), 556 (`ec4b0eae82`: fork passed, live Sepolia run needs test funds), 560 (`c0d6850a38`, `6ba2b64951`: Sepolia run needs test funds), 564 (`9d0e0f6b15`, `7592a9490d`, `fa4178d2e7`: waits on Mandates access), 567 (`0b97256484`, `76ad754cf0`: Sepolia deploy needs test ETH), 568 (`59bcd42698`, `772e3008e9`: live run, deploy, Apple Pay and Base Verify gated), 570 (`c549a2d80d`: monthly, never archived).
- **Measured:** Agent Tab through the HTTP routes on a Base mainnet fork (payer paid exactly the $0.44 used, no gas) and in Chromium on a Base Sepolia fork (`/agent-tab`: $2 tab, 5 replies, two payouts, $1.98848 back). Agent jobs: milestone capture, dispute refund and void on a Base fork. Passport, Prolink allowance and the PQ signer on Sepolia forks. Proactive commerce landed on live Base Sepolia in the same block as its funding; the watercooler settled a real deal through the escrow on Sepolia. Pay per reply on a local Solana validator and in a browser.
- **No CDP key on this machine:** the live Sepolia runs (556, 560, 567, 568) wait on test funds; each order's status line names the addresses or command.
- **Still open:** 558 and 559 (brief and asks) are running; the contact log needs the meeting date from the owner. Nothing here is live until the owner deploys (`/api/version` still `e63bd8495`).

## 2026-12-20: orders 558 and 559 (coordinator close-out)

- 558 archived: the one-page brief `docs/partners/coinbase-meeting-brief.md`, with an HTML and one-page PDF in `docs/partners/coinbase/` (`d1c34cfef0`). Checked today: the checkout agent at demo.three.ws is live; Agent Stage is live without the watercooler; Agent Tab is cited as fork-proven (`/agent-tab` is 404 on production until a deploy).
- 559 archived: 9 asks in `coinbase-2026-12.md` "What to ask for", plus unsent drafts for Aus and coinbase.payments@coinbase.com (`46796adc78`).
- Left: the contact log needs the meeting date and attendees from the owner. Every Coinbase order is now archived or waiting only on owner or Coinbase steps.
