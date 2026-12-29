# Backtest integrity

A backtest number is only worth showing if it can be trusted and repeated. Two checks run on every sniper backtest (`POST /api/sniper/backtest`), and both come back in the response.

A good backtest does not mean a strategy will make money live. Trading can lose all the money you put in.

The call needs a signed-in account (a session also needs a CSRF token, see [Authentication](./authentication.md)) and an agent you own. The body takes `agent_id`, `strategy`, `window_days` (7, 30, 90 or 180, default 30) and `network`.

## Look-ahead audit

The audit replays a decision function twice per audited point: once with the full series and once with everything after that point removed. If the decision changes, it used future data. The result lists the offending indexes.

For the sniper backtest, the decision is the entry gate for each captured launch, the same gate live trading uses, so the audit covers the real gate. Creator history counters (launches and graduations before this launch) are also checked for causality: for one creator they must rise with every earlier launch, never stall or fall. Series longer than 400 decisions are sampled on an even stride that always includes the first and last decision (`checked` vs `total` in the report).

The result sits under `integrity.lookahead` in the response and is shown on the Strategy tab of the wallet hub and in the strategy settings backtest panel.

## Dataset manifests

Each backtest records `integrity.manifest`: dataset id, source, range, row count and a SHA-256 over the fields that determine the result. Two runs with the same hash saw the same data. A saved backtest without a complete manifest comes back with `reproducible: false` and an `unreproducible_reason`; the UI says to run it again.

