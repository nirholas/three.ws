# Runbook: motion.three.ws

Production runs on the three.ws Oracle server (`three-ws-amd`: 2 OCPU, 16 GB) next to the site, behind the
site's Cloudflare Tunnel. Two containers:

| Container | Image | Network | Limits | Job |
|---|---|---|---|---|
| `motion-api` | `three-ws-motion-api:<commit>` | `three-ws` (reached by cloudflared as `http://motion-api:8080`) | 0.5 CPU, 512 MB | MCP, downloads (SSRF-guarded), files, preview page |
| `motion-worker` | `three-ws-motion-worker:<commit>` | **none** | 1 CPU, 2.5 GB | pose capture, retargeting, loops |

They share `/opt/three-ws/motion/data` (SQLite queue, inputs, results). Settings: `/opt/three-ws/motion/motion.env`
(mode 600). Script: `deploy/oracle/motion.sh`, installed as `/opt/three-ws/motion.sh`.

## 0. Before any deploy

```bash
ssh ubuntu@<server> 'sudo docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"'
```
Leave the site's containers alone: `app`, `cloudflared`, `multiplayer`, `usd-export` (and `cad-forge` if present).
`motion.sh` only ever creates, replaces or removes `motion-api` and `motion-worker`. Check free disk
(`df -h /`): the first worker build needs about 2 GB (it compiles ffmpeg).

The repository must be reachable from the server: either public, or give the server a read-only deploy key and
set `MOTION_REPO=git@github.com:nirholas/three-ws-video-to-motion.git`. A bare mirror on the server also works and needs no GitHub access
from it: `git clone --bare` a bundle copied from your machine, set `uploadpack.allowFilter` and
`uploadpack.allowAnySHA1InWant` to `true` in it, and point `MOTION_REPO` at its path.

## 1. First deploy

```bash
# operator machine, once: route the hostname through the site's tunnel
CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh motion.three.ws http://motion-api:8080

# install the script and deploy a commit (systemd-run keeps it running if ssh drops)
ssh ubuntu@<server> 'sudo install -m 700 /dev/stdin /opt/three-ws/motion.sh' < deploy/oracle/motion.sh
ssh ubuntu@<server> "sudo systemd-run --unit=motion-deploy --collect --wait --pipe bash /opt/three-ws/motion.sh up $(git rev-parse HEAD)"
```
`up` builds both images while nothing changes, swaps the containers, waits for `/health`, `/ready` (the worker
has checked in) and a real MCP `initialize`, and puts the previous images back if any of that fails.

Cloudflare: do **not** put a bot challenge, Bot Fight Mode or "Under attack" mode in front of `motion.three.ws/mcp`.
Directory inspectors and agent platforms call it from servers; a challenge page breaks them. If the zone has Bot
Fight Mode on, add a WAF skip rule for `http.host eq "motion.three.ws"`.

Verify from outside:
```bash
curl -s https://motion.three.ws/health
curl -s https://motion.three.ws/ready
node tests/e2e/inspect-public.mjs https://motion.three.ws/mcp     # the grok-bot.directory inspector, unmodified
```

## 2. Deploy a new version / roll back

```bash
ssh ubuntu@<server> "sudo systemd-run --unit=motion-deploy --collect --wait --pipe bash /opt/three-ws/motion.sh up <commit>"
ssh ubuntu@<server> 'sudo bash /opt/three-ws/motion.sh rollback'      # previous images, no rebuild
```
The last three releases are kept (`KEEP_RELEASES`). Running jobs survive a deploy: the queue is on disk, a job
whose worker stopped is retried automatically (lease expiry, up to 3 attempts).

## 3. Logs and health

```bash
ssh ubuntu@<server> 'sudo bash /opt/three-ws/motion.sh status'     # images, health, readiness, queue counts, disk
ssh ubuntu@<server> 'sudo bash /opt/three-ws/motion.sh logs 200'
ssh ubuntu@<server> 'sudo docker exec motion-api python -c "import urllib.request;print(urllib.request.urlopen(\"http://127.0.0.1:8080/metrics\").read().decode())"'
```
Logs are JSON lines: `job_created`, `fetched`, `fetch_failed`, `job_start`, `job_end` (status, error code, seconds).
They contain no URLs, IPs or file contents.

Metrics (`/metrics`, Prometheus text): `v2m_jobs{status}`, `v2m_jobs_created_total{kind}`,
`v2m_jobs_finished_total{kind,status}`, `v2m_job_seconds_sum/count{kind}`, `v2m_fetch_failures_total{code}`,
`v2m_rejected_total{reason}`. `/metrics` answers only requests from inside the API container (the command above);
set `V2M_METRICS_PUBLIC=1` in `motion.env` to expose it, for example to a scraper on the same network.

## 4. Clear the queue

```bash
ssh ubuntu@<server> 'sudo bash /opt/three-ws/motion.sh drain'
```
Cancels every waiting job (and deletes their inputs), asks running jobs to stop at their next heartbeat, and runs
the retention sweep. To pause intake entirely, `down` stops both containers; data stays on disk and expires on the
next start.

Delete everything now (for example after an incident):
```bash
ssh ubuntu@<server> 'sudo bash /opt/three-ws/motion.sh down && sudo rm -rf /opt/three-ws/motion/data/{inbox,uploads,jobs,v2m.sqlite3*}'
```

## 5. Rotate keys

**Signing secret** (signs download, preview and upload links): delete it and restart; every existing link stops
working at once.
```bash
ssh ubuntu@<server> 'sudo rm /opt/three-ws/motion/data/signing.key && sudo docker restart motion-api'
```

**API keys** (optional higher limits). The file stores only SHA-256 hashes:
```bash
KEY="v2m_$(head -c 24 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=')"     # give this to the customer once
HASH="$(printf %s "$KEY" | sha256sum | cut -d' ' -f1)"
ssh ubuntu@<server> "sudo python3 - <<PY
import json, os
p = '/opt/three-ws/motion/data/api-keys.json'
keys = json.load(open(p)) if os.path.exists(p) else []
keys = [k for k in keys if k['id'] != 'customer-1']           # rotating: drop the old hash for this id
keys.append({'id': 'customer-1', 'sha256': '$HASH', 'jobs_per_hour': 120, 'label': 'who it is for'})
json.dump(keys, open(p, 'w'), indent=1); os.chmod(p, 0o600); os.chown(p, 10001, 10001)
PY
sudo docker restart motion-api"
```
Clients send it as `Authorization: Bearer <key>` or `X-API-Key: <key>`.

## 6. Tuning

`motion.env` (then `motion.sh up <same commit>` or `docker restart`). The full list is in `docs/configuration.md`;
the ones you are most likely to change:

| Variable | Default | Meaning |
|---|---|---|
| `V2M_WORKERS` | 1 | parallel captures (each needs ~1 CPU) |
| `V2M_QUEUE_CAP` | 20 | active jobs before new ones get "busy, retry in N s" |
| `V2M_FREE_JOBS_PER_HOUR` | 10 | per MCP session (or per IP without a session) |
| `V2M_IP_JOBS_PER_HOUR` | 120 | per-IP backstop (agent platforms share IPs) |
| `V2M_GLOBAL_JOBS_PER_HOUR` | 600 | whole service |
| `V2M_MAX_ACTIVE_PER_CLIENT` / `V2M_MAX_ACTIVE_PER_IP` | 3 / 10 | unfinished jobs per session / per IP (IPv6 /64) |
| `V2M_SESSIONS_PER_IP_PER_MIN` | 60 | new MCP sessions (`initialize` requests) per IP per minute; refusals log `new_session_refused` (`docker logs motion-api`) |
| `V2M_MODEL` | heavy | `lite`, `full` or `heavy` pose model for `quality: "best"`; `quality: "fast"` uses `full` (see [BUILD-NOTES.md](BUILD-NOTES.md#pose-benchmark)) |
| `V2M_RESULT_TTL_HOURS` | 24 | result retention (PRIVACY.md must change with it) |
| `V2M_JOB_TIMEOUT_S` | 900 | a job is killed after this |
| `MOTION_WORKER_CPUS` / `MOTION_WORKER_MEMORY` | 1.0 / 2560m | container caps (env for motion.sh) |

## 7. Incidents

| Symptom | Check | Fix |
|---|---|---|
| `/ready` says `worker` | `motion.sh logs` | `docker restart motion-worker`; a crash loop usually means a bad deploy: `rollback` |
| Jobs stuck in `queued` | worker running? `status` | restart worker; leases expire after 60 s and jobs are retried |
| `busy` answers all the time | queue counts in `status` | raise `V2M_WORKERS` only if the host has idle CPU; otherwise lower the free tier |
| Disk filling | `du -sh /opt/three-ws/motion/data/*` | results expire after 24 h; `drain` then check for stuck jobs |
| three.ws slow | `docker stats` | lower `MOTION_WORKER_CPUS` (e.g. 0.75) and redeploy |
