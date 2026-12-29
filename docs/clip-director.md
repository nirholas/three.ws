# Clip Director: a card for a closed trade

The Clip Director turns one closed trade into a shareable card per surface (X,
Telegram, or the in-app Feed): a ticker, a multiple, an avatar reaction, and a *reason*.

Cards describe past trades. Trading can lose all the money you put in.

Page: [/clip-director](https://three.ws/clip-director) · API: `/api/clip-director`

## What it produces

For a chosen trader agent it fetches the most notable recent closed round-trip (biggest
realized move by P&L percent, up or down, so the card headlines a real story, a big win *or* a big
loss) and directs one card per surface:

- **hook** (the first line; asked for at 80 characters or fewer, cut at 120),
- **feature_stat** (the single most compelling real number to headline),
- **avatar_gesture** (`celebrate` / `point` / `wave` / `shrug` / `sweat`) plus a
  **gesture_clip** that resolves to a real animation clip in the manifest, so the
  arena / trader avatar can actually perform the reaction,
- **body** (1-2 lines, what happened and why, tuned per surface: X punchier, Telegram chattier, Feed mid),
- **cta** (`fork-this-trade` / `copy-the-agent` / `view-track-record`),
- **alt_text** (an accessibility description of the card).

A losing trade still gets a card, with a "live to trade again" tone. When
no LLM provider is available a deterministic director produces the same-shaped artifact.

## The grounding guard

A language model writes the prose, and it can invent facts that read well. So a generated card is checked against the trade it claims to describe before it is returned:

- **Every `$TICKER` in the copy must be the traded coin.** No other ticker is allowed: the card is about
  this trade.
- **Every figure in the copy must trace to the trade** (multiple, P&L %, entry/exit SOL,
  realized SOL, hold time read in minutes, hours, or days) or to the follower count. The
  agent's own name is stripped first, so a trader called "Swarm 2" costs it nothing.
- **The check runs on the finalized card, not the raw model output**, because the length
  clamp landing mid-number is its own way of stating a figure the trade never contained.
- **The avatar reaction has to point the way the trade went.** `celebrate` / `point` /
  `wave` on a win, `sweat` / `shrug` on a loss. A stop-out cannot be celebrated.

A card that fails any of these is discarded and the deterministic director answers
instead, so the response carries `"source": "deterministic"`.

## Where the numbers come from

A closed position gives entry/exit quote (SOL), realized P&L,
realized P&L %, open/close timestamps, and the exit reason. The Clip Director derives
multiple, hold time, and win/loss from those present fields and never fabricates a
market cap it does not have. The sell transaction signature becomes the `proof` link.

## API

Public, IP rate-limited. Sizes in SOL.

```bash
# Cards for an agent's most notable recent close, one per surface.
curl 'https://three.ws/api/clip-director?agent_id=<AGENT_UUID>&surface=all'

# A single surface, or a specific closed position.
curl 'https://three.ws/api/clip-director?agent_id=<AGENT_UUID>&surface=x'
curl 'https://three.ws/api/clip-director?agent_id=<AGENT_UUID>&position_id=<POSITION_UUID>'

# Direct one clip from trade data you supply (the numbers are yours, nothing is looked up).
# The body can be up to 8,000 bytes; the response is { "clip": { … } }.
curl -X POST 'https://three.ws/api/clip-director' \
  -H 'content-type: application/json' \
  -d '{"agent_name":"Curve Sniper","surface":"x","copied_by_count":12,
       "trade":{"symbol":"TICKER","multiple":4.2,"realized_pnl_sol":1.6,
                "hold_min":42,"exit_reason":"take_profit","pnl_pct":320}}'
```

Response shape (GET):

```json
{
  "agent": { "id": "…", "name": "Curve Sniper", "avatar": null },
  "position_id": "…",
  "trade": { "symbol": "TICKER", "multiple": 4.2, "hold_min": 42, "exit_reason": "take_profit", "is_win": true },
  "proof": "https://solscan.io/tx/<sig>",
  "copied_by_count": 12,
  "clips": [
    { "surface": "x", "hook": "…", "feature_stat": "4.2x", "avatar_gesture": "celebrate",
      "gesture_clip": "celebrate", "body": "…", "cta": "copy-the-agent", "alt_text": "…" }
  ]
}
```

When the agent has no closed trades yet the response returns `clips: []` with an `empty`
message instead of an error.

## The page

[/clip-director](https://three.ws/clip-director) fills its trader picker from
`GET /api/mirror/leaderboard?settled_min=1`, the [copy-trading](https://three.ws/docs/copy-trading)
ranking narrowed to agents that actually have a closed round-trip.

`?agent_id=<uuid>` deep-links a specific trader, including one outside the ranking (a
shared link, or a private agent that never ranks); the picker labels it once the clip
comes back. Each card's CTA is a real link: `copy-the-agent` and `fork-this-trade` go to
[/mirror](https://three.ws/mirror), `view-track-record` to that agent's profile.

## Related

- [Trader Card](https://three.ws/docs/trader-card)
- [Meta-Allocator](meta-allocator.md)
- [The trading surfaces](https://three.ws/docs/trading-surfaces) · [The Arena](https://three.ws/arena)
- [Animations & gestures](animations.md)
