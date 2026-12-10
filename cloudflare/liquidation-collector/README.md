# liquidation-collector (Cloudflare)

Cloudflare Worker + Durable Object port of
[`services/liquidation-collector`](../../services/liquidation-collector/README.md).
It holds the public Binance, Bybit and OKX futures-liquidation WebSocket
streams open around the clock, keeps the rolling 4-hour window, and serves the
same `GET /health` and `GET /liquidations` responses, so
[`api/coin/liquidations.js`](../../api/coin/liquidations.js) works unchanged
once `LIQUIDATION_COLLECTOR_URL` points here.

No API keys, no secrets, no external services beyond the three exchanges.

## How it works

```
three.ws API (api/coin/liquidations.js)
        │  GET /liquidations
        ▼
Worker  src/worker.js ──RPC──▶ Durable Object "LiquidationCollector" (one instance)
  │ fetch: routes /health, /liquidations          │  outbound WebSockets
  │ cron */5: wake()                              ├─▶ Binance  !forceOrder@arr
  │                                               ├─▶ Bybit    allLiquidation.*
  │                                               └─▶ OKX      liquidation-orders
  │                                               │
  │                                               ├─ in-memory store (createStore)
  │                                               ├─ SQLite: liquidation_batches
  │                                               └─ alarm every 30 s
```

| File | Role |
| --- | --- |
| [`src/worker.js`](src/worker.js) | Worker entry. Routes HTTP to the Durable Object over RPC; the 5-minute cron calls `wake()`. |
| [`src/collector-do.js`](src/collector-do.js) | The Durable Object: sockets, lane health, alarm loop, persistence. |
| [`src/http.js`](src/http.js) | Routing and response shapes, identical to the Node service (204 preflight, 405, 404, CORS, JSON). |
| [`src/window-store.js`](src/window-store.js) | SQLite persistence of the 4-hour window. |
| [`src/schedule.js`](src/schedule.js) | Tick, reconnect, ping and watchdog timing. |

**The parsing and aggregate math are not copied.** The Durable Object imports
`collector.js` and `okx-contracts.js` straight from
`services/liquidation-collector/src/`, and wrangler bundles them in. The
Bybit ack handling, OKX contract sizing, severity buckets and `buildSnapshot`
are the same code the Node service runs and that
`tests/liquidation-collector.test.js` covers.

### Staying connected 24/7

Cloudflare's [Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) rules that matter here:

- An idle, non-hibernateable object is evicted after **70 to 140 seconds with
  no incoming request or event**.
- Open outbound WebSockets prevent eviction, but only for **up to 15 minutes
  per operation**. Holding the sockets alone is not enough.
- An object using outbound connections or the standard WebSocket API **cannot
  hibernate**, so it is billed for wall-clock duration the whole time.
- Objects are reset on every deploy and on Cloudflare runtime updates. There
  is no shutdown hook. Alarms survive resets.

So the design is:

1. **A 30-second alarm chain is the keep-alive.** Every alarm is an event, so
   the object never reaches the 70-second idle threshold, even if all three
   exchanges go quiet. Each tick also prunes aged-out rows from SQLite, refreshes OKX contract sizes every 6 hours, recycles stale
   sockets, and reconnects dropped lanes.
2. **Reconnects run through the alarm.** A closed or errored socket sets the
   lane's retry time 5 seconds out (the Node service's backoff) and pulls the
   next alarm forward to that time.
3. **Stale-socket watchdog.** Bybit and OKX get the same 20-second app-level
   pings as the Node service. 90 seconds of silence means a half-open socket,
   and the lane is recycled. Binance gets a 15-minute leash, because Workers
   expose no ping-frame API. The runtime answers Binance's protocol pings
   itself.
4. **The cron is a second way back up.** Every 5 minutes the Worker calls
   `wake()`. That starts the object after the first deploy and restarts the
   alarm chain if it ever breaks.
5. **Binance is judged by its stream.** Same as the Node service: the lane
   connects straight to the market WebSocket, because Binance's REST API can
   answer 451/403 to a host whose stream still delivers frames. An upgrade
   refused with 451/403, or a socket that goes stale without a single frame
   while the REST ping answers 451/403, reports `restricted` and is re-probed
   hourly. (The old "geo-blocked hosts get a silent 101" observation came from
   the retired root `/ws` route, which went quiet for every host.)

### Does the window need storage? Yes

The Node service kept the 4-hour window in memory, which was fine for a
Cloud Run instance that lived for weeks. A Durable Object is reset on every
deploy and on Cloudflare's routine runtime updates. If the window lived only in
memory, every reset would blank the liquidations strip for up to 4 hours.

Entries are buffered in memory and written in batches: the first
liquidation after a write starts a 5-second timer, and everything that arrives
in that window goes into **one SQLite row**. So a reset loses at most 5
seconds of data, a busy market costs at most one row write every 5 seconds,
and a quiet market writes nothing. A cascade is split into chunks of 2,000
entries to stay far below the 2 MB row limit. Each row records its newest
entry time, and the 30-second tick deletes rows that have aged out completely.
The constructor reloads the rows inside `blockConcurrencyWhile`, so the first
request after a reset already sees the full window (verified locally: 560
cached entries before a forced reset, 560 right after). Lane health counters (`events`, `lastEventAt`)
reset with the object, as they did when the Node process restarted.

### Placement and the Binance lane

Binance's REST API answers HTTP 451 to US hosts. The Cloud Run `us-central1`
deployment used to bench its Binance lane on that answer, but the lane only
uses the market WebSocket, and that stream delivers frames to hosts whose REST
ping answers 451 (verified 2026-12-10 from a US host). The lane is now judged
by the stream alone. The Worker passes
`locationHint: "weur"` (the `LOCATION_HINT` var) when it first creates the
object, so the sockets egress from Western Europe. Hints are best effort and
are honoured **only when the object is first created**. To move an existing
instance, change both `LOCATION_HINT` and `COLLECTOR_INSTANCE` (a new name
creates a new object, starting with an empty window), then redeploy.

**Observed in production (2026-11-25):** Binance's REST ping answers **HTTP
403** to this Worker, that is Binance refusing Cloudflare's egress addresses
for REST. At the time the lane was gated on that ping, so it never tried the
stream. It now connects to the stream directly; if Cloudflare egress is also
refused for the stream (upgrade 451/403, or 15 minutes with no frame while
REST answers 403), `/health` reports `restricted` with that reason and the
lane re-probes hourly.

## Run locally

```sh
cd cloudflare/liquidation-collector
npm install            # installs only into this folder (wrangler + vitest)
npm run dev            # wrangler dev on http://127.0.0.1:8787
curl -s localhost:8787/health
curl -s localhost:8787/liquidations
npm test               # unit tests for this folder
```

The first request starts the object. After that the alarm keeps it running.
Binance's REST ping answers 451 to a US-located dev machine, but the lane
uses only the market stream, so Binance should still report `connected` and
count events. `restricted` means Binance refused the stream itself.

To run the Node service's parser tests (`tests/liquidation-collector.test.js`)
with this folder's vitest (the repo root has no `node_modules`):

```sh
npm run test:repo
```

That file's boot-smoke test spawns the Node service, so it also needs `ws`
installed in `services/liquidation-collector/`.

## Deploy

```sh
cd cloudflare/liquidation-collector
npm install
npx wrangler login     # or export CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
npx wrangler deploy
curl -s https://three-ws-liquidation-collector.<account-subdomain>.workers.dev/health
```

`wrangler deploy` creates the Worker, the `LiquidationCollector` Durable Object
class (SQLite-backed, migration `v1`), and the `*/5 * * * *` cron. The cron
starts the object within 5 minutes, and the `curl` above starts it at once.
Bybit and OKX should report `connected` within seconds. Binance reports
`connected` if Binance serves the stream to Cloudflare egress, or `restricted`
with the refusal reason if it does not (see "Placement" above).

Live deployment: `https://three-ws-liquidation-collector.ninabrekkerese.workers.dev`.

After `/health` looks right, point the main site at it:

```
LIQUIDATION_COLLECTOR_URL=https://three-ws-liquidation-collector.<account-subdomain>.workers.dev
```

The proxy builds `new URL('/liquidations', LIQUIDATION_COLLECTOR_URL)`, so give
the bare origin with no path.

## Cost

The object cannot hibernate (it holds outbound sockets), so it is billed for
wall-clock duration at 128 MB, 24/7. Prices are from the
[Durable Objects pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/)
(checked 2026-11-25).

| Metric | Monthly usage (730 h) | Workers Paid included | Overage price | Cost |
| --- | --- | --- | --- | --- |
| DO duration | 0.125 GB × 2,628,000 s = **328,500 GB-s** | 400,000 GB-s | $12.50 / M GB-s | $0 (or **$4.11** if other DOs on the account already use the allowance) |
| DO requests | alarms ~87,600 + cron ~8,800 + proxy reads (≤ ~173,000 at one per 15 s) + inbound frames at 20:1 (~75,000 worst case) ≈ **< 350,000** | 1,000,000 | $0.15 / M | $0 |
| Worker requests | ≤ ~180,000 | 10,000,000 | $0.30 / M | $0 |
| SQLite rows written | setAlarm ~87,600 + batch inserts ≤ 525,600 + matching prune deletes ≤ 525,600 ≈ **≤ 1.14M** | 50,000,000 | $1.00 / M | $0 |
| SQLite stored | well under 10 MB | 5 GB-month | $0.20 / GB-month | $0 |

**Total: $5/month (the Workers Paid minimum), or $0 extra if the account
already pays for Workers Paid.** Worst case is about $9.11/month, if other
Durable Objects on the account (for example the `ThreeWsContainer` objects in
the root `wrangler.jsonc`) already use up the 400,000 GB-s allowance. Outbound
WebSocket messages are free.

**Workers Free plan:** 0.125 GB × 86,400 s = 10,800 GB-s/day against a
13,000 GB-s/day limit (83%). Requests (~3,200/day for alarms and cron, plus traffic) and
rows written (up to ~37,500/day) are far under their free limits. It fits on paper,
but with only 17% duration headroom, and going over the limit stops the object
until 00:00 UTC. Use Workers Paid for production.

For comparison, the Cloud Run setup this replaces (`min-instances=1`,
unthrottled CPU, `us-central1`) bills an always-allocated vCPU and memory
around the clock. That costs more than the $5 floor. Neither host can reach
Binance (451 on Cloud Run, 403 on Cloudflare).

## Operations

- **Logs:** `npx wrangler tail three-ws-liquidation-collector` (observability is enabled).
- **Health:** `/health` reports each lane's `state` (`starting`, `connecting`,
  `connected`, `reconnecting`, `degraded`, `error`, `restricted`), event
  counts, and `okxContracts`. `uptime` is the age of the current object
  instance in seconds, so it drops after every deploy or runtime update.
- **Reset the window:** change `COLLECTOR_INSTANCE` and redeploy.
- **Remove:** `npx wrangler delete three-ws-liquidation-collector`.
