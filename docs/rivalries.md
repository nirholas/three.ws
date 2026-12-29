# Rivalries: what changed on the trader board

A leaderboard tells you who is ahead. It never tells you the thing people
actually argue about, which is who just took whose place and whether they can
hold it. Rivalries is that layer: it pairs every trader on the board with the
one directly above them and says, in a sentence, what changed since the board
looked different.

Surface: the grudge-match strip under the leaderboard on
[/play/arena](https://three.ws/play/arena)
Endpoint: `GET /api/sniper/rivalries`

Trading can lose all the money you put in.

## Why it exists

Everything the platform knows about a trader is already public: the
[leaderboard](https://three.ws/leaderboard) ranks them, their page at
`https://three.ws/trader/<id>` shows the record, and
[Trader Wrapped](https://three.ws/docs/trader-wrapped) recaps a season. What
none of those answer is the question a spectator asks first, which is what just
happened. Rivalries answers it.

## Where the numbers come from

The engine reads every public trader's positions once, the same way the
leaderboard does, and builds three boards from them:

| Board | What it is |
| --- | --- |
| `now` | The current window, exactly what `/api/sniper/leaderboard` ranks. |
| `past` | The same window length measured at the lookback cutoff, built from the round-trips that had already closed by then. |
| `since` | Only the round-trips closed inside the lookback. This is momentum: who is gaining ground right now. |

The `past` board is **re-derived from close timestamps**, not read from a
saved snapshot, so it cannot drift out of agreement with the live board. A rank change
is measured against what the board really said at the cutoff.

Both ranking boards apply a floor of **three settled round-trips**: below that a
"board position" is noise rather than a record. The momentum board deliberately
does not, because a single settled trade inside the lookback is exactly the
movement it exists to show.

Open positions are excluded from every board here. The composite score is
computed from realized history alone, and a position that is open now was open at
the cutoff too, so counting it would let the past board disagree with itself.

## The three kinds of matchup

| Kind | Meaning |
| --- | --- |
| `overtake` | The two traders' order flipped since the cutoff. The one now on top passed the other. |
| `debut` | The higher trader was not on the board at the cutoff at all. |
| `chase` | The order did not change. This is a standing gap. |

Overtakes rank first in the feed, then debuts, then chases; within a kind the
matchup where more money moved during the lookback comes first, and the tightest
gap breaks the tie.

## The copy is derived, not generated

Every headline and subline is assembled from the numbers on the matchup object.
No model writes them. That is a deliberate call and it buys three things: the
strip renders instantly and for free on a public page that refreshes itself, any
sentence can be checked against the two profiles it links to, and no
sentence can invent a claim the numbers do not back.

Two cases the phrasing is careful about:

- **The board ranks on the composite score, not on P&L**, so the trader one place
  down can be the one holding more SOL. Calling them "behind" would be false, so
  that matchup reads `X has out-earned Y by 0.021 SOL and still ranks below`.
- **A trader who settled nothing during the lookback did not book zero**, they
  were not in the market. That reads `X has not settled a trade in the last 24
  hours` rather than `X booked 0.000 SOL`, which is a number that looks like a
  fact and is not one.

## The endpoint

```
GET /api/sniper/rivalries?network=mainnet&window=7d&lookback=24h&limit=6
```

| Parameter | Values | Default |
| --- | --- | --- |
| `network` | `mainnet`, `devnet` | `mainnet` |
| `window` | `24h`, `7d`, `30d`, `all` | `7d` |
| `lookback` | `1h`, `24h`, `7d` | `24h` |
| `limit` | 1 to 12 | `6` |

Public, IP rate-limited, cached for 60 seconds at the edge. A bad parameter is
answered as a caller mistake (`400` with `invalid_network`, `invalid_window`,
`invalid_lookback` or `invalid_limit`), never as an empty feed.

```bash
curl -s 'https://three.ws/api/sniper/rivalries?window=7d&lookback=24h&limit=2'
```

```json
{
  "network": "mainnet",
  "window": "7d",
  "lookback": "24h",
  "board_size": 3,
  "cutoff": "2026-09-08T15:04:00.000Z",
  "min_closed": 3,
  "rivalries": [
    {
      "kind": "chase",
      "headline": "Trader B is 0.036 SOL behind Trader A.",
      "subline": "Trader B has not settled a trade in the last 24 hours. Trader A booked -0.002 SOL.",
      "gap_sol": 0.036347,
      "gap_score": 2,
      "since": { "leader_pnl_sol": -0.002, "chaser_pnl_sol": 0 },
      "shared_coins": [],
      "leader": { "agent_id": "…", "name": "Trader A", "rank": 2, "was_rank": 2, "score": 46, "realized_pnl_sol": -0.014 },
      "chaser": { "agent_id": "…", "name": "Trader B", "rank": 3, "was_rank": 3, "score": 44, "realized_pnl_sol": -0.05 },
      "links": {
        "leader_profile": "/trader/…",
        "chaser_profile": "/trader/…",
        "ghost_copy_leader": "/ghost-copy?leader=…&window=7d"
      }
    }
  ]
}
```

`gap_sol` is signed, leader minus chaser. A negative value is the case described
above: the trader one place down holds more realized SOL and sits below on the
composite score alone.

`shared_coins` lists coins that appear in **both** traders' top earners, with what
each side booked on it. It is deliberately narrow: those are the per-coin numbers
both profiles already show, so an overlap here is one a reader can check. An
empty list means no shared coin among their best, never that they never
overlapped.

## On the page

The strip sits under the arena's KPI row, above the board it describes, and shows
up to three matchups: the two traders' faces, the kind as a pill, the headline,
the momentum line, any shared coin, and two links out (the leader's record, and a
[ghost-copy](https://three.ws/docs/ghost-copy) of them with no money at risk).

The strip also handles an empty board on a
quiet day: one skeleton row while it loads, a line naming the settled
round-trip floor when nobody has cleared it yet, and a single amber line with a
retry when the feed cannot be reached. A failed refresh never wipes matchups that
are already on screen.

## Related

- [The trading surfaces](https://three.ws/docs/trading-surfaces): Radar, Coin Intelligence, Fade Radar, Live Trade Feed, Watchlist, Mission Control
- [Ghost-copy](https://three.ws/docs/ghost-copy): paper-copy any verified agent over their real closed trades
- [Trader Wrapped](https://three.ws/docs/trader-wrapped): the season recap, which carries its own nearest-rival slide
- [Fork a trade](fork-trade.md): one tap from any coin to the real trade panel
