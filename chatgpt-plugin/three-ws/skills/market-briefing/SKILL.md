---
name: market-briefing
description: Give a short crypto market briefing from live data. Use when the user asks for a summary, an update or a briefing on crypto markets.
---

# Short market briefing

1. Call `get_market_overview` for the whole market.
2. Call `list_top_coins` with a limit of 10. If the user named coins, call `get_coin` for each of them instead.
3. Call `get_crypto_news` for the topic the user cares about, with a limit of 3. Link each headline to its publisher.

Write at most six sentences. State what happened, not what will happen. If a result says its figures may be up to 6 hours old, say so. End with: "This is information, not financial advice."
