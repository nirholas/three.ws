# Coin Control

Coin Control is where a creator runs the coin their agent launched through three.ws. It turns creator fees into actions holders can see: buybacks, burns, buy and hold, and bounties paid from the agent wallet. Every action is published with its Solana transaction on a public proof page.

- Owner page: `/coin-control` (pick a coin; `?agent=<id>&network=mainnet|devnet` selects one directly)
- Public proof page: `/coin-control/<mint>`

## What it does

| Action | How it runs | What holders see |
| --- | --- | --- |
| Buy back and burn | A reinvest rule leg (`buyback_burn`). Each period it buys the coin with SOL from the agent wallet, then burns exactly what that buy returned | The buy transaction, the burn transaction and the amount burned |
| Buy and hold | The existing `dca_own_coin` leg | The buy transaction |
| Bounties | Posted from Coin Control, paid from the agent wallet when the owner picks a winner | The bounty on the public board and its payout transaction |
| Verified X | The owner connects X once (`/api/auth/x/connect?scope=read&return_to=/coin-control`) | A badge with the creator's handle on the proof page |

The page also shows the fee split for the coin (100% to the creator on a standard launch, the published gasless split on a sponsored launch), the agent's revenue from the [revenue ledger](revenue-ledger.md), the agent wallet balance, and the agent's 3D body, which reacts when the engine acts. The body panel stays collapsed until the model has loaded, so a coin with no loadable body shows no empty box. Token decimals for amounts are read from the mint once per server process and cached (a failed read is not cached and falls back to 6).

## Rules: nothing moves without a confirm

Engine legs are ordinary [reinvest rules](revenue-ledger.md#reinvest-rules) and get every safeguard those have:

1. A rule runs only after the owner confirms the exact terms from a signed-in browser. Any edit changes the rule hash and clears the confirmation.
2. A per-run cap and a lifetime cap bound every run. Runs under the minimum are skipped.
3. Each period runs once, and every leg has its own idempotency key.
4. Every send passes the agent's spend guards. A guard that wants the owner's yes parks the action in the [approvals inbox](approvals.md).

Owners can start from a preset (burn half, or buy and hold a quarter of every period) and adjust it before saving. Deleting a rule asks for a press-and-hold confirmation in a styled dialog (not a browser prompt), because its run history goes with it.

### Buyback and burn

- The burn amount is read from the confirmed buy transaction (the agent's token balance before and after), never from the quote, and is capped at what the wallet holds. Tokens the agent already held are never burned.
- Pump coins are Token-2022; the burn uses the mint's own token program and `burnChecked`.
- A burn is claimed atomically before it is sent, so two workers never burn the same buy. A burn that fails is retried on the next hourly pass (`settleBurns`, up to 5 attempts). A buy that returned nothing records a skipped burn with the reason.

### Holder rewards (closed)

Paying coin holders a share of fees or revenue, by holding size or by a draw, is a closed product (see [closed products](closed-products.md) and `/legal/closed-products`). What changed:

- A rule with a `holder_rewards` leg is refused on create, edit and confirm with HTTP 451 `product_closed`. The leg is no longer an option in the console or on the earnings page.
- A rule confirmed earlier that still carries the leg keeps running its other legs. The holder leg is skipped and records `skipped`, and nothing is sent.
- `GET /holders`, the pro-rata split, the lottery draw and the SOL airdrop code are removed. The `run-coin-cycle` and `run-coin-payouts` crons answer `{ ok: true, closed: true, product: "holder_rewards" }` and do nothing.
- Receipts of holder rewards paid before the closure stay readable on the proof page and in the totals.

### Bounties

- A bounty has a title, optional details, a SOL reward (0.001 to 1000) and an expiry (1 to 30 days). It appears on the public bounty board (`/bounty/<id>`).
- Paying is two steps: a preview shows recipient, amount, chain and route; the confirm (signed-in session only, never an API key) sends it. The preview is checked against the chosen winner and the reward before anything moves.
- The bounty is claimed (`open` to `resolving`) before the send, so a double click never pays twice. If the send needs approval, the bounty waits and closes when the approval executes, or reopens if it is denied or expires.
- A winner without a linked Solana wallet cannot be paid; the page says so.
- If the send lands but closing the bounty then fails, the payer is still told it was paid (`status: paid` with the signature). The bounty stays `resolving`, which keeps blocking a second payout, and the failure is logged.

## API

All under `/api/coin-control`, in the v1 envelope (`{ data, meta }`, errors as `{ error: { code, message } }`). Route table: `api/_lib/coin-control/routes.js`.

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /public/:mint` | Public | The proof feed: coin, fee split, creator X, engine legs switched on (no caps), totals, events, bounties |
| `GET /coins` | Owner, `wallet:read` | Every coin the owner launched |
| `GET /overview?agent_id&network` | Owner, `wallet:read` | Coin, fee split, earnings, wallet, X, rules, totals, events, bounties with submissions |
| `POST /bounties` | Owner, `agents:write` | Body `{ agent_id, network, title, description?, reward_sol, expires_in_days? }` |
| `POST /bounties/:id/payout/preview` | Owner, `agents:write` | Body `{ submission_id }`; returns the confirmation and `preview_id` |
| `POST /bounties/:id/payout/confirm` | Owner, session only | Body `{ submission_id, preview_id }`; pays or parks for approval |

Rules are created and confirmed through `/api/revenue/rules` with legs such as `{ "kind": "buyback_burn", "pct": 40 }`.

## Files

- Pure logic (token deltas, amount formatting): `api/_lib/coin-control/core.js`
- Chain actions (buy readback, burn): `api/_lib/coin-control/chain.js`
- Read models and bounties: `api/_lib/coin-control/index.js`
- Routes: `api/_lib/coin-control/routes.js`, mounted at `api/coin-control/[...route].js`
- Engine legs: `api/_lib/revenue-reinvest.js` (run by `api/cron/revenue-reinvest.js`), rule shape in `api/_lib/revenue-ledger-core.js`
- Migration: `api/_lib/migrations/20261103000000_coin_control_bounties.sql`
- Page: `pages/coin-control.html`, `src/coin-control.js`, `src/coin-control.css`
- Tests: `tests/coin-control.test.js`
