# Deploy runbook

For anyone running their own instance. The maintainers don't run a public one. To try the bot without an
X account, use the simulator instead: [`LIVE-TESTING.md`](LIVE-TESTING.md).

Target: one small Linux VM (2-4 vCPU, 4-8 GB RAM; 8 GB+ with the self-hosted 3D worker) with
Docker (for example an Oracle Cloud VM). Nothing here needs a GPU.

## 0. Before you start

- An X developer app with pay-per-use credits and its **app bearer token**.
- An **xAI API key** with Grok Imagine access.
- A 3D backend: `fal` (recommended: needs `FAL_KEY`), or `local` (free, CPU, ~4-5 min per model on
  4 shared vCPUs), or `meshy` (`MESHY_API_KEY`), or `threews` (three.ws Forge acting for each X
  user; needs the three.ws service lane deployed with its migration, a dedicated three.ws account
  listed in `FORGE_SERVICE_ACCOUNT_IDS`, and that account's API key as `THREEWS_API_KEY`; see
  three.ws `docs/3d-api.md`, "Acting for X users").

## 1. Create the bot account and its keys

On the VM (or wherever the secrets will live):

```bash
git clone https://github.com/nirholas/three-ws-forge-3d && cd three-ws-forge-3d
python3 -m venv .venv && .venv/bin/pip install . && .venv/bin/pip install --no-deps PyOpenGL==3.1.9
X_APP_BEARER='<app bearer>' .venv/bin/python scripts/provision_bot.py \
    --handle forge3dbot --name "Forge 3D" --env-file /etc/xchat-forge/bot.env
```

This calls `POST /2/bots` (the account gets the "Automated by @owner" label automatically),
opens DMs to everyone, generates and registers the bot's X Chat key, and writes
`X_ACCESS_TOKEN`, `X_BEARER_TOKEN`, `CHAT_BOT_USER_ID`, `CHAT_PRIVATE_KEYS_B64`,
`CHAT_SIGNING_KEY_VERSION` and `CHAT_FINGERPRINT` to the env file with mode 600.
**Back up the env file to your secret store**: losing the key blob means registering a new key
version (old messages to the bot become unreadable to it).

### Profile text

X's developer guidelines ask a bot to say in its bio that it is a bot and who runs it. Use:

- **Display name:** `Forge 3D` (50 characters max)
- **Bio (160 characters max):** `Automated bot by three.ws. DM a photo or describe anything and get a 3D model, a turntable video and a printable STL. Independent; not run by X or xAI.`

The Bots API (`POST /2/bots`, `PUT /2/bots/:id`, docs.x.com/xchat/bots) sets only the handle,
display name and DM permission, and a bot account has no login, so the bio can't be set yet. Until
X adds a field for it, the disclosure is carried by the "Automated by" label X puts on every bot
account, the bot's welcome message ("I'm an automated bot") and `/about`. Re-check the Bots API
before launch and set the bio if it can be set.

## 2. Fill in the rest of the env file

Add from `.env.example`: `XAI_API_KEY`, `FORGE_3D_BACKEND` (+ its key), `DAILY_SPEND_CAP_USD`,
`ADMIN_USER_ID` (your own numeric X id, for `/stats` and `/pause`), optionally
`ADMIN_ALERT_CONVERSATION_ID` and `PUBLIC_BASE_URL`. Check it:

```bash
set -a; . /etc/xchat-forge/bot.env; set +a
.venv/bin/python -m forge_bot.main --check-config
```

## 3. Start

```bash
sudo chmod 600 /etc/xchat-forge/bot.env
# with fal or meshy:
FORGE_ENV_FILE=/etc/xchat-forge/bot.env docker compose -f docker/compose.yaml up -d --build bot
# with the self-hosted 3D worker:
FORGE_ENV_FILE=/etc/xchat-forge/bot.env docker compose -f docker/compose.yaml --profile local3d up -d --build
```

The worker downloads ~1.9 GB of weights on first start (the health check allows 10 minutes).

Checks:

```bash
curl -fsS http://127.0.0.1:8080/healthz      # process up
curl -fsS http://127.0.0.1:8080/readyz       # loops ticking, 3D backend reachable
docker compose -f docker/compose.yaml logs -f bot | head
```

Then DM the bot from your own account: "hi", a photo, pick a style.

## 4. Optional: viewer links (`PUBLIC_BASE_URL`)

The bot listens on 127.0.0.1:8080. To enable expiring 3D/AR viewer links, put a TLS reverse proxy
in front (Caddy: `forge.example.com { reverse_proxy 127.0.0.1:8080 }`), then set
`PUBLIC_BASE_URL=https://forge.example.com` and restart. Only `/m/<token>`, `/m/<token>/file` and
`/static/` need to be public; keep `/readyz` internal if you prefer.

## Operations

| Task | How |
|---|---|
| Pause new work (queued jobs finish) | DM the bot `/pause` from `ADMIN_USER_ID`; `/resume` to undo |
| Today's spend, queue, refusals, timings | DM `/stats` |
| Change the daily cap | edit `DAILY_SPEND_CAP_USD`, `docker compose ... up -d bot` |
| Restart | `docker compose -f docker/compose.yaml restart bot` (jobs resume from their checkpoints) |
| Update | `git pull && docker compose -f docker/compose.yaml up -d --build` |
| Rotate the bot token | re-run `provision_bot.py` with the same handle (keeps the X Chat key) |
| Logs | JSON on stdout; Docker keeps 5 x 10 MB per container |
| Back up state | the `forge-data` volume holds the SQLite database (no message content) |

Spend alerts at 50/80/100% of the cap are logged (`spend_alert`) and DMed to
`ADMIN_ALERT_CONVERSATION_ID` when set. At 100% the bot answers new requests with "sold out for
today" until 00:00 UTC.
