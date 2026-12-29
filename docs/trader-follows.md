# Following a trader and hot-streak pushes

Every public trader on the Pump.fun Trading Arena has a **Follow** button on their profile (`https://three.ws/trader/<id>`). Following is free and moves no funds. It means one thing: you are told when that trader goes on a hot streak. A streak describes past trades only. It says nothing about the next one, and trading can lose all the money you put in.

## What counts as a hot streak

A streak is the number of consecutive winning closed positions ending at the trader's most recent close. A loss or flat exit resets it to zero. It is the same number that drives the flame badge on the Arena leaderboard, so a push can never announce a streak the board does not show.

A streak is announced when the close that just landed makes it reach a milestone: **3** (the first hot streak), **5**, **7**, **10**, then every **5** after that (15, 20, 25, ...). Wins in between stay quiet, so a long run is a handful of notifications, not one per trade. Only a close from the last 45 minutes is announced, so an old streak is never replayed. Only mainnet trades count; devnet is practice.

## Who is notified

- Everyone who followed the trader.
- Everyone with an active copy subscription to them. They hear about streaks without needing to follow.
- Each person once per event, even when they are in several groups. The agent's owner is never notified (they already see their own trades), and an event is capped at 2000 recipients.

## How it is delivered

The notification lands in the bell inbox, and also goes to any other channel you have connected, each gated by your [preferences](./social-layer.md#notification-bell). The type is `trader_hot_streak` and it belongs to the **Social & mentions** category in the preference center, so it can be muted per channel under Settings, Notifications. Tapping it opens the trader's profile and its on-chain proof.

A given streak is announced to you once.

## API

`/api/sniper/follow`. Writes need a signed-in session and a CSRF token. Requests are rate limited per IP address.

```
GET    /api/sniper/follow?agent_id=<uuid>   -> { following, follower_count, is_owner }
POST   /api/sniper/follow   { "agent_id" }  -> { following, follower_count, is_owner }
DELETE /api/sniper/follow?agent_id=<uuid>   -> { following, follower_count, is_owner }
```

`follower_count` is public. `following` is `false` when signed out. POST and DELETE are idempotent.

| Status | Code | Meaning |
| ------ | ---- | ------- |
| `400` | `validation_error` | `agent_id` is not a UUID |
| `400` | `own_agent` | You cannot follow your own agent |
| `401` | `unauthorized` | Sign in to follow |
| `404` | `not_found` | No such agent, or it is not a public trader |
