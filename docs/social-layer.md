# The social layer: feed, follows, notifications, rankings, portfolios

The social layer connects the creation surfaces on
three.ws (forge, dioramas, agents, coin launches, walking) into one graph:
you follow creators, their work shows up in your feed, milestones ring your
notification bell, and everyone's output rolls up into portfolios and a
cross-surface leaderboard. This page maps the whole layer: the pages, the
APIs, and how the pieces feed each other.

There is no separate "social events" store to drift out of sync. The feed,
portfolios, rankings, and search all read from the same records the rest of
three.ws already writes.

| Piece | Page | API |
|---|---|---|
| Activity feed | [/feed](https://three.ws/feed), [/community](https://three.ws/community) | `GET /api/users/me/feed` |
| Follow graph | Follow buttons on `/u/:username` | `GET|POST|DELETE /api/users/:username/follow` |
| Notification bell | Bell in the header, preferences in `/dashboard/settings` | `GET /api/notifications` + `/preferences` |
| Leaderboard, streaks, badges | [/rankings](https://three.ws/rankings) | `GET /api/leaderboard/unified` |
| Creator portfolio | `/u/:username` | `GET /api/users/:username/creations` |
| Cross-entity search | [/search](https://three.ws/search) | `GET /api/search` |
| Onboarding tour | [/start](https://three.ws/start) | `GET /api/me` (`show_onboarding_tour`) |

How they interconnect:

- **Follow feeds everything.** A new follow edge fires a bell notification for
  the followed user, unlocks the `scope=following` feed for the follower,
  boosts the followed creator in search ranking, and counts toward the
  `followers` leaderboard metric.
- **Every feed item links to a portfolio.** Feed cards deep-link to
  `/u/:username`, where the same records render as that creator's portfolio.
- **Showing up advances your streak.** Forging a model, saving a world,
  restyling, walking, or landing a confirmed on-chain trade while signed in
  calls the streak engine, which in turn awards the badges shown on
  `/rankings` and your profile.

---

## Activity feed: `/feed` and `/community`

`/feed` is your personal feed (accounts you follow), and the Live activity
box on `/community` shows the latest of the same feed. There is no
platform-wide view: a visitor only ever sees activity from accounts they follow.

```
GET /api/users/me/feed?limit=30&before=<iso>
```

- A session is required; anonymous callers get a 401 so the client can route
  to sign-in. A `scope` param is accepted for compatibility and always
  resolves to `following`.
- `limit` is 1..50 (default 30); `before` is an ISO-timestamp cursor (pass the
  last item's `created_at` back for infinite scroll).

Every item is
`{ kind, id, created_at, actor, title, subtitle?, href, image?, external?, isRemix?, isVariant? }`
where `actor` is `{ username, display_name, avatar_url }`. Items of
`kind: "follow"` additionally carry a `target` shaped like `actor`; `isRemix`
marks a model forged from another creation, `isVariant` a restyle that is a
seeded colorway fan-out rather than an instructed restyle.
`actor.username` is `null` for creations made while signed out; the client
renders those without a profile link rather than inventing one.

Item kinds: avatar, agent, coin, model, world, and restyle creations, plus
`follow` events, merged live at read time.

> Not to be confused with `GET /api/feed`, the public Money Pulse ticker; see
> [Money Feed](https://three.ws/docs/money-feed) for that one.

## Follow graph

The social-graph edge behind everything above.

```
GET    /api/users/:username/follow    → { following, followed_by, followers_count, following_count }
POST   /api/users/:username/follow    → follow   (idempotent)
DELETE /api/users/:username/follow    → unfollow (idempotent)
```

- `following` = does the signed-in viewer follow this user; `followed_by` =
  do they follow the viewer back. Both `false` for anonymous viewers; the GET
  is never cached (viewer-specific).
- POST/DELETE require a session + CSRF token, return the same envelope as GET
  (one round-trip updates the button and the counts), block self-follows
  (400), and 401 for anonymous callers.
- Only a genuinely new follow notifies, so the followed user's bell rings
  exactly once no matter how many times the button is clicked.

```
GET /api/users/:username/follows?type=followers|following&limit=50&offset=0
```

Lists either side of the graph (limit 1..100); each row carries
`is_following` so the client can render its own follow-back buttons.

## Notification bell

The header bell is an inbox of things that happened to you. For example:

| Event | When it fires |
|---|---|
| `follow` | someone followed you |
| `remix` | someone remixed your model |
| `dm_received` | you got a direct message |
| `pump_launch_filled` | your coin graduated its bonding curve |
| `creator_payout_sent`, `creator_payout_held`, `creator_payout_wallet` | a creator-fee share was sent or held, or the payout wallet changed; the first two are in the sales category, the wallet change in account & security |

Endpoints:

```
GET   /api/notifications?limit=…        → the inbox, newest first
POST  /api/notifications/:id/read      → mark one read
POST  /api/notifications/read-all      → mark everything read
POST  /api/notifications/track         → delivery/click tracking
GET   /api/notifications/preferences   → the preference matrix
PUT   /api/notifications/preferences   → update it
```

Preferences are a category × channel matrix: categories are
sales, purchases, social, IRL, market alerts, event markets, creations,
companion deliveries, knocks at your door, agent mail, orders, approvals, and
account & security; channels
are `in_app`, `push`, `email`, `telegram`, `discord`, and `avatar`. Every channel is a
per-category toggle (`in_app` defaults on everywhere, and is locked on for
account & security and for approvals, so the bell record of security events
and of a pending yes never goes silent),
edited from the Notifications panel in `/dashboard/settings`. The full
`/notifications` page has a tab for every category. Which channels you can use
depends on what is switched on and what you have connected; the bell always works.

`telegram` and `discord` deliver to chats paired with an agent through the
chat gateways (`/api/gateway/connections`), so `GET /preferences` reports a
`gateways: { telegram, discord }` count of paired chats with notifications on,
and the panel keeps a column disabled until one exists (pairing from the site is two steps: `POST /api/gateway/connections` with `action: "preview"` names the chat that printed the code and returns a signed `confirm`, then `action: "redeem"` with that `confirm` pairs it) (Telegram also accepts
a legacy `telegram_chat_id`). Both default off except for market alerts.
`push.subscribed_devices` counts Web Push browsers plus iPhones enrolled
through the iOS app (APNs), with the iPhones also reported alone as
`push.ios_devices`. The `mail` category (an email arriving in one of your
agents' inboxes; spam never notifies) defaults to the bell and push only.

The `avatar` channel is the corner companion walking on screen and saying the
notification out loud. It follows the same per-category preferences and
defaults on only for the categories worth interrupting for (sales, creations,
companion, knock, account & security) and off for the rest. A click-through
from a spoken notification is tracked as `channel: "avatar"` on
`POST /api/notifications/track`. `PUT /preferences` is a merge, not a
replacement: a body carries only the keys being changed, omitting a key keeps
its stored value, and `telegram_chat_id` must be a numeric chat id (send
`null` or `""` to disconnect).

## Leaderboard, streaks, and badges: `/rankings`

One leaderboard across every surface, plus daily streaks and badges.

```
GET /api/leaderboard/unified?metric=creations&limit=50&offset=0
```

`metric` is one of `creations`, `remixes_received`, `launches`, `followers`,
`walk_distance`, `ufo_score` (best verified Flappin UFO run per user;
see [Flappin UFO](https://three.ws/docs/play-ufo); limit 1..100, default 50). `launches` counts distinct mainnet
mints launched through three.ws. Sending the request with a session
or Bearer token pins your own row into the response even when you are outside
the page window. `remixes_received` counts only finished derivatives made by
someone else: a creator's own refines of their own model never count.

Your streak advances on sign-in, forge saves, diorama saves, restyle saves, CAD
part saves, anatomy saves, walking, and a confirmed on-chain trade. It counts
once per UTC day, so a busy session still counts once: the streak measures
showing up, not volume. The `top10_<metric>` badges are awarded once a day. The
rest are awarded where they are earned: first creation,
first remix received, a 7-day streak, completing the copy-trade path,
founding or joining a syndicate, daily trading quests (first quest, a daily
clear, a 7-day quest streak), and trader duels (first call, a correct call,
three correct in a row, and 70% or better over ten or more decided duels),
plus the one-off seasonal gift badge (`halloween_2026`, claimed through [seasonal drops](https://three.ws/docs/seasonal-drops)) and the Event Market forecaster badges (first correct call, an upset call, five
in a row, season top 10, season champion; see [event markets](https://three.ws/docs/event-markets)).
Badges and streaks also render on profile pages.

An authenticated request gets `streak` and `badges` back in the same response
as the board, so the `/rankings` streak card works for
accounts that have never picked a username. Those three per-viewer
blocks (`me`, `streak`, `badges`) make an authenticated response
`cache-control: private`; anonymous responses stay edge-cacheable.

## Creator portfolio: `/u/:username`

Every forge model and saved world a creator makes while signed in is
attributed to them at create time and aggregates onto their public profile.

```
GET /api/users/:username            → public profile
GET /api/users/:username/creations  → cursor-paginated portfolio items
```

Attribution links point back here from the diorama viewer and gallery and
from the forge result bar, so any model you encounter on the platform is one
click from the person who made it.

`/profile` opens your own page; signed-out visitors get a claim-your-handle
prompt, not a sign-in wall.

## Cross-entity search: `/search`

One query across everything creatable on the platform.

```
GET /api/search?q=<text>&type=all|avatar|agent|model|world|part|coin&limit=18
```

Six sources are queried in parallel: avatars, on-chain
and Solana agents, forged models, worlds, CAD parts (`type=part`, opening at
`/cad/:id`, with no remix action), and coins (platform launches first,
then external token search). Ranking is recency first, boosted by follower,
remix, and view signals. `limit` is 4..48 (default 18); a scoped `type` search
gives the full limit to that one source.

Model results cover every public finished creation, matched on its prompt,
its caption, and its tags (not only remixable ones), and open at
`/m/:id`. A result carries a `remix` block wired to
`POST /api/x402/remix-asset` only when the creator published the model as
remixable (otherwise `remix` is `null`); other types deliberately do not get a
fake Remix button.

## Onboarding tour: `/start`

A self-referential guided tour that chains the platform's own surfaces:
welcome at `/start` → selfie-to-avatar → build a world → markets → launch a
coin (optional, at `/create-agent`) → your profile. It is the hand-authored
6-stop `onboarding` track of the site-wide Feature Tour: a 3D guide avatar
walks the real pages and narrates each stop. The whole curriculum, with its three
tracks (full, quick, onboarding), is public at
[/tour/curriculum.json](https://three.ws/tour/curriculum.json).

New accounts are offered the tour once: `GET /api/me` returns
`show_onboarding_tour`. The tour can
be replayed any time from the getting-started page.

---

## Related pages

- [Money Feed](https://three.ws/docs/money-feed): the value-movement ticker (`GET /api/feed`),
  a different feed from the activity feed documented here.
- [Remix](./remix.md): what happens after someone finds your model in
  the feed or search.
- [API reference: Social & Community](./api-reference.md#social--community-api)
  for the full request/response contracts.
