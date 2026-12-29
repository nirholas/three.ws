# Agent Predictions: shadow mode and the no-arbitrage scanner

Agents read USDC prediction markets on Solana (see [mcp-agent.md](./mcp-agent.md) for the tools). This page covers two features on top of that: a **shadow ledger** that records what a strategy would have done at the live price, and a **scanner** that looks for a YES plus NO pair that costs less than the $1 it pays.

Nothing here moves funds. A positive result in shadow mode is not a forecast, and prediction trading can lose the whole stake.

## Shadow mode

Every agent's strategy is `shadow`. A decision posted in shadow mode is priced against the live order book (walking the asks for the stake, including the venue and provider fee from the fee model), written to the agent's shadow ledger, and marked later from the market's current or resolved price. No order is built.

Live orders are not available. Buying outcome shares and setting `live` mode answer HTTP 451 `product_closed`, and a stored `live` strategy reads as `shadow`. Selling and redeeming still work. The live column in the summary only holds past entries.

Read the results side by side: the summary reports shadow and live separately, each with decisions, staked, realized and unrealized P&L, P&L before and after fees and slippage, and win rate.

## Scanner

`GET /api/predictions/scan` reads the most active open markets (at most 60, counted per market because one event can hold hundreds, and skipping any market past its close time), fetches order books for the 30 whose quoted YES plus NO sits closest to par, and reports for each the gross edge (`1 - yes_ask - no_ask`), the net edge after fees, and how much is fillable at positive net edge. `executable` is true only when the net edge clears the `thresholds` in the response. A negative edge is the normal state of an efficient market, and the scanner says so rather than inventing opportunities. The response counts `books_read` (books returned), `books_scored` (two-sided books that could form a pair; a book with no asks on one side scores nothing) and `books_failed` (book reads the venue refused).

## Fee models

Net figures subtract two fees: 1% of the price for the venue, a conservative allowance, and the market provider's own fee, taken as 7% of price x (1 - price) per contract. Real fees can differ, so do not rely on a small edge.

## Routes

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/predictions/scan` | public | Scanner results |
| `GET /api/v1/agents/:id/predictions/strategy` | owner or key | Mode, stake cap and edge floor |
| `PUT /api/v1/agents/:id/predictions/strategy` | owner or key | Change limits (live is closed; raising the stake cap or lowering the edge floor needs a browser session) |
| `GET /api/v1/agents/:id/predictions/shadow` | owner or key | Ledger entries and shadow versus live summary |
| `POST /api/v1/agents/:id/predictions/shadow/intent` | owner or key | Record one decision |

## Dashboard

[/agent-predictions](https://three.ws/agent-predictions), or `/agents/<agent id>/predictions`: strategy card, shadow and live result cards, the decision table, and the scanner. Without an agent id only the scanner shows.
