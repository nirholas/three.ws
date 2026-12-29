# @three-ws/agent-guards

Limits for agents that hold money. You describe a policy, and every trade or payment is checked against it before anything is signed. No dependencies.

```bash
npm install @three-ws/agent-guards
```

Needs Node.js 22.20 or newer.

## Check a payment locally

`policy()` fills in defaults, `guard()` compares one proposed action with the policy. Neither makes a network call.

```js
import { policy, guard } from '@three-ws/agent-guards';

const limits = policy({
	per_trade_sol: 0.5,
	daily_budget_sol: 2,
	per_tx_usd: 50,
});

const verdict = guard({ side: 'buy', amountSol: 0.8 }, limits);

if (!verdict.allow) console.log(verdict.reason, verdict.message);
```

| Policy field | Default | Blocks when |
|---|---|---|
| `per_trade_sol` | no limit | one trade is larger than this |
| `daily_budget_sol` | no limit | the day's total would pass this |
| `max_price_impact_pct` | 15 | a trade would move the price more than this |
| `max_slippage_bps` | 1000 | (sent with the trade as its upper bound) |
| `max_concurrent` | no limit | too many positions are open |
| `kill_switch` | `false` | it is on |
| `per_tx_usd`, `daily_usd` | no limit | a payment or the day's payments pass this |
| `withdraw_allowlist` | empty | a withdrawal goes to an address not on the list |
| `frozen` | `false` | the wallet is frozen |

Spend caps start as "no limit". Set them before you let an agent run on its own.

A check can only use the numbers you give it. To enforce the daily limits, pass `spentLamports` or `spentUsd` with what has been spent so far.

## Use the limits stored on three.ws

For an agent whose wallet is hosted on three.ws, the same limits are kept and enforced on the server.

```js
import { createGuards } from '@three-ws/agent-guards';

const agent = createGuards({ apiKey: process.env.THREE_WS_API_KEY }).forAgent('your-agent-id');

await agent.setTradeLimits({ per_trade_sol: 0.25 });
const check = await agent.checkTrade({ side: 'buy', mint: TOKEN_MINT, amount: 0.1 });
```

`checkTrade()` only asks. `trade()` places a real trade with the agent's wallet, so call it only when you mean to.

The full list of types and single checks is in [`src/index.d.ts`](src/index.d.ts).

## License

Apache-2.0
