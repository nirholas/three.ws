# Uptime probe

A Cloudflare Worker on a cron trigger that checks `https://three.ws/` every 5 minutes from outside the production server. It exists because the app's own alerts run inside the app: when the whole site went down on 2026-12-12, nobody was told ([outage write-up](../../docs/ops/outage-2026-12-12.md)).

## What it does

- Each run fetches every URL in `TARGETS` with a fresh query string, so the Cloudflare cache cannot answer for a dead origin. Anything but a 200 is a failure. A failure is checked again after 20 seconds before it counts, so a short blip pages nobody.
- It keeps the last state in KV and sends a message when the site goes down, once an hour while it stays down, and when it comes back with how long it was down.
- The first run that has an alert channel sends a "watching" message, which proves delivery works.
- If no channel accepted a message, the next run tries again.
- It has no public URL (the `workers.dev` subdomain is off).

## Alert channels

| Channel | Bindings |
| --- | --- |
| Email (Resend, the platform's account) | `RESEND_API_KEY` and `ALERT_EMAILS` (comma-separated), optional `EMAIL_FROM` (default `three.ws <notifications@three.ws>`) |
| Telegram | `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALERTS_CHAT_ID` (a private ops chat) |

With neither configured the probe still runs and records state, but tells nobody.

## Deploy

```bash
CF_API_TOKEN=... CF_ACCOUNT_ID=... RESEND_API_KEY=... ALERT_EMAILS=ops@example.org \
  node workers/uptime-probe/deploy.mjs
```

The token needs Workers Scripts Edit and Workers KV Storage Edit on the account. The script creates the KV namespace if it is missing, uploads the Worker, sets the cron and turns off the public subdomain. Secrets left unset keep their stored value, so it is safe to re-run to change only one of them. You can also add a secret in the dashboard: Workers & Pages, `three-ws-uptime`, Settings, Variables and Secrets.

## Check it

- Dashboard: Workers & Pages, `three-ws-uptime`, Logs. Each run logs `{status, notice, detail}`.
- State: the `state` key in the `three-ws-uptime-state` KV namespace.
- Free plan: about 288 runs a day, well inside the Workers Free daily request limit. If another Worker on the same account uses up that limit, the probe stops running too.

Tests: [tests/uptime-probe.test.js](../../tests/uptime-probe.test.js).
