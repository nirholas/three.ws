# Daily trading quests

Small daily goals that reset at 00:00 UTC. Every quest is scored
from proof, never from a click, and gives XP, levels and badges. XP has no money value.

Some quests involve real trades. Trading can lose all the money you put in. Do not trade just to
finish a quest.

Page: [/quests](https://three.ws/quests) · API: `/api/quests`

## The quests

| Quest | Target | XP | Counted from |
|---|---|---|---|
| Fork a verified trade | 1 | 25 | A trade opened from a Fork button whose signature was verified on-chain by buy-confirm / sell-confirm and signed by a Solana wallet **linked to your account** |
| Ghost-copy a new agent | 1 | 15 | The first time you [ghost-copy](https://three.ws/docs/ghost-copy) a leader you never replayed before |
| Act on a copy intent | 1 | 25 | A copy intent on [/dashboard/copy](https://three.ws/dashboard/copy) you marked copied today |
| Your agent closes a winner | 1 | 20 | An agent you own closes a **live** trade in profit (paper trades do not count). It needs an agent with a wallet held by three.ws, which only some older accounts have |

Clear any **3** in one UTC day for a **daily clear** (+50 XP). Consecutive days
with a clear make your clear streak.

### Why "linked wallet"

Trade signatures are public. Without the link, anyone could report someone
else's verified trade as their own. A trade counts only when its signing wallet
is one of your account's Solana wallets (one you linked, or the wallet you
signed in with), and each signature can be claimed once.

## Levels and badges

Reaching level `L` takes `50 x L x (L - 1)` XP in total: 100 XP for level 2,
300 for level 3, 600 for level 4. XP never goes down. Correct calls on
[trader duels](https://three.ws/docs/trader-duels) add 15 XP each to the same total; they raise your level but do not count as completed quests.

| Badge | Earned by |
|---|---|
| First Quest | completing any quest |
| Daily Clear | your first daily clear |
| Quest Streak 7 | seven daily clears in a row |

Badges show on your profile with your other badges.

## When progress is awarded

Progress is computed and awarded when you (or the page) read your quests, for
today **and yesterday**. So a quest finished at
23:59 UTC still counts when you look the next morning.

## API

### `GET /api/quests`

Signed out: `{ signed_in: false, day, resets_at, quests, daily_clear }`
with no progress. Signed in:

```json
{
  "signed_in": true,
  "day": "2026-09-29",
  "resets_at": "2026-09-30T00:00:00.000Z",
  "quests": [{ "code": "ghost_new", "title": "Ghost-copy a new agent", "target": 1, "progress": 1, "done": true, "xp": 15, "cta": { "href": "/ghost-copy" } }],
  "daily_clear": { "need": 3, "xp": 50, "done_count": 1, "cleared": false },
  "xp": { "total": 40, "level": 1, "into_level": 40, "level_span": 100, "next_level_at": 100 },
  "clear_streak": { "current": 0, "longest": 0 },
  "badges": [],
  "newly_completed": [{ "day": "2026-09-29", "code": "ghost_new" }]
}
```

```bash
curl -s https://three.ws/api/quests
```

### `POST /api/quests/event`

`{ "kind": "ghost_copy", "leader_agent_id": "<uuid>", "network": "mainnet" }`,
signed in. The ghost-copy page sends this after a finished replay, because the
replay endpoint is public and cached and never learns who ran it. The leader
must be a public agent with closed trades. It also completes step 2 of the
first-copy path. Returns `{ recorded: true, new_agent }`.

## Related

- [Syndicates](syndicates.md): copy-trade as a team
- [Trader duels](https://three.ws/docs/trader-duels): free-to-play calls on head-to-head traders, more XP
- [Fork a trade](fork-trade.md) and [Ghost-copy](https://three.ws/docs/ghost-copy): two of the quests
- [Copy trading](https://three.ws/docs/copy-trading): where copy intents come from
