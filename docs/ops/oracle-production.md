# three.ws production on Oracle Cloud and a Cloudflare Tunnel

**This is the current production record (since 2026-12-12).** It replaces [gcp-production.md](gcp-production.md), which describes the Google Cloud setup that ended when that billing account closed on 2026-12-10. The outage that led here is written up in [outage-2026-12-12.md](outage-2026-12-12.md).

The general, public version of this setup, for anyone running a copy, is the tutorial [docs/tutorials/self-host-on-oracle-and-cloudflare.md](../tutorials/self-host-on-oracle-and-cloudflare.md). The scripts are in [deploy/oracle/](../../deploy/oracle/README.md).

## What runs where

```
three.ws, www.three.ws (Cloudflare DNS: proxied CNAMEs to the tunnel)
   -> Cloudflare Tunnel "three-ws-origin" (ingress: http://app:8080)
   -> Oracle instance "three-ws-amd" (tenancy three-ws, region us-sanjose-1)
        Docker network "three-ws":
          cloudflared   cloudflare/cloudflared, outbound-only connector
          app           node:24 running server/index.mjs from /opt/three-ws, port 8080
          redis         Valkey, data in /opt/three-ws/redis/data (AOF), no published port
          redis-http    Upstash-compatible REST proxy in front of it, http://redis-http:80
          motion-api    motion.three.ws (Video to Motion MCP), http://motion-api:8080
        motion-worker   no network at all; shares /opt/three-ws/motion/data with motion-api
        Docker network "three-ws-3d" (its own, so a compromised renderer cannot reach the app):
          3d-toolkit    3d-toolkit.three.ws (3D Toolkit MCP, remote mode), http://3d-toolkit:8080
          cloudflared   also joined here so the tunnel reaches it
```

| Piece | Detail |
| --- | --- |
| Instance | `three-ws-amd`, `VM.Standard.E5.Flex`, 2 OCPU / 16 GB, Ubuntu 24.04, 100 GB boot volume, 8 GB swap |
| Billing | Oracle Free Trial credit. When the trial ends this paid shape is stopped unless the account is upgraded to Pay As You Go (see Open items) |
| Inbound ports | Only ssh (22). No web ports: traffic arrives through the tunnel |
| App | The release in `/opt/three-ws/current` (`releases/<commit>`), the environment from `/opt/three-ws/app.env` (mode 600). Live since 2026-12-21 06:47 UTC: `a1781f7d80`, on branch `fix/forge-region-answer`. It is the previous live line plus the forge fixes only, not main: main also held 37 commits from other work and the migration `20261220120000_club_tips_scan`, which were not approved for release. The same fixes are on main (`d9a2c2c43a`, `5b3e143ba5`, `8dead4f384`), so the next deploy from main keeps them. Rollback targets, still built: `5b3e143ba5`, then `3dc305ca31`. `releases/` is mode 700, so list it with `sudo` |
| Tunnel token | `/opt/three-ws/tunnel.env` (mode 600) |
| Side services | Live since 2026-12-19, each from its own repo and script, deployed from bare mirrors in `/opt/three-ws/git/` (the repos were private when they went live, and the server has no GitHub access): **Video to Motion** (`motion-api`, `motion-worker`; `/opt/three-ws/motion.sh`, data and `motion.env` in `/opt/three-ws/motion`; runbook in [nirholas/three-ws-video-to-motion](https://github.com/nirholas/three-ws-video-to-motion/blob/main/docs/RUNBOOK.md)) and the **3D Toolkit** (`3d-toolkit`; `/opt/three-ws/3d-toolkit.sh`, which rolls back to the previous image if a deploy fails its checks; egress rules re-applied at boot by `three-ws-3d-toolkit-egress.service`; runbook in [nirholas/three-ws-3d-toolkit](https://github.com/nirholas/three-ws-3d-toolkit/blob/main/deploy/RUNBOOK.md)). Their scripts only ever touch their own containers |
| Disk | 96 GB boot volume, 47% used (51 GB free) on 2026-12-19 after `/opt/three-ws/src` was deleted. Each site release in `releases/` is about 11 GB and `up.sh` builds the new one before it prunes, so a deploy needs about 11 GB free. Check `df -h /` before deploying |
| Restarts | Every container uses `--restart unless-stopped`, and Docker starts on boot |
| Edge Worker | `three-ws-edge` still exists in Cloudflare but has **no routes**. Its routes were removed on 2026-12-12 after it hit the Workers Free daily limit (see the outage write-up) |

## Access

From the operator machine (the Cloud Shell used to set this up):

| File | Holds |
| --- | --- |
| `~/.oci/config`, `~/.oci/oci_api_key.pem` | OCI CLI access to tenancy `three-ws` |
| `~/.oci-three-ws-ip`, `~/.oci-three-ws-instance-id` | The instance's public IP and id |
| `~/.ssh/oracle_three_ws` | ssh key for the `ubuntu` user |
| The Cloudflare credentials file named in the operator notes | Cloudflare API token and account id (tunnel token, Worker routes) |
| `~/.three-ws.env` | The app environment (source of `/opt/three-ws/app.env`) |

```bash
ssh -i ~/.ssh/oracle_three_ws ubuntu@"$(cat ~/.oci-three-ws-ip)"
```

## Day to day

| Task | Command |
| --- | --- |
| Is it up | `curl -s -o /dev/null -w '%{http_code}\n' https://three.ws/` (200). `/api/health` reports some subsystems down (see Open items) and is not the uptime signal right now |
| Containers | `sudo docker ps` on the server |
| App logs | `sudo docker logs --tail 100 app` |
| Restart the app | `sudo docker restart app` |
| Deploy a commit | Copy [deploy/oracle/up.sh](../../deploy/oracle/up.sh) to `/opt/three-ws/up.sh`, then `sudo THREE_WS_COMMIT=<full hash> bash /opt/three-ws/up.sh` |
| Deploy with migrations | `sudo BUILD_ONLY=1 THREE_WS_COMMIT=<full hash> bash /opt/three-ws/up.sh`, then from the release: `sudo docker run --rm --env-file /opt/three-ws/app.env -v /opt/three-ws/releases/<hash>:/app -w /app node:24 node scripts/apply-migrations.mjs` (dry run; add `--apply` to apply), then the deploy command |
| Try a release before switching | Build with `BUILD_ONLY=1`, then [deploy/oracle/staging.sh](../../deploy/oracle/staging.sh): `up <hash>` runs it as a test copy on a temporary `trycloudflare.com` URL, `rehearse <hash>` runs its pending migrations in a rolled-back transaction, `check <hash>` sweeps every page, `down` removes it. It shares the production database. Steps: [deploy/oracle/README.md](../../deploy/oracle/README.md#try-a-release-before-it-goes-live) |
| Roll back | The same command with the previous commit. A release that is already built switches in seconds |
| Tunnel state | Cloudflare dashboard, Zero Trust, Networks, Tunnels, `three-ws-origin`: one healthy connector |

`up.sh` builds each commit in `/opt/three-ws/releases/<commit>` while the live release keeps serving, then switches the app container and rolls back by itself if the new release does not answer 200. The server was first started with an earlier version of the script, which built into `/opt/three-ws/src`. The first deploy with the new script built a fresh release and left `src` in place as the rollback target; `src` was deleted on 2026-12-19 once newer releases had served for a week. `up-pinned-139d4f3b.sh` on the server is that old script and still builds into `src`: do not use it.

**Never run a second origin on the tunnel** (for example the old Cloud Shell setup) while the Oracle server is up. The tunnel splits traffic across connectors, and the app keeps state in memory.

## If the site is down

1. `curl -sI https://three.ws/` and read the Cloudflare error, if any:
   - **1033 / 530:** no tunnel connector. ssh in, `sudo docker ps`, `sudo docker start cloudflared`, or re-run `up.sh`.
   - **502:** the tunnel is up but the app is not answering. `sudo docker logs --tail 100 app`, then `sudo docker restart app`.
   - **1027 / 429:** a Worker route is back on the zone and over its daily limit. Remove the route (Workers & Pages, `three-ws-edge`, Settings, Domains & Routes).
2. If the instance itself is gone or stopped: `~/.oci-cli-venv/bin/oci compute instance list -c <tenancy ocid>`. A stopped paid instance usually means the trial credit ran out.
3. Last resort, while the Oracle server is down: the Cloud Shell fallback, `CF_API_TOKEN=... bash ~/.three-ws-up.sh` on the operator machine. Stop it again as soon as Oracle is back.

## Open items

| Item | Why it matters | What to do |
| --- | --- | --- |
| Trial credit expiry | The AMD instance is paid for by the 30-day Free Trial credit and stops when that ends | Upgrade the account to Pay As You Go and keep the $1 budget alert, or move to a free A1 instance first |
| Free A1 instance | The free Ampere allowance (4 OCPU / 24 GB) would make hosting cost nothing | `deploy/oracle/a1-retry.sh` from the operator machine; San Jose answered "Out of host capacity" at every size on 2026-12-12. When one launches, deploy there with `up.sh`, move the tunnel, then terminate `three-ws-amd` |
| Scheduled jobs | On Google Cloud, Cloud Scheduler called `/api/cron/scheduler-tick` every minute to run the crons in `vercel.json`. Nothing calls it now, so most crons do not run. Running since before 2026-12-19: the privacy and clean-up jobs ([privacy-crons.sh](../../deploy/oracle/privacy-crons.sh), `/etc/cron.d/three-ws-privacy`, log `/opt/three-ws/privacy-crons.log`, all succeeding apart from runs that overlapped an app restart) and the weekly GitHub Release ([release-cron.sh](../../deploy/oracle/release-cron.sh), `/etc/cron.d/three-ws-release`) | Decide which of the other crons should run (several spend funds or post publicly), then add a host cron on the server that calls the tick with `CRON_SECRET` (see [cron-auth.md](cron-auth.md)). Remove both scripts when the full tick is scheduled, which runs these jobs too |
| Subsystems that lived on Google Cloud | The sniper worker, Cloud KMS wallet sealing, Cloud Run workers and GCS buckets went with the billing account. `/api/health` reports them down. Back on this server since 2026-12-18: the multiplayer game server (`multiplayer.sh`, `wss://mp.three.ws`) and the OpenUSD export worker (`usd-export.sh`, `usd.three.ws`). Ready to run here: the CPU Forge editing workers (`cpu-workers.sh`, [forge-editing-tools.md](forge-editing-tools.md)) | Re-home each one deliberately. Credentials that existed only in Google Cloud need reissuing before their features return. The GPU model workers need a GPU host |
| Redis | Since 2026-12-19 the site and the game server use Redis on this server (`redis.sh`: Valkey plus an Upstash-compatible REST proxy), because hosted free tiers could not carry the load: measured at ~25 commands/s (~2M/day), two free Upstash databases (500k commands/month each) ran dry within a day each. All 1,834 keys were copied over on the switch, and the game server now persists bans, player data and builds. The last Upstash database's URL and token are kept in `/opt/three-ws/redis/previous.env` for `redis.sh rollback`. The biggest callers were also cut: the agent screen stream polls once per agent instead of once per viewer and slows to 3 s while the agent is dark, pump trade verdicts are remembered in process, and health reads of the RPC spend ledger are reused for a minute | Back up `/opt/three-ws/redis/data` with the boot volume. Watch memory in `redis.sh status` (cap 2 GB, least-recently-used keys are evicted past it) |
| External uptime monitoring | The alerting runs inside the app, so a full outage alerts nobody (it happened on 2026-12-12). Production also has no ops alert channel: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALERTS_CHAT_ID` and `OPS_ALERT_EMAILS` are all unset, so the app's own alerts only reach the dashboard | [workers/uptime-probe](../../workers/uptime-probe/README.md) is a Cloudflare Worker that checks `https://three.ws/` every 5 minutes and emails through Resend on down, hourly while down, and on recovery. Built and tested 2026-12-19, not yet deployed: deploy it with a Workers-capable Cloudflare token and set `ALERT_EMAILS`. Also set `OPS_ALERT_EMAILS` in `app.env` so the app's own alerts reach someone |
| Object storage | Working, checked 2026-12-19 with a list, write, read and delete from inside the app container. New files go to R2 bucket `chatty-storage` on the new Cloudflare account (`93da9105…`, free tier). Everything saved before the move (585,772 files, 602 GB: Forge 312 GB, user uploads 243 GB) stays in `chatty-storage` on the old account (`9b69258d…`), read through its public r2.dev domain (`STORAGE_LEGACY_PUBLIC_DOMAIN`) after the new bucket and the Oracle fallback bucket `three-ws-storage` miss. Owner decision 2026-12-19: leave the old files where they are, do not migrate them. The avatar and object libraries (1,238 files, 5.32 GB) were copied to the new bucket on 2026-12-19, but the library APIs still hand out the old r2.dev URLs | Never close the old Cloudflare account or turn off its bucket's public access: every pre-move avatar, model and upload would stop loading. Add a lifecycle rule on the new `chatty-storage` that deletes `captures/raw/` after 30 days (only the 7-day multipart abort rule exists) |
| Migrations | None pending as of 2026-12-19 21:12 UTC: `20261219120000_walk_control_nav_state`, `20261219152245_material_graphs` and `20261219160000_forge_workflow_runs` were rehearsed with `staging.sh rehearse` (the material graphs file runs its own transaction, so it was read by hand instead), applied from release `df0bb840ec`, and `apply-migrations.mjs --check` then reported every migration applied (including the four that were pending on 2026-12-14 and the Coinbase, credit-hold and safety-report ones) | Before each deploy that adds a file to `api/_lib/migrations/`: `staging.sh rehearse <hash>`, then the migration command above with `--apply`, then switch. A route whose table is missing answers 500 until its migration runs |
| Server backups | The server holds only built code plus two env files, but rebuilding the environment by hand is slow | Keep `~/.three-ws.env` backed up (an encrypted copy exists, see the operator notes), and schedule an Oracle boot volume backup |
