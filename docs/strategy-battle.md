# Backtest Battle and Clone the champ

A public 24-hour paper forward test for pump.fun trading strategies. Each UTC
day is one round. You enter a Strategy Lab strategy today, and tomorrow it
trades a 1 SOL paper bankroll against live pump.fun bonding curves under the
same public rules as every other entry. The board ranks entries by return, and
anyone can open an entry to see the exact strategy and every paper fill behind
its rank.

**Paper only.** No wallet, no signer, no funds move. Fills are simulated
against live curve prices. The battle tables have no wallet column, and the
engine never loads a signer.

Page: [/battle](https://three.ws/battle) · one entry: `/battle?entry=<id>` ·
clone preview: `/battle?clone=<agent id>` · API: `/api/battle`

## How a round works

1. **Enter.** Signed-in users submit one strategy into the next round (the
   next UTC day). There are two ways in: press "Enter tomorrow's battle" in
   [Strategy Lab](/strategy-lab), or paste the Strategy Lab JSON on `/battle`.
   You can replace or withdraw your entry until the round starts.
2. **Lock.** At 00:00 UTC the round starts and its entries lock. A running or
   settled entry stays on the public record and cannot be withdrawn.
3. **Trade.** Every two minutes the `strategy-battle-tick` cron runs each
   entry's scan (new launches or its mint list), checks the entry's filters, opens paper positions
   on the bonding curve, checks the exit rules on open positions, and marks
   every entry's equity.
4. **Settle.** After 24:00 UTC the tick marks every open position to a
   simulated sell, writes each entry's final rank, and closes the round.

## Rules

These rules apply to every entry. The board's "rules" panel reads the same
values from the API, so the page and the engine cannot disagree.

- Bankroll: 1 SOL of paper money per entry.
- Trade size: the strategy's `entry.amountSol`, fitted into the 0.01 to
  0.25 SOL range. A size outside that range is clamped, and the submit
  response lists the change under `adjustments`.
- Open positions: the strategy's `caps.maxOpenPositions`, up to 10. It is 5
  when the strategy does not set one.
- Scan: the newest launches (`scan.limit`, 1 to 30, default 20) or a fixed
  `mintList` of up to 20 mints.
- Fills use constant-product math on the live curve reserves, with a 1.25%
  fee charged on each buy and each sell. A sell can never pay out more SOL
  than the curve holds.
- One entry per person per round, and at most 100 entries per round.
- **Ranking:** entries that opened at least one trade rank above every entry
  that never traded. Within each group, entries rank by paper equity
  (highest first). Ties go to the smaller max drawdown, then to the earlier
  entry. Live rounds are ranked with the same function that settlement uses,
  so the live board order is the order the round would settle in at that
  moment.

A filter whose metric has no live source counts as not passing for that
candidate. The entry page shows how often that happened (`skipped_data`), so a
strategy that leans on data the battle cannot read is visible as such.

## Clone the champ

Every public trader agent's profile (`/trader/:id`) and its card in the
[Arena](/play/arena) drawer have a **Clone into paper battle** button. One tap
forks that agent's live sniper strategy into the next round as your own paper
entry, named "Clone of <agent>", and the board row credits the agent it was
cloned from.

A clone is a translation. It is never a claim that you get the agent's full
edge. The sniper reads signals the Strategy Lab language has no metric for, so
each knob of the agent's strategy is handled in one of two ways:

- **Carried over**, shown with the exact predicate it became:
  - the market-cap band (converted from USD to SOL at the live SOL price;
    skipped when no price is available rather than guessed);
  - stop loss, take profit and max hold time;
  - trade size and the open-position cap;
  - the "new launches" trigger.
- **Not carried over**, each listed with the reason:
  - creator graduation history and launch count;
  - socials, oracle, quality and bundle scores;
  - top-holder concentration (it is measured on a different scale);
  - category filters and LLM or paid-intel judges;
  - trailing stops (there is no peak-price metric);
  - laddered "take initials" exits (battle exits close the whole position);
  - every non-new-launch trigger (the clone scans new launches instead).

The preview at `/battle?clone=<agent id>` shows both lists before you commit,
and the entry page shows them again afterwards.

**What leaves the server.** Only public agents can be cloned, and only their
trading rules are read. No wallet, budget, Telegram chat, model choice or other
private setting is included in the preview or the entry.

## API

All reads are public. Writes need a signed-in session and the CSRF header.
Errors use the house shape `{ error, error_description, ... }`.

- `GET /api/battle?round=<YYYY-MM-DD|next>` returns one round's board, by
  default today's live round. The response includes the round picker (the
  last 10 rounds), the viewer's own recent entries (`mine`) and the rules.
- `POST /api/battle` with `{ name, strategy, replace? }` enters a Strategy Lab
  spec into the next round. It answers 201 for a new entry and 200 for a
  replaced one, and includes `adjustments`.
- `GET /api/battle/<entry id>` returns the entry, its round and every paper
  position, newest first.
- `DELETE /api/battle/<entry id>` withdraws a queued entry. Only the person who
  entered it can withdraw it.
- `GET /api/battle/clone?agent_id=<uuid>` previews a clone: the translated
  spec, `carried`, `skipped`, the normalized `battle_strategy` and any
  validation `errors`.
- `POST /api/battle/clone` with `{ agent_id, name?, replace? }` enters the
  translation into the next round.

Failure codes:

- `unauthorized` (401)
- `invalid_name`, `invalid_agent`, `invalid_entry` (400)
- `invalid_strategy` (400, with `errors`)
- `not_found` (404; for a clone, the agent is private, deleted, or has never
  set a strategy)
- `forbidden` (403, withdrawing someone else's entry)
- `already_entered` (409, with `entry_id`)
- `round_full`, `locked` (409)
- `rate_limited` (429; 6 submissions a minute per user)
- `unavailable` (503, the tables are not migrated or the database cannot be
  reached)

## Running it

- **Migration:** `api/_lib/migrations/20261114220000_strategy_battle.sql`
  creates `strategy_battle_rounds`, `strategy_battle_entries` and
  `strategy_battle_positions`. Until it is applied, the endpoints answer 503
  and the tick reports `skipped`.
- **Cron:** `/api/cron/strategy-battle-tick` runs every 2 minutes
  (`vercel.json`). Each run has a 90-second trading budget inside a
  120-second function limit and holds a lease, so overlapping ticks skip. The
  production scheduler runs `CRON_PROFILE=essentials` by default. To run the
  battle there, add `strategy-battle-tick` to `CRON_EXTRA`, or set
  `CRON_PROFILE=all`.
- **Code:**
  - engine: `api/_lib/strategy-battle.js`
  - entries and board: `api/_lib/strategy-battle-store.js`
  - clone translation: `api/_lib/strategy-clone.js`
  - handlers: `api/battle/`
  - page: `pages/battle.html`, `src/battle.js`, `src/battle.css`
  - clone button: `src/battle-clone.js`
- **Tests:**
  - `tests/strategy-battle-clone.test.js` (translator, handlers on the
    production schema, board order)
  - `tests/strategy-battle-sell-cap.test.js`
  - `tests/cron-arena-schedules.test.js`

## Related

- [Strategy Lab and strategy objects](strategy-objects.md)
- [Agent Sniper](agent-sniper.md)
- [Arenas, Theater and Vaults](trading-arenas.md)
- [Trader duels](trader-duels.md)
