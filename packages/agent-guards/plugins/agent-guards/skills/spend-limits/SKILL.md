---
name: spend-limits
description: Check a trade or payment against the owner's limits before signing it, using @three-ws/agent-guards. Use when writing or running an agent that can move funds.
---

# Spend limits

1. Install `@three-ws/agent-guards`.
2. Ask the owner for their limits. Do not choose amounts for them. A limit that is not set means "no limit".
3. Build the policy with `policy({ per_trade_sol, daily_budget_sol, per_tx_usd, daily_usd })`.
4. Before each trade or payment call `guard(action, limits)`. Include `spentLamports` or `spentUsd` so the daily limits can be checked.
5. If `allow` is `false`, stop and tell the owner the `reason` and `message`.

Never raise a limit, switch off `kill_switch` or unfreeze a wallet to get past a block. Only the owner can change those.
