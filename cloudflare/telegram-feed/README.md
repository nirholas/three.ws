# three.ws Telegram feed (Cloudflare Worker)

Posts to the community Telegram channel ([t.me/three_ws](https://t.me/three_ws)) on
Cloudflare's free Workers plan, so the feed costs nothing on Google Cloud:

- **Commits:** every commit that lands on `main`, one message each, oldest first,
  with the branded `three.ws/api/commit-og` preview. Merges, lockfile bumps and
  dependency bumps are skipped.
- **Changelog:** every deployed `data/changelog.json` entry, as an
  `Update: <title>` message with a "shipped in N commits" footer. Read from
  `https://three.ws/changelog-recent.json`, so an entry is announced only after
  the deploy that ships it is live.

These are the same two Telegram lanes the Cloud Run crons `commit-feed-push` and
`changelog-push` ran until the essentials cron profile held them off on
2026-12-03. Selection, formatting and the run loop are shared code, so messages
are byte-identical:

- `api/_lib/commit-feed-core.js`: the commit lane
- `api/_lib/changelog-telegram-core.js`: the changelog lane

The X thread from `changelog-push` is not carried here.

## How it runs

- A cron trigger fires every 5 minutes and asks the one `TelegramFeed`
  Durable Object (SQLite-backed, free plan) to run a tick.
- The Durable Object holds each lane's state. Its storage is strongly consistent,
  and one object runs one tick at a time, so a message is never sent twice.
- Per tick: at most 15 commits and 8 changelog entries, 3.5 s apart, under
  Telegram's limit of about 20 messages a minute per chat. A backlog drains over
  the following ticks. Nothing older than 3 days is ever posted.
- State is written after every message, so a tick that dies part-way resumes at
  the next message.
- Each tick makes at most about 32 outbound requests, under the free plan's
  limit of 50.

`GET /health` returns the last posted sha, the size of the changelog posted-set
and the result of the last tick. Nothing can trigger a post over HTTP.

## Resuming where the old host stopped

`seed.json` records where each lane left off, read from the public channel by
`scripts/seed-from-channel.mjs`: the newest commit link the channel carries, and
every changelog title already announced. The Worker reads the seed only while
its Durable Object is empty, which is the first tick after the first deploy.
After that its own state wins and the seed is ignored.

Run only one host at a time. The Worker and the Cloud Run crons keep separate
state, so if both run, every message goes out twice. Keep `commit-feed-push` and
`changelog-push` out of `CRON_EXTRA` on the Cloud Run service while this Worker
is deployed.

## Deploy

```sh
cd cloudflare/telegram-feed
npm install
npx wrangler login                    # or export CLOUDFLARE_API_TOKEN

# The bot token the Cloud Run crons used. It lives on the three-ws-api service.
gcloud run services describe three-ws-api --region us-central1 --project three-ws \
  --format=json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const e=JSON.parse(s).spec.template.spec.containers[0].env||[];const v=e.find(x=>x.name==="TELEGRAM_BOT_TOKEN");if(!v)process.exit(1);if(v.value)process.stdout.write(v.value);else console.error("secret ref:",JSON.stringify(v.valueFrom))})' \
  | npx wrangler secret put TELEGRAM_BOT_TOKEN

npm run seed                          # refresh seed.json from the channel
npm run deploy
curl -s https://three-ws-telegram-feed.<account-subdomain>.workers.dev/health
```

If the token is a Secret Manager reference (the command prints `secret ref:`),
read it with `gcloud secrets versions access latest --secret <name> --project three-ws`
and pipe that into `wrangler secret put TELEGRAM_BOT_TOKEN`.

Optional: `npx wrangler secret put GITHUB_TOKEN` with a fine-grained token that has
no permissions (public repositories only). Cloudflare's egress addresses are
shared, and unauthenticated GitHub allows 60 requests an hour per address. A
tick that hits the limit is skipped and retried 5 minutes later, so the token
only makes the feed more punctual.

The bot must be an admin of `@three_ws` (it already is, since the Cloud Run crons
posted with it). To post somewhere else, change `TELEGRAM_CHAT_ID` in
`wrangler.jsonc`.

## Test

The lanes and the Worker's tick are covered from the repo root:

```sh
npx vitest run tests/telegram-feed-worker.test.js tests/commit-feed-push.test.js tests/changelog-push.test.js
```

Run a tick locally against the real channel (posts for real when a token is set):

```sh
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"
```

## Cost

Free plan limits that apply: 100,000 requests a day (this uses about 300), 10 ms
of CPU per invocation (waiting on Telegram and GitHub does not count), and the
free SQLite Durable Object allowance (a few hundred small writes a day).
