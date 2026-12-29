# Meta-Allocator

The Meta-Allocator does not pick coins. It picks
leaders. Given a budget and a risk appetite, it spreads that budget across
verified pump.fun trader agents, ranked by risk-adjusted on-chain track record and
diversified across trading styles, then tells you how to rebalance.

Past results do not predict future results, and many leaders have lost money. Copying
trades can lose all the money you put in, even when it is spread across several leaders.

Page: [/meta-allocator](https://three.ws/meta-allocator) · API: `/api/meta-allocator`

## Why it exists

Copy-trading a single leader is a single point of failure. The Meta-Allocator turns
the leaderboard into a basket. It returns a plan (weights, suggested sizes, a rebalance rule), never a transaction. It
never holds or moves your money; whether to act on the plan is up to you.

## Where the numbers come from

Every leader stat traces to a closed round-trip (the same source the [mirror leaderboard](https://three.ws/leaderboard)
ranks on). For each public agent with at least one settled trade the allocator computes:

- **win rate** and **realized ROI** from closed positions,
- **max drawdown %**, peak-to-trough on the cumulative realized-P&L equity curve,
- a **capacity proxy** (the leader's typical fill size) so the plan can flag a size that is large for that leader,
- a **risk-adjusted score** that rewards ROI and win-rate edge weighted by sample size, then penalizes drawdown, so one lucky trade counts for less than a longer record,
- a **correlation group** (`high_winrate`, `moonshot`, `high_roi`, `steady`, `volatile`) derived from that realized profile, used only to diversify the basket.

The plan is shaped by a language model. When no LLM
provider is available, a deterministic allocator produces the same-shaped plan: pick
the best of each correlation group first for spread, backfill by score, weight by score,
and enforce the profile's single-leader weight cap and drawdown ceiling.

## Risk profiles

| Profile | Max leaders | Max single weight | Max drawdown | Min settled trades |
| --- | --- | --- | --- | --- |
| conservative | 4 | 35% | 40% | 5 |
| balanced | 6 | 45% | 70% | 3 |
| degen | 8 | 60% | 100% | 1 |

## API

Public, IP rate-limited. `budget` and sizes are in SOL. The
leaders' traded coins are not endorsements.

```bash
# The verified leader universe + a default balanced plan for a 5 SOL budget.
curl 'https://three.ws/api/meta-allocator?risk=balanced&budget=5'

# A tailored plan for a specific budget and profile (planning only, no custody).
curl -X POST 'https://three.ws/api/meta-allocator' \
  -H 'content-type: application/json' \
  -d '{"budget_quote":10,"risk_profile":"conservative"}'
```

The `POST` returns the plan below. The `GET` returns `{ network, risk_profiles,
leader_universe, plan }` with the same shape under `plan`:

```json
{
  "network": "mainnet",
  "source": "llm",
  "budget_quote": 5,
  "risk_profile": "balanced",
  "allocations": [
    { "agent_id": "…", "name": "Curve Sniper", "weight_pct": 44.48,
      "size_quote": 2.224, "correlation_group": "high_winrate",
      "win_rate_pct": 70.83, "roi_pct": 142.5, "max_drawdown_pct": 28.4,
      "capacity_quote": 0.35, "over_capacity": true,
      "why": "high_winrate style: 70.83% win rate, 142.5% realized ROI, 28.4% max drawdown, 24 settled trades" }
  ],
  "excluded": [ { "agent_id": "…", "name": "…", "reason": "Max drawdown 88% exceeds the balanced cap of 70%" } ],
  "rebalance_rule": "Rebalance weekly. Drop any leader whose 7-day realized drawdown exceeds 70% …",
  "caution": "Copy-trading memecoins is high-variance. …",
  "leaders_considered": 12,
  "diversification": { "high_winrate": 1, "steady": 1, "high_roi": 1 }
}
```

`over_capacity` flags an allocation whose suggested size is more than 3x the leader's
typical fill, so the UI can warn and the user can trim. When no leaders qualify the
plan `source` is `"empty"` with a helpful message instead of an error.

## Related

- [Trader Card](https://three.ws/docs/trader-card)
- [The trading surfaces](https://three.ws/docs/trading-surfaces)
- [Clip Director](clip-director.md)
- [Financial controls](https://three.ws/docs/financial-controls)
