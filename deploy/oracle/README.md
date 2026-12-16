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
| [storage.sh](storage.sh) | your machine (OCI CLI) | Creates a private bucket and a key limited to it, gives the key to the server, checks the bucket with the app's own code, and restarts the app. Puts `app.env` back if the check fails. |
| [okx-bot.sh](okx-bot.sh) | the server, as root | Runs the OKX.AI marketplace chat bot in its own container, signs its wallet in, and resubmits the listing. |
| [cad-forge.sh](cad-forge.sh) | the server, as root | Runs the CAD Forge builder in its own container with no internet access, tests it with a real part, and connects the site to it. Needs the current `up.sh` and `set-env.sh` on the server. |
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

The first build takes about 20 minutes on 2 to 4 cores. A release that is already built switches in seconds, which is also how you roll back: run `up.sh` again with the previous commit.

## CAD Forge

`/cad` and the `cad_*` MCP tools need a builder. Put the three scripts on the server and start it:

```bash
for f in up.sh set-env.sh cad-forge.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
ssh ubuntu@<server> 'sudo bash /opt/three-ws/cad-forge.sh up'
```

The first build takes a few minutes, because the image tests its own sandbox. It uses up to 4 GB of memory and 1.5 cores (`CAD_FORGE_MEMORY`, `CAD_FORGE_CPUS`) and runs one build at a time (`CAD_FORGE_CONCURRENT`).

## Operating

| Task | Command (on the server) |
| --- | --- |
| What is running | `sudo docker ps` and `readlink /opt/three-ws/current` |
| App logs | `sudo docker logs --tail 100 app` |
| Tunnel logs | `sudo docker logs --tail 50 cloudflared` |
| Restart the app | `sudo docker restart app` |
| Change one variable | `sudo bash /opt/three-ws/set-env.sh NAME` (`--replace` to overwrite). `docker restart` alone keeps the old environment |
| Deploy or roll back | `sudo THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh` |
| Deploy with database migrations | `sudo BUILD_ONLY=1 THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh`, then `npm run db:status` and `db:migrate` from the release folder with the app env, then the deploy command |
| Disk use | `df -h /` and `sudo du -sh /opt/three-ws/releases/*` |

Both containers use `--restart unless-stopped` and Docker starts on boot, so a reboot needs no action.

## Notes

- Run only one origin per tunnel. Two connectors from two servers split traffic between them, and the app keeps some state in memory.
- A Cloudflare Worker in front of the site is limited to 100,000 requests a day on the Workers Free plan. Past that, Cloudflare answers visitors with error 1027. This took three.ws down on 2026-12-12, so do not route the whole site through a Free-plan Worker.
- The step-by-step guide for running your own copy is [docs/tutorials/self-host-on-oracle-and-cloudflare.md](../../docs/tutorials/self-host-on-oracle-and-cloudflare.md). The production runbook is [docs/ops/oracle-production.md](../../docs/ops/oracle-production.md).
