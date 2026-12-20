# Configuration

Everything is set with environment variables (`deploy/oracle/motion.sh` keeps them in `motion.env`, mode 600).
Defaults are the production defaults.

## Both processes

| Variable | Default | Meaning |
|---|---|---|
| `V2M_DATA` | `data` | Shared data folder: SQLite queue, inbox, uploads, results, signing key |
| `V2M_RESULT_TTL_HOURS` | 24 | Results and job records are deleted this long after the job was created. `PRIVACY.md` must change with it |
| `V2M_SECRET` / `V2M_SECRET_FILE` | generated `DATA/signing.key` | HMAC key for download, preview and upload links (at least 32 bytes; the service refuses to start otherwise) |
| `V2M_MODELS` | `models` | Folder with `pose_landmarker_{lite,full,heavy}.task` |
| `V2M_SAMPLES` | `src/v2m/samples_data` | Folder with the bundled CC0 sample motions |

## API process (`python -m v2m.service.server`)

| Variable | Default | Meaning |
|---|---|---|
| `V2M_HOST`, `V2M_PORT` | 127.0.0.1, 8080 | Listen address (the image sets 0.0.0.0) |
| `V2M_PUBLIC_URL` | `http://127.0.0.1:8080` | Base of every link the service hands out |
| `V2M_ALLOWED_HOSTS` | (empty) | Host names accepted on `/mcp` (DNS-rebinding protection); set to `motion.three.ws` in production |
| `V2M_TRUST_PROXY` | 0 | 1 = take the client IP from `CF-Connecting-IP` (only behind Cloudflare; `X-Forwarded-For` is never trusted) |
| `V2M_MAX_CONNECTIONS` | 200 | Concurrent HTTP connections |
| `V2M_QUEUE_CAP` | 20 | Active jobs before new ones get "busy, retry in N s" |
| `V2M_FREE_JOBS_PER_HOUR` | 10 | Free tier, per MCP session (per IP when there is no session) |
| `V2M_IP_JOBS_PER_HOUR` | 120 | Per-IP backstop (agent platforms share IPs) |
| `V2M_GLOBAL_JOBS_PER_HOUR` | 600 | Whole service |
| `V2M_API_KEYS_FILE` | (none) | JSON list of `{"id", "sha256", "jobs_per_hour", "label"}`; see `RUNBOOK.md` §5 |
| `V2M_KEY_JOBS_PER_HOUR` | 120 | Limit for keys that do not set `jobs_per_hour` |
| `V2M_MAX_INPUT_MB` | 200 | Largest video fetched from a link |
| `V2M_MAX_UPLOAD_MB` | 95 | Largest video uploaded (Cloudflare Free/Pro refuse request bodies over 100 MB) |
| `V2M_MAX_AVATAR_MB` | 64 | Largest avatar GLB/VRM |
| `V2M_UPLOADS_PER_HOUR` | 20 | Upload URLs per client per hour |
| `V2M_MAX_OPEN_UPLOADS` | 20 | Upload URLs open at once, service-wide (also refused when free disk < file limit + 2 GB) |
| `V2M_UPLOAD_TTL_MINUTES` | 15 | Life of an upload URL (a finished upload then gets the same time again to be used) |
| `V2M_MAX_ACTIVE_PER_CLIENT` | 3 | Jobs waiting or running per MCP session (API keys are exempt) |
| `V2M_MAX_ACTIVE_PER_IP` | 10 | Jobs waiting or running per IP address, IPv6 counted per /64 (kept generous: platforms share IPs) |
| `V2M_SESSIONS_PER_IP_PER_MIN` | 60 | New MCP sessions (`initialize` requests) per IP per minute; a refusal is logged as `new_session_refused` with the client name and user agent, never the IP |
| `V2M_JOB_WAIT_S` | 25 | How long one `get_motion_job` call waits for its job to finish or change status (0 answers at once). Keep it well under MCP clients' tool timeouts (Grok: 60 s). At most 8 calls are held at once per IP |
| `V2M_MAX_SESSIONS` | 2000 | Open MCP sessions, service-wide |
| `V2M_SESSION_IDLE_S` | 600 | An idle MCP session is closed after this |
| `V2M_FETCH_TIMEOUT_S` | 120 | Total time for one download |
| `V2M_MAX_REDIRECTS` | 3 | Redirects followed (each one re-vetted) |
| `V2M_METRICS_PUBLIC` | 0 | 1 = serve `/metrics` to everyone, not only to the container itself |
| `V2M_FETCH_ALLOW_HOSTS` | (empty) | **Tests only.** `host:port` pairs the fetcher may reach over http/private addresses |

## Worker (`python -m v2m.service.worker`)

| Variable | Default | Meaning |
|---|---|---|
| `V2M_WORKERS` | 1 | Parallel captures (each needs about one CPU) |
| `V2M_MODEL` | heavy | Pose model for `quality: "best"` captures: `lite`, `full` or `heavy` (trade-offs in [BUILD-NOTES.md](BUILD-NOTES.md#pose-benchmark)). `quality: "fast"` always uses `full`. |
| `V2M_JOB_TIMEOUT_S` | 900 | A job is stopped after this |
| `V2M_WORKER_MEM_MB` | 2560 (production env: 2048) | Address-space limit of each job's child process; keep it below the container's memory cap |
| `V2M_FFMPEG`, `V2M_FFPROBE` | from `PATH` | ffmpeg binaries |

Container caps are set by Docker, not by these variables: `MOTION_WORKER_CPUS` / `MOTION_WORKER_MEMORY` and
`MOTION_API_CPUS` / `MOTION_API_MEMORY` for `motion.sh`, `V2M_WORKER_CPUS` / `V2M_WORKER_MEMORY` for compose.
