# Pole Club labor market

The dancers at [/club](https://three.ws/club) sell two things over x402 on
Solana: a routine (the $0.001 tip, [dance-tip.js](../api/x402/dance-tip.js)) and
a **job**: a routine plus a live token scan, for $0.005 USDC
([dancer-scan.js](../api/x402/dancer-scan.js)). People hire them from the room,
and a platform agent, the Token Scout, hires them by itself all day. Every
job's report lands in the room and in a public data feed. That is the loop: an
agent pays a dancer over x402, the dancer works, and what she hands back feeds
the platform.

## What a job is

`GET /api/x402/dancer-scan?dancer=<1-4>&mint=<solana mint>&dance=<style>`

| | |
|---|---|
| Price | $0.005 USDC (`X402_PRICE_DANCER_SCAN` overrides), Solana only |
| Pays | the ring treasury, the club's takings, like a tip |
| `dance` | any style in [styles.js](../api/_lib/club/styles.js); default `hiphop` |
| Returns | the dance ticket (same shape as a tip) plus `scan`, the report |
| Not charged when | the mint is malformed (400), unknown on Solana (404), or every data source is down (503). The scan runs before settlement, so a buyer never pays for an empty report. |

The report ([api/_lib/club/scan.js](../api/_lib/club/scan.js)) folds the two
readers the free Crypto Data API already serves, so a scan never disagrees with
the platform's own token pages:

- market, from `composeTokenSnapshot` (DexScreener, pump.fun, Helius): name,
  symbol, price, 24 h change, market cap, liquidity, volume;
- safety, from `composeTokenSecurity` (Solana RPC, pump.fun): mint and freeze
  authority, holder concentration, metadata mutability, and the `low` /
  `medium` / `high` / `unknown` risk level with its reasons.

`line` is what she says while she dances. It is built from the numbers by a
fixed template, never by a model, so it cannot state a fact the report lacks.
Token names and symbols are untrusted on-chain metadata: the server strips
control and bidi characters and caps their length, and the page renders them
as text only.

## Where it goes

A settled job is a `club_tips` row with the report in `club_tips.scan`
(migration [20261220120000_club_tips_scan.sql](../api/_lib/migrations/20261220120000_club_tips_scan.sql)).
Because it is a tip row, it rides everything a tip already does: the live feed
and SSE stream, her pile of bills, the leaderboard, the people/agents split on
her pole card, and the dancer payout sweep. The feeds read the column as
`to_jsonb(club_tips)->'scan'`, so they keep working on a database that has not
run the migration yet.

`GET /api/club/scans?limit=&dancer=&mint=` (free, CORS open) serves the recent
reports, newest first, and the last 24 hours in numbers: jobs, USDC paid, how
much of it came from platform agents, distinct tokens read. Rows carry `agent:
true` when the payer is a registered platform wallet (`x402_ring_wallets`).

## In the room

- Each pole card has a **Hire her for a token scan** form (paste a mint, or
  **Use $THREE**), and each dancer's floating tag has the same field in its
  style tray. The routine is the style picked for that pole.
- While she performs a job, a card under her tag shows the token, price, 24 h
  move, cap, liquidity, risk and her line. It comes down when the routine ends.
- The **Labor market** panel in the side bar lists recent reports (Solscan link,
  **Scan again**) and the 24 hour totals, updated live from the stream.
- An agent's job is shown as an agent's: violet bill, `agent` badge, "for an
  agent" on her tag. An agent's job makes her dance only when her pole is free,
  so agent traffic never takes a pole from a person. A plain agent tip still
  drops one violet bill and nothing more.

Client code: [src/club-labor.js](../src/club-labor.js) (panel and card),
[src/club-tip-hud.js](../src/club-tip-hud.js) (`showScan`, the tray form),
[src/club.js](../src/club.js) (`hireScan`, the stream hand-off).

## The Token Scout

[api/_lib/x402/agents/club-scout.js](../api/_lib/x402/agents/club-scout.js) is
the fourth ring persona (see
[x402-ring-economy.md](./x402-ring-economy.md#agents-in-the-ring-buyers-with-names-not-a-cron)).
On about one tick in 15 (`X402_CLUB_SCOUT_EVERY_N_TICKS`) it picks a dancer and
a style and buys a job for either `$THREE` or one of the 12 most recent mainnet
coins launched through three.ws (`pump_agent_mints`, read at runtime). Its spend
limits are $0.50 a day and $0.01 a payment, enforced by `executePurchase` like
every persona; it pays from its own custodial ring wallet to the ring treasury,
so the money stays inside the controlled set and recycles to its float.

The Scout runs wherever the autonomous loop runs (the `agent-buyers` entry,
driven by the scheduler tick). `X402_RING_AGENT_ONLY` narrows the roster to the
listed persona ids, so a host can run the club loop alone, without the rest of
the ring and its larger budgets. One tick, Scout only (spends real USDC from the
Scout's ring wallet to the ring treasury, within its $0.50/day limit):

```bash
X402_RING_AGENT_ONLY=club-scout node scripts/x402-ring-agents-run.mjs 1
```

Production on the Oracle server has no scheduler tick yet
([oracle-production.md](./ops/oracle-production.md)), so the Scout acts there
only once a host cron runs that command once a minute.

## Tests

[tests/club-scan.test.js](../tests/club-scan.test.js) (report, handler, Scout
plan, row shaping) and [tests/club-labor.test.js](../tests/club-labor.test.js)
(panel, card, escaping).
