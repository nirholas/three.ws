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
```

| Piece | Detail |
| --- | --- |
| Instance | `three-ws-amd`, `VM.Standard.E5.Flex`, 2 OCPU / 16 GB, Ubuntu 24.04, 100 GB boot volume, 8 GB swap |
| Billing | Oracle Free Trial credit. When the trial ends this paid shape is stopped unless the account is upgraded to Pay As You Go (see Open items) |
| Inbound ports | Only ssh (22). No web ports: traffic arrives through the tunnel |
| App | Built from a pinned commit, the environment from `/opt/three-ws/app.env` (mode 600) |
| Tunnel token | `/opt/three-ws/tunnel.env` (mode 600) |
| Restarts | Both containers use `--restart unless-stopped`, and Docker starts on boot |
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
| Roll back | The same command with the previous commit. A release that is already built switches in seconds |
| Tunnel state | Cloudflare dashboard, Zero Trust, Networks, Tunnels, `three-ws-origin`: one healthy connector |

`up.sh` builds each commit in `/opt/three-ws/releases/<commit>` while the live release keeps serving, then switches the app container and rolls back by itself if the new release does not answer 200. The server was first started with an earlier version of the script, which built into `/opt/three-ws/src`. The first deploy with the new script builds a fresh release (about 20 minutes) and leaves `src` in place as the rollback target. Delete `src` once a newer release has served cleanly.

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
| Scheduled jobs | On Google Cloud, Cloud Scheduler called `/api/cron/scheduler-tick` every minute to run the crons in `vercel.json`. Nothing calls it now, so no cron runs | Decide which crons should run (several spend funds or post publicly), then add a host cron on the server that calls the tick with `CRON_SECRET` (see [cron-auth.md](cron-auth.md)) |
| Subsystems that lived on Google Cloud | The sniper worker, Cloud KMS wallet sealing, Cloud Run workers and GCS buckets went with the billing account. `/api/health` reports them down | Re-home each one deliberately. Credentials that existed only in Google Cloud need reissuing before their features return |
| External uptime monitoring | The alerting runs inside the app, so a full outage alerts nobody (it happened on 2026-12-12) | Add a probe that runs outside this server and alerts on non-200 from `https://three.ws/` |
| Server backups | The server holds only built code plus two env files, but rebuilding the environment by hand is slow | Keep `~/.three-ws.env` backed up (an encrypted copy exists, see the operator notes), and schedule an Oracle boot volume backup |
