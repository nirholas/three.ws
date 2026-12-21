# xAI credit ledger

three.ws holds xAI credits through the Grok for Startups program. The grant is one balance (released in two tranches) and it expires six months after it is applied to the team, so unspent credit is lost. That is the default in the Program Terms (last updated 2026-10-27); only the acceptance email can set a different date, and the Grok dashboard's "never expires" label does not override either. The credits are for our own product use: the terms forbid reselling credit-funded usage or running another company's workload on them ([plan](../partners/xai-grok-startups-plan.md#what-membership-actually-gives-us)). This ledger shows where the credit goes and warns before it runs out or expires unused.

## What is recorded

Every runtime call to `api.x.ai` made with the platform's own key (`env.GROK_API_KEY`, which the gate below fills from `XAI_INTERNAL_KEY`) writes one row to `xai_usage` through `recordXaiUsage` in `api/_lib/xai-usage.js`. Calls made with a user's own key are never recorded. Calls on `ANATOMY_XAI_KEY` (see below) are not in this ledger either: they are team spend, so add them by hand or read them from `usage_events` (`client_id` `xai-anatomy` and `xai-anatomy-voice`). Writes are buffered (1 second flush, 5000 row cap), never block the request, and are logged and dropped if the database write fails.

| Column | Meaning |
|---|---|
| `lane` | `chat`, `image`, `video`, `voice`, `eval`, `mention-bot` or `other` |
| `model`, `request_id` | model id and xAI response id |
| `input_tokens`, `output_tokens`, `cached_tokens`, `reasoning_tokens` | from the usage object (chat completions and Responses API shapes) |
| `units` | images, video seconds or voice minutes for media lanes; characters for Grok text to speech |
| `cost_usd_micro` | cost in millionths of a dollar |
| `cost_source` | `api` when xAI reports `cost_in_usd_ticks`, else `price_table` |
| `account_id`, `meta` | the account that asked, when the lane knows it, and the tool or surface that made the call |

Call sites instrumented: `api/_lib/llm.js`, `api/_lib/llm-tool-chain.js`, `api/chat.js`, `api/llm/anthropic.js`, `api/widgets/[id]/[action].js`, `api/marketplace/[action].js`, `api/_lib/wallet-intents.js`, `api/agents/solana-intent.js`, `api/_lib/x-search.js`, `api/_lib/xai-image.js` (lane image), `api/_lib/xai-video.js` (lane video, once per stored clip), `api/_lib/xai-tts.js` (lane voice), `api/_lib/model-critique.js` (lane eval) and `api/_lib/material-graph-llm.js` (lane other). A new xAI call site calls `recordXaiUsage` with its lane; see the header of `xai-usage.js`.

Prices live in `api/_lib/chat-models.js` (`GROK_MODELS`, `XAI_MEDIA_MODELS`) and are applied by `api/_lib/xai-pricing.js`. A test fails when any listed model is unpriced. Prompts of 200k tokens or more are billed at 2x.

## Who may spend the platform key

Owner rule, 2026-12-19: no account outside the three.ws team spends the platform key until every Grok feature has been tested internally, and that includes staging. A user's own key (BYOK) is theirs and is not affected.

- **One name for the internal key.** The API server reads only `XAI_INTERNAL_KEY`. `GROK_API_KEY` and `XAI_API_KEY` are reserved for a key users may one day spend: the server drops them unread at boot and logs that it did, so an env line added by accident turns nothing on. `deploy/oracle/set-env.sh` refuses all three names on the production server.
- **At boot** the API server moves `XAI_INTERNAL_KEY` out of `process.env` into `api/_lib/xai-key-gate.js`. Code that reads `process.env` directly finds no key and behaves as an install without one, so anything new is closed by default.
- **Per request** the server decides once whether the caller is internal: a platform admin by session cookie, API key or OAuth token, making the request on that same machine (`xaiHostForRequest` in `api/_lib/xai-access.js`: loopback connection, only loopback forwarded hops, no Cloudflare headers; cached a minute per credential, closed on any lookup failure). `env.GROK_API_KEY` and `platformSecret()` hand the key out only when that is true, so a server users can reach never spends it, even for an admin. A cron request is a request too, so it stays closed unless an admin made it there.
- **Outside a request** the key is closed on the API server (its timers and background work). A script the team runs without the server reads `XAI_INTERNAL_KEY`, then the two older names.
- **One exception:** `ANATOMY_XAI_KEY` (owner decision 2026-12-20) is a separate key that any visitor may spend, on the `/anatomy` tours only (written and spoken narration and the free voice guide). The gate holds it apart and only `api/_lib/anatomy/` reads it. Limits and lanes: [anatomy.md](../anatomy.md).
- **Hero clips** also check `hostXaiAllowed(userId)` before any render or limit, so an outside account gets the turntable fallback with a sentence saying clips are in internal testing.

What an outside caller sees is exactly the no-key behaviour each feature already had: `GET /api/v1/models/hero-clip` answers `available: false`, `/api/tts/catalog` lists Grok as unavailable with "Save your own xAI key under Provider keys at /dashboard/account" (a caller who has saved one gets the lane on their own key), chat falls to the next rung, and the image steps answer their `503` unavailable. First checked 2026-12-19 by booting `server/index.mjs` with the key set and calling those routes signed out; the test log is [grok-internal-testing.md](grok-internal-testing.md).

### Internal live check, 2026-12-19

One real call per lane through the repo's own server modules (not the HTTP routes), with the key loaded from a mode-600 file outside the repo:

| Lane | Module | Result |
|---|---|---|
| Video (hero clips, Video node, `render_model_video`) | `api/_lib/xai-video.js` with `renderFirstFrame` | `grok-imagine-video-1.5-lite`, 4 s clip done in 23 s; H.264 736x400, 24 fps, 97 frames; a steady 360 degree turntable that keeps the model; $0.08 by the price table |
| Speech with timestamps (exact lip sync) | `api/_lib/xai-tts.js` | 25 characters gave 25 timings and 2.23 s of MP3 in 1.1 s; $0.000375 |
| Image generate | `api/_lib/xai-image.js` | 1024x1024 PNG in 11 s |
| Image edit | `api/_lib/xai-image.js` | 1280x720 PNG in 10.5 s; $0.07 per edit |
| Turnaround views (side view instruction) | `api/_mcp3d/text-to-image.js` instruction through `editXaiImage` | A round subject (toy rocket) comes back right. A long one (low-poly fox, front view) loses its body and tail: "Same camera distance and framing" keeps the front view's width. These views feed the protected TRELLIS lane, so the fix waits for the owner |
| Materials by prompt | `api/_lib/material-graph-llm.js` | `grok-4.3`, a 10-node graph for "rusty iron with orange flakes" in 18.7 s, no repair pass |
| Model critique | `api/_lib/model-critique.js` | Grok critic, verdict "clean" on all six views of the fox in 109 s (most of it rendering) |
| Chat | `api/_lib/llm.js` Grok rung | `grok-4.7`, a correct one-sentence answer in 2.3 s |
| X search | `api/_lib/x-search.js` xAI rung | 5 posts for the $THREE mint in 28 s |

## Report

```
npm run grok:usage                 # local DATABASE_URL
npm run grok:usage -- --prod-env   # reads the old Cloud Run service; not usable since 2026-12-10, see below
npm run grok:usage -- --reconcile  # also compare 30 day ledger spend to xAI's billing usage
```

The report shows spend by lane and model for 24 hours, 7 days and 30 days, the prompt-cache hit rate (per text row and per window), remaining credit, burn rate, runway and expiry. `--reconcile` needs `XAI_MANAGEMENT_KEY` and `XAI_TEAM_ID`. `--prod-env` still reads the Google Cloud service that closed on 2026-12-10 ([oracle-production.md](oracle-production.md)), so for production numbers run it without that flag and with `DATABASE_URL` and the `XAI_*` variables in the environment. Exit codes: 0 ok, 1 warn or reconcile drift, 2 fail.

## Prompt caching

xAI caches a prompt prefix automatically and bills cached input at a quarter of the fresh rate ($0.50 vs $2 per 1M tokens on grok-4.7). The cache lives on one inference server, so a conversation only hits it if its follow-up turns reach the same server. Every platform call to `api.x.ai` therefore sends an `x-grok-conv-id` header built by `api/_lib/xai-conv-id.js`: a SHA-256 of the stable prefix (call kind plus agent id or system prompt), never the raw text. Calls that share a prefix land on the same server; different agents and tasks spread across the fleet. The header is only added for the `api.x.ai` host.

| Call site | Prefix the id is derived from |
|---|---|
| `api/chat.js` (main loop and follow-up pass) | agent id and first history message |
| `api/_lib/llm.js` (`llmComplete`) | task name and system prompt |
| `api/_lib/llm-tool-chain.js` | system message and first user message |
| `api/_lib/wallet-intents.js`, `api/agents/solana-intent.js` | intent task and system prompt |
| `api/widgets/[id]/[action].js`, `api/marketplace/[action].js` | system prompt and first message |

To keep hits high, put the stable part (persona, tool list, instructions) first and never edit earlier messages in a conversation. Whether it works shows in `npm run grok:usage` as `cache N%`.

## Configuration (names only)

| Variable | Purpose |
|---|---|
| `XAI_CREDIT_GRANT_USD` | total grant in USD |
| `XAI_CREDIT_ISSUED_AT` | ISO date the grant was issued (expiry is six months later) |
| `XAI_CREDIT_SECOND_TRANCHE_AT` | ISO date the second tranche was released |
| `XAI_DAILY_SPEND_CAP_USD` | 24 hour spend that turns the check to fail |
| `XAI_MANAGEMENT_KEY`, `XAI_TEAM_ID` | xAI management API credentials for `--reconcile` |

The grant amount and dates belong only in the app environment on the production server, set with [deploy/oracle/set-env.sh](../../deploy/oracle/set-env.sh). They never land in git, `.env.example` or docs.

## Health check

`/api/healthz` carries an advisory `xai_credit` subsystem from `api/_lib/xai-credit-health.js`. It shows only a status and day counts, never the grant amount.

| Status | Condition |
|---|---|
| fail | 24 hour spend over `XAI_DAILY_SPEND_CAP_USD`, or the grant is spent |
| warn | runway under 14 days and before expiry; or 30 days or fewer to expiry with more than 40% unspent; or expired with credit left |
| unknown | grant env vars unset, or the ledger is unreadable |

Thresholds are the constants at the top of `xai-credit-health.js` (`RUNWAY_WARN_DAYS`, `WASTE_WARN_DAYS`, `WASTE_WARN_UNSPENT`, `BURN_WINDOW_DAYS`). Burn rate is the average over the last 7 days.

## Proof without production

`node scripts/xai-usage-live-check.mjs` applies the migration stream to a throwaway Postgres, records calls through the real recorder and prints the report and healthz subsystem.
