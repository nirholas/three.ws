# Forge-Off: community voting on the Forge

Forge-Off turns the passive "Fresh from the Forge" strip on [/forge](/forge)
into a live, competitive board. Every public creation can be upvoted, the strip
can be re-sorted from newest to most-voted, and the top model each week is
crowned into a permanent hall of fame that feeds the [Sketchfab
showcase](/docs/sketchfab).

Voting is **auth-free**: one vote per browser, no login. (Making a model on the
Forge needs a free account; browsing and voting on what others made does not.)
A vote is keyed to the same anonymous browser id (`forge:cid`) the Forge already
uses to scope "Your creations", so a visitor's own upvotes light up across the
strip without an account.

## For visitors

On the "Fresh from the Forge" section of [/forge](/forge):

- **Upvote**: each card has an upvote pill (chevron + count). Tap it to vote,
  tap again to remove your vote. The count is the whole community's; the filled
  state is only yours. The button is optimistic and reconciles against the
  server tally, so a double-tap or a slow network never leaves it wrong.
- **Fresh / Top this week**: a toggle in the section header. *Fresh* is the
  historical newest-first, visual-first strip. *Top this week* is the Forge-Off
  board: the most-voted public models created during the current Forge-Off week
  (Monday→Monday UTC), highest first.
- **The weekly winner**: every Monday the top-voted model of the week just
  ended is crowned permanently. Only votes cast before the week closed count,
  so a late vote or a re-run never changes a past week's winner.

The same strip and voting appear on the signed-in [/forge-studio](/forge-studio)
surface.

## API

### Cast or remove a vote

```
POST /api/forge-vote
Content-Type: application/json
x-forge-client: <stable browser id>

{ "creation_id": "<uuid>", "vote": true }     # upvote
{ "creation_id": "<uuid>", "vote": false }    # remove your vote
```

Response:

```json
{ "ok": true, "creation_id": "<uuid>", "vote_count": 5, "voted": true }
```

- `vote_count` is the fresh authoritative tally (recomputed from the vote table,
  never a drifting counter).
- `voted` is *your* state after the call.
- Voting is idempotent: a second upvote from the same browser is a no-op.
- A missing or shared (`anon`) client id is rejected `400 no_client_id`: a real
  vote needs a real, unique voter so the tally means something.
- Votes are only accepted on public, finished, non-rejected creations the
  content check has not held or blocked. Anything else returns
  `404 not_votable`.
- An invalid `creation_id` returns `400 invalid_creation`.
- At most 3 votes from one network (hashed IP) are stored per creation. A
  fourth browser id from the same network gets `429 vote_network_cap` with the
  real `vote_count`, so the button rolls back to the number everyone sees.

A vote cast from a themed-event board names that board:

```
{ "creation_id": "<uuid>", "vote": true, "event": "<slug>", "board": "day-2" }   # or "overall"
```

Outside the board's window on the server clock the vote (or its removal) is
refused: `409 voting_not_open` with `opens_at` before it opens, `409
voting_closed` with `closes_at` once it has closed. An unknown event is `404
unknown_event`; a malformed slug is `400 invalid_event`; a board the event does
not have is `400 invalid_board`. The standings never count a late vote either
way, whichever surface it came from.

Rate limit: 120 votes / 10 min per IP (the one-vote-per-creation primary key
already caps real influence; this just blunts carpet-voting).

### Read the board

```
GET /api/forge-gallery?scope=community&sort=top&window=week&limit=24
x-forge-client: <stable browser id>   # optional, resolves your `voted` flags
```

- `sort=fresh` (default): newest, visual-first.
- `sort=top`: ranked by `vote_count` desc, `created_at` desc.
- `window=week`: with `sort=top`, narrow to the current Forge-Off week.
- Each returned creation carries `vote_count` and, when a client id is sent,
  `voted`. An anonymous read is CDN-cacheable; a voter-aware read is `private`,
  and the response varies on `x-forge-client`, so the edge never hands the
  anonymous copy to a browser that sent a client id.
- The read is CORS-open to any origin: it is the same public catalogue the
  standalone AR studio (npm: `3d-ar-studio`) shows as its Community tab from
  whatever page embeds it. Rate limiting is the control, not the origin.

## How it fits together

```
visitor taps upvote
      │  POST /api/forge-vote  (voter = hashed forge:cid)
      ▼
forge_votes  ──(recompute)──►  forge_creations.vote_count
      │                               │
      │  GET ?sort=top&window=week     │  Mondays, hourly at :07 UTC
      ▼                               ▼
"Top this week" board          api/cron/forge-off-crown
                                       │  writes the week's winner
                                       ▼
                               forge_board_winners  ──►  Sketchfab showcase
```

The [Sketchfab showcase cron](/docs/sketchfab) reads `forge_board_winners` and
`vote_count` to decide what to distribute to the official three.ws Sketchfab
account. Before Forge-Off shipped, nothing wrote votes or crowned winners, so
that pipeline's strongest tier was starved; voting + the weekly crown feed it.

## Implementation

| Piece | Where |
|---|---|
| Vote / board store logic | [api/_lib/forge-store.js](../api/_lib/forge-store.js): `castVote`, `removeVote`, `listShowcase` (sort/window/voter), `forgeOffWeekStart` |
| Vote endpoint | [api/forge-vote.js](../api/forge-vote.js) |
| Board read | [api/forge-gallery.js](../api/forge-gallery.js) (`scope=community`) |
| Contest rules (ranking, vote counting, eligibility, winner) | [api/_lib/forge-off-standings.js](../api/_lib/forge-off-standings.js): `rankBoard`, `countVotes`, `pickWinner`, `RULES` |
| Event config loader and UTC windows | [api/_lib/forge-off-events.js](../api/_lib/forge-off-events.js), config in [data/forge-off-events.json](../data/forge-off-events.json) |
| Event read | [api/forge-off/event.js](../api/forge-off/event.js) |
| Weekly crowning cron | [api/cron/forge-off-crown.js](../api/cron/forge-off-crown.js) (`7 * * * 1`, hourly on Mondays) |
| Event crowning cron | [api/cron/forge-off-event-crown.js](../api/cron/forge-off-event-crown.js) (`7 * * * *`, hourly) |
| UI (vote button, Fresh/Top toggle) | [src/forge-showcase.js](../src/forge-showcase.js), loaded by both `/forge` and `/forge-studio` |
| Event page | [pages/forge-off.html](../pages/forge-off.html), [src/forge-off-event.js](../src/forge-off-event.js) |
| Schema | [migration 20260625120000_forge_board.sql](../api/_lib/migrations/20260625120000_forge_board.sql): `forge_votes`, `forge_creations.vote_count`, `forge_board_winners` |

A creator deleting their own creation (`DELETE /api/forge-creation?id=`, the
two-tap delete on a "Your creations" card) takes its `forge_votes` rows with
it; a past week's `forge_board_winners` row survives with its creation
reference cleared, so the hall of fame never loses a week.

Backfill a past week's winner (owner): `GET /api/cron/forge-off-crown?week=YYYY-MM-DD`
(add `&dry_run=1` to preview). Authorized with `CRON_SECRET`.

## Themed events and daily windows

Beyond the weekly board, Forge-Off can run a themed event: a run of consecutive
UTC days, each with a theme, its own board and its own winner, plus an overall
winner. Events are config, not code: add an object to
[data/forge-off-events.json](../data/forge-off-events.json)
(`slug`, `title`, `summary`, `starts_at`, `ends_at`, `days[]` of
`{ date, theme, surface, surface_href }`, `prizes_note`). The loader in
`api/_lib/forge-off-events.js` validates it at boot: slugs are lowercase,
days must be consecutive UTC dates from `starts_at`, `ends_at` must be the end
of the last day, and `surface_href` must be a same-site path. Day boundaries are
UTC midnights built from epoch milliseconds, so they never shift with DST.

The first event, `ibm-forge-off-open`, ran 2026-11-09 to 2026-11-13 (UTC) and
has ended. Its final standings stay at `/forge-off/ibm-forge-off-open`.

### An event's life

Every transition is a UTC instant from the config, compared against the server
clock. Nothing is opened or closed by hand.

| Phase | Starts when | What happens |
|---|---|---|
| Created | The event object is added to `data/forge-off-events.json` and deployed | The loader validates it at boot; a malformed event fails the boot, not a request. |
| Upcoming | Deploy, until `starts_at` (a UTC midnight) | `/forge-off` shows the opening time in the visitor's zone, a countdown, the day 1 theme, an add-to-calendar file and an email sign-up. Votes from an event board answer `409 voting_not_open`. |
| Open for entries and voting | `starts_at` | Day *n* runs `[starts_at + (n-1) days, starts_at + n days)`. A public model made inside a day's window is on that day's board and on the overall board. Entering and voting run at the same time: there is no separate entry phase. |
| A day board closes | That day's end (the next UTC midnight) | Votes cast at or after the close do not count for that day; votes from that board answer `409 voting_closed`. Entries made in the day keep collecting overall votes until the event ends. |
| Crowned | The first hourly crown run (at :07 UTC) after a board closes | The top entry with at least one counted vote and a clear content check is written to `forge_event_winners`, once. A leader still being screened defers the board to the next run. A board with no entries or no counted votes ends with no winner. |
| Ended | `ends_at` (end of the last day) | The overall board closes and is crowned like a day board. The page shows "Event closed" with the final standings. |
| Archived | Once the event has ended and no other event is live or upcoming | `/forge-off` shows "No Forge-Off is running right now": the weekly board, an email sign-up for the next event, and every past event with its overall winner, each linking to `/forge-off/<slug>`. |

### Contest rules

The rules live in one module, `api/_lib/forge-off-standings.js`. The event
read, the event board on `/api/forge-gallery`, the event crown and the weekly
crown all rank through it, so a closed board shows exactly what the crown
decided. The same sentences (`RULES`) are served by `/api/forge-off/event` and
listed on `/forge-off`, so the page cannot state a rule the code does not apply.

- **Entry:** a finished, public model made on three.ws inside the board's
  `[from, to)` window. Rejected by its maker, private, unlisted, held or blocked
  by the content check: not an entry. Any number of entries per person. Themes
  are guidance and are not machine-checked.
- **Withdrawal:** making an entry private, unlisting it or deleting it removes
  it from every board at once, with its votes.
- **Vote:** one per browser per entry (the `forge_votes` primary key); no
  account needed. A vote counts toward a board only if it was cast before the
  board closed. A vote from the browser that made the entry does not count. At
  most 3 votes from one network count toward one entry (the earliest three), so
  a script rotating browser ids from one machine cannot stuff a board.
- **Rank:** counted votes, most first. A tie goes to the entry published first;
  the creation id settles an exact tie.
- **Winner:** the top-ranked entry with at least one counted vote, and it must
  have passed the content check. While its check is pending the board waits
  rather than crowning someone else.
- **After the crown:** a crown is permanent. If the winning model is later
  deleted, made private or stopped by the content check, the board shows
  "Winner withdrawn" with no model attached; the crown is not passed down.

The weekly crown keeps mirroring its live "Top this week" view: ties go to the
newest entry and self-votes count, but it too counts only votes cast before the
week closed and only crowns a public model that passed the content check.

### Windows on the board read

```
GET /api/forge-gallery?scope=community&sort=top&window=day
GET /api/forge-gallery?scope=community&sort=top&event=<slug>
GET /api/forge-gallery?scope=community&sort=top&event=<slug>&day=<n>
```

`window=day` is the current UTC day. `event` alone is the whole event window,
`event` plus `day` is one day. An unknown slug is `404`, a malformed slug or
day is `400`. `window=all` and `window=week` are unchanged.

### Event endpoint

`GET /api/forge-off/event?slug=<slug>` returns the config, `phase`
(`upcoming`, `live`, `ended`), `now` (the server clock), `live_day`, every day
with `started`, `closed`, its top 3 and its crowned `winner`, the overall leader
with event-wide `total_votes` (counted votes) and `entries`, the overall
`winner`, the `rules` and a summary of every event with its overall winner.

Without a slug it answers the live event, else the next upcoming one. An ended
event is never shown as current: with nothing live or upcoming the answer is
`{ phase: "none", slug: null, now, rules, events }`.

`&board=day-<n>` or `&board=overall` returns one full board (up to 24 entries)
with `closes_at`, `closed` and its `winner`. An unknown slug is `404`; a
malformed slug or board is `400`; a failed standings read is `503
standings_unavailable` with `retry-after: 30`, never an empty board. The
overall winner is the entry with the most counted votes made anywhere in the
event window (votes are per browser, so there is no per-person sum).

### Landing page

[/forge-off](/forge-off) and `/forge-off/<slug>` have a designed view for each
phase:

- **Upcoming:** the opening time in the visitor's zone, a countdown, the day 1
  theme, an add-to-calendar file and an email sign-up.
- **Live:** the day's theme with a countdown to its close, a make-one button to
  the day's surface (the Forge day prefills the prompt), a tab per day plus
  Overall, the selected board with vote buttons, and the overall leader.
- **Closed board:** read-only final standings, then the crowned winner, or
  "Crowning in progress" (votes, not yet crowned) or "No winner on this board"
  (no counted votes).
- **Ended:** "Event closed" with the overall winner (or "Winner withdrawn") and
  every board's final standings.
- **Between events:** the weekly board, an email sign-up for the next event,
  and past events with their winners.
- **Unknown slug, offline store, failed read:** a not-found page, and error
  states with a retry button.

Every deadline comes from the server in UTC. The page shows it in the visitor's
own time zone and runs each countdown on the server's clock (the offset from
the response's `now`), so a wrong computer clock cannot show a wrong deadline.
At zero the page reloads its data and the board turns read-only. The rules are
listed on the page.

### Crowning

`api/cron/forge-off-event-crown` runs hourly at :07 UTC. A closed day is
crowned into `forge_event_winners` (migration
`20261105020000_forge_event_winners.sql`) with the day's theme, and the overall
winner is crowned once the event has ended. Boards already crowned are skipped
before any ranking, so running it twice crowns each board once; the insert is
also `ON CONFLICT DO NOTHING`. Because only votes cast before a close count, a
run at 00:07 and a replay a week later pick the same winner. A board whose
leader is still being screened is reported as `deferred` and retried next hour.
`?dry_run=1` previews; `?now=<ISO UTC>` replays a moment.

Tests: `tests/forge-off-standings.test.js` (the rules, to the second, with an
injected clock), `tests/forge-off-crown-rules.test.js` (the crowns, the event
read and the vote endpoint end to end over an in-memory database),
`tests/forge-off-events.test.js` (config, windows, endpoints) and
`tests/forge-off-crown-week.test.js`.
