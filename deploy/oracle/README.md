# deploy/oracle/

Scripts that run three.ws on one Linux server (an Oracle Cloud instance in production) behind a Cloudflare Tunnel. The server opens no inbound web ports: `cloudflared` dials out to Cloudflare, and Cloudflare serves `three.ws` through that connection.

```
visitor -> Cloudflare edge (TLS, DNS, caching) -> tunnel -> cloudflared container -> app container (node server/index.mjs)
                                                             \______________ one server, Docker ______________/
```

| Script | Runs on | What it does |
| --- | --- | --- |
| [provision.sh](provision.sh) | the server, as root | Installs Docker, sets log rotation, adds swap, creates `/opt/three-ws`. Safe to re-run. |
| [up.sh](up.sh) | the server, as root | Builds a commit in `/opt/three-ws/releases/<commit>` while the current release keeps serving, switches the app container to it, rolls back if it does not answer HTTP 200, starts the tunnel connector, prunes old releases. |
| [set-env.sh](set-env.sh) | the server, as root | Sets one variable in `app.env` (typed at a hidden prompt, piped in, or generated, including a new EVM wallet), keeps a backup, and restarts the live release with it. |
| [privacy-crons.sh](privacy-crons.sh) | the server, as root | Schedules the eight jobs that delete expired data, screen public models and warn about reports close to their deadline. None of them spends funds or posts. Prints what it would do unless given `--install`. |
| [release-cron.sh](release-cron.sh) | the server, as root | Publishes the weekly "three.ws Week of …" GitHub Release on Mondays at 15:00 UTC by calling `/api/cron/github-release`. Needs `CRON_EXTRA=github-release` and `GITHUB_RELEASE_TOKEN` in app.env. Prints what it would do unless given `--install`. |
| [probe-cron.sh](probe-cron.sh) | the server, as root | Checks the Grok-facing MCP connectors every five minutes by calling `/api/cron/mcp-probe`, which fills `/api/status/mcp` and pages ops when one fails twice in a row. Install it before deploying a build that lists `mcp-probe` in `ESSENTIAL_CRONS`. Prints what it would do unless given `--install`. |
| [storage.sh](storage.sh) | your machine (OCI CLI) | Creates a private bucket and a key limited to it, gives the key to the server, checks the bucket with the app's own code, and restarts the app. Puts `app.env` back if the check fails. |
| [okx-bot.sh](okx-bot.sh) | the server, as root | Runs the OKX.AI marketplace chat bot in its own container, signs its wallet in, and resubmits the listing. |
| [cad-forge.sh](cad-forge.sh) | the server, as root | Runs the CAD Forge builder in its own container with no internet access, tests it with a real part, and connects the site to it. Needs the current `up.sh` and `set-env.sh` on the server. |
| [slicer.sh](slicer.sh) | the server, as root | Runs the slicer behind "Print without a slicer" in its own container with no internet access, tests it with a real part, and connects the site to it. Needs the current `up.sh` and `set-env.sh` on the server. |
| [multiplayer.sh](multiplayer.sh) | the server, as root | Runs the multiplayer game server (Colyseus) in its own container on the site's network, checks its health, and points the site at it. Rolls back to the previous image if the new one does not start. |
| [usd-export.sh](usd-export.sh) | the server, as root | Runs the OpenUSD export worker in its own container, keeps finished packages on the server's disk and serves them at `usd.three.ws`, and points the site at it. Rolls back to the previous image if the new one fails its health check. |
| [cpu-workers.sh](cpu-workers.sh) | the server, as root | Runs the six CPU-only Forge editing workers (remesh, stylize, segment, rembg, text2motion, texture-region) in their own containers, keeps their results on the server's disk and serves them at `<worker>.three.ws`, and gives each one its own key in `app.env`. Rolls back a worker whose new image fails its health check, and does not connect one whose public hostname is not routed. |
| [redis.sh](redis.sh) | the server, as root | Runs the site's Redis on the server: Valkey plus an Upstash-compatible REST proxy on the site's network, so the app and the game server keep using `UPSTASH_REDIS_REST_URL`/`_TOKEN` with no command quota. `switch --migrate` copies every key from the current Redis and points the site at it; `rollback` points it back. |
| [staging.sh](staging.sh) | the server, as root | Runs a built release as a test copy next to the live site, on a temporary `trycloudflare.com` URL, rehearses its pending migrations in a transaction that is rolled back, and sweeps its pages, so a release is tried before `up.sh` switches to it. `down` removes it. |
| (own repos) `motion.sh`, `3d-toolkit.sh` | the server, as root | The Video to Motion and 3D Toolkit MCP servers, which live in their own repos. See [Side services](#side-services-from-their-own-repos). |
| [tunnel-route.sh](tunnel-route.sh) | your machine (Cloudflare API token) | Gives a container its own public hostname on the site's tunnel: adds the ingress rule and a proxied CNAME. Safe to re-run; `--remove` undoes it. |
| [a1-retry.sh](a1-retry.sh) | your machine (OCI CLI) | Requests an Always Free Ampere A1 instance every few minutes until the region has capacity. |

## Quick start

```bash
# 1. Prepare the server (Ubuntu 22.04 or 24.04).
ssh ubuntu@<server> 'sudo bash -s' < deploy/oracle/provision.sh

# 2. Give it the app environment and the tunnel token (both stay mode 600 on the server).
ssh ubuntu@<server> 'sudo install -m 600 /dev/stdin /opt/three-ws/app.env' < my-app.env
printf 'TUNNEL_TOKEN=%s\n' "$(cat tunnel-token.txt)" | ssh ubuntu@<server> 'sudo install -m 600 /dev/stdin /opt/three-ws/tunnel.env'

# 3. Install the deploy script and run it for the commit you want live.
ssh ubuntu@<server> 'sudo install -m 700 /dev/stdin /opt/three-ws/up.sh' < deploy/oracle/up.sh
ssh ubuntu@<server> "sudo THREE_WS_COMMIT=$(git rev-parse HEAD) bash /opt/three-ws/up.sh"
```

The first build takes about 20 minutes on 2 to 4 cores. It starts with `npm run test:gate`, so a failing critical-path test, or a Cursor or Grok plugin that no longer matches what `/mcp/3d` serves, stops the release before anything is built or switched. A release that is already built switches in seconds, which is also how you roll back: run `up.sh` again with the previous commit.

## Try a release before it goes live

Build without switching, run the build as a test copy on a temporary URL, check it, and only then switch:

```bash
ssh ubuntu@<server> 'sudo install -m 700 /dev/stdin /opt/three-ws/staging.sh' < deploy/oracle/staging.sh
ssh ubuntu@<server> "sudo BUILD_ONLY=1 THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh"   # live site untouched
ssh ubuntu@<server> 'sudo bash /opt/three-ws/staging.sh up <commit>'         # prints https://<random>.trycloudflare.com
ssh ubuntu@<server> 'sudo bash /opt/three-ws/staging.sh rehearse <commit>'   # pending migrations, rolled back
ssh ubuntu@<server> 'sudo bash /opt/three-ws/staging.sh check <commit>'      # every page in data/pages.json
# click through the URL, apply the migrations, then switch and clean up:
ssh ubuntu@<server> "sudo THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh"
ssh ubuntu@<server> 'sudo bash /opt/three-ws/staging.sh down'
```

The test copy (`app-staging`, capped at 3 GB) runs the same release folder and `app.env` as the live app, so it is not a sandbox: it uses the production database, Redis and keys, and anything done on it is real. It starts no background work of its own. Its URL is a Cloudflare quick tunnel on a separate, throwaway tunnel, so it needs no API token and never touches the site's tunnel or DNS; the name changes each time the connector starts and can take a minute to resolve. The app still believes it is `https://three.ws`, so sign-in redirects may land on the live site. A fixed name such as `staging.three.ws` works with `tunnel-route.sh staging.three.ws http://app-staging:8080` and a Cloudflare token.

Several sessions can test at once: put `STAGING_TAG=<name>` in front of every `staging.sh` command for one copy (`sudo STAGING_TAG=fix-42 bash /opt/three-ws/staging.sh up <commit>`). Its containers are then `app-staging-<name>` and `cloudflared-staging-<name>` on the first free loopback port from 18081, so one session's `up` or `down` never removes another's copy.

`rehearse` runs every pending migration in filename order inside one transaction and always rolls back, with a 5 s lock wait and a 60 s limit per file, so it cannot hold the site up. A file that manages its own transaction or builds an index `CONCURRENTLY` is listed for review instead of run.

## CAD Forge

`/cad` and the `cad_*` MCP tools need a builder. Put the three scripts on the server and start it:

```bash
for f in up.sh set-env.sh cad-forge.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/cad-forge.sh up'
```

The first build takes a few minutes, because the image tests its own sandbox. It uses up to 4 GB of memory and 1.5 cores (`CAD_FORGE_MEMORY`, `CAD_FORGE_CPUS`) and runs one build at a time (`CAD_FORGE_CONCURRENT`).

## Slicer

"Print without a slicer" on `/print` needs the [slicer worker](../../workers/slicer/README.md). Without it the page offers slicer apps and the STL download only.

```bash
for f in up.sh set-env.sh slicer.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/slicer.sh up'
```

The first build downloads OrcaSlicer and slices a test part for every printer. The container may use up to 4 GB of memory and 2 cores (`SLICER_MEMORY`, `SLICER_CPUS`) and slices one plate at a time (`SLICER_CONCURRENT`).

## Multiplayer

The shared worlds (`/play`, `/walk`, `/agora`, `/irl`, Coin Wars, Living Stages, `/ar/studio` rooms) connect to the game server at `wss://mp.three.ws`. Route that hostname to the container once, then start it:

```bash
CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh mp.three.ws http://multiplayer:2567
for f in set-env.sh multiplayer.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/multiplayer.sh up'
```

It copies only the variables the game server reads from `app.env` on every `up`, so both sides sign with the same secret. It uses up to 4 GB of memory and 2 cores (`MULTIPLAYER_MEMORY`, `MULTIPLAYER_CPUS`). Rooms are kept in memory, so `up` drops players for the few seconds the container restarts; clients reconnect on their own. Builds and player data persist in Upstash when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set.

## Redis

The site and the game server speak the Upstash REST protocol. `redis.sh` runs that protocol on the server itself (Valkey behind `serverless-redis-http`), so there is no per-command quota to run out of:

```bash
for f in set-env.sh redis.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/redis.sh up && sudo bash /opt/three-ws/redis.sh switch --migrate'
ssh ubuntu@<server> 'sudo bash /opt/three-ws/multiplayer.sh up <commit>'   # the game server copies the new values
```

`switch` keeps the previous URL and token in `/opt/three-ws/redis/previous.env`; `redis.sh rollback` puts them back. Data is in `/opt/three-ws/redis/data` (append-only file, fsync every second); the password and REST token are generated on the first `up` and stay in `/opt/three-ws/redis` (mode 600). Memory is capped at 2 GB (`REDIS_MAXMEMORY`), past which the least recently used keys are evicted.

## OpenUSD export

`POST /api/forge/export-usd` and the `export_openusd` MCP tool need the export worker. It keeps finished packages in `/opt/three-ws/usd-export/files` and serves them itself, so route its hostname once, then start it:

```bash
CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh usd.three.ws http://usd-export:8080
for f in set-env.sh usd-export.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/usd-export.sh up'
```

The image runs the exporter's tests while it builds (a few minutes). It uses up to 4 GB of memory and 1.5 cores (`USD_EXPORT_MEMORY`, `USD_EXPORT_CPUS`) and runs one export at a time (`USD_EXPORT_CONCURRENT`). The worker has its own key (`USD_EXPORT_KEY` in `app.env`), not the key the Google Cloud workers shared, so setting it switches on nothing else.

## Forge editing workers (CPU)

Optimize (quad, low-poly, repair, every non-GLB format) and Game-Ready export, Stylize, Segment into parts, Background removal, Animate from text and the Magic Brush need the six CPU workers (the Magic Brush also needs `HF_TOKEN` in app.env for its inpaint). Route each hostname once, then start them:

```bash
for w in remesh stylize segment rembg text2motion texture-region; do
  CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh $w.three.ws http://forge-$w:8080
done
for f in set-env.sh cpu-workers.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/cpu-workers.sh up all'
```

Each image runs its worker's tests while it builds. Each worker uses up to 1.5 cores (`FORGE_WORKER_CPUS`), 4 GB (remesh) or 3 GB of memory, and runs one job at a time (`FORGE_WORKER_CONCURRENT`). Results live in `/opt/three-ws/forge-workers/<worker>/files` for 72 hours. Each worker's key is its own (`GCP_<WORKER>_KEY`), so setting it connects nothing else. Which tool needs which worker, and the GPU ones: [docs/ops/forge-editing-tools.md](../../docs/ops/forge-editing-tools.md).


## Side services from their own repos

Two public MCP servers run on the same server and tunnel, each built from its own repository. Their deploy scripts and runbooks live there, and each script only touches its own containers.

| Service | Public URL | Containers | Script and runbook |
| --- | --- | --- | --- |
| Video to Motion | `https://motion.three.ws/mcp` | `motion-api` (site network), `motion-worker` (no network) | [motion.sh](https://github.com/nirholas/three-ws-video-to-motion/blob/main/deploy/oracle/motion.sh), [RUNBOOK](https://github.com/nirholas/three-ws-video-to-motion/blob/main/docs/RUNBOOK.md) |
| 3D Toolkit (remote mode) | `https://3d-toolkit.three.ws/mcp` | `3d-toolkit` (own `three-ws-3d` network) | [3d-toolkit.sh](https://github.com/nirholas/three-ws-3d-toolkit/blob/main/deploy/oracle/3d-toolkit.sh), [RUNBOOK](https://github.com/nirholas/three-ws-3d-toolkit/blob/main/deploy/RUNBOOK.md) |

Both deploy from a bare mirror on the server, so the server needs no GitHub access. To ship a new commit, bundle the repo on your machine, fetch it into the mirror, then run the script with the full commit hash:

```bash
git -C <repo> bundle create /tmp/r.bundle main && scp /tmp/r.bundle ubuntu@<server>:/tmp/
ssh ubuntu@<server> 'sudo git -C /opt/three-ws/git/<repo>.git fetch /tmp/r.bundle +main:main'
ssh ubuntu@<server> "sudo systemd-run --unit=motion-deploy --collect --wait --pipe env MOTION_REPO=/opt/three-ws/git/three-ws-video-to-motion.git bash /opt/three-ws/motion.sh up <commit>"
ssh ubuntu@<server> "sudo systemd-run --unit=tk-deploy --collect --wait --pipe env TOOLKIT_REPO=/opt/three-ws/git/three-ws-3d-toolkit.git bash /opt/three-ws/3d-toolkit.sh up <commit>"
```

The hostnames were routed with `tunnel-route.sh` (`motion.three.ws -> http://motion-api:8080`, `3d-toolkit.three.ws -> http://3d-toolkit:8080`).

## Operating

| Task | Command (on the server) |
| --- | --- |
| What is running | `sudo docker ps` and `readlink /opt/three-ws/current` |
| App logs | `sudo docker logs --tail 100 app` |
| Tunnel logs | `sudo docker logs --tail 50 cloudflared` |
| Restart the app | `sudo docker restart app` |
| Change one variable | `sudo bash /opt/three-ws/set-env.sh NAME` (`--replace` to overwrite). `docker restart` alone keeps the old environment |
| Try a release first | `sudo bash /opt/three-ws/staging.sh up <commit>` after a `BUILD_ONLY=1` build; `status`, `rehearse`, `check`, `down` (see "Try a release before it goes live") |
| Deploy or roll back | `sudo THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh` |
| Deploy with database migrations | `sudo BUILD_ONLY=1 THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh`, then `npm run db:status` and `db:migrate` from the release folder with the app env, then the deploy command |
| Disk use | `df -h /` and `sudo du -sh /opt/three-ws/releases/*` |

Both containers use `--restart unless-stopped` and Docker starts on boot, so a reboot needs no action.

## Notes

- Run only one origin per tunnel. Two connectors from two servers split traffic between them, and the app keeps some state in memory. The test copy from `staging.sh` is not a second origin: its quick tunnel is a separate tunnel with its own hostname.
- A Cloudflare Worker in front of the site is limited to 100,000 requests a day on the Workers Free plan. Past that, Cloudflare answers visitors with error 1027. This took three.ws down on 2026-12-12, so do not route the whole site through a Free-plan Worker.
- The step-by-step guide for running your own copy is [docs/tutorials/self-host-on-oracle-and-cloudflare.md](../../docs/tutorials/self-host-on-oracle-and-cloudflare.md). The production runbook is [docs/ops/oracle-production.md](../../docs/ops/oracle-production.md).
