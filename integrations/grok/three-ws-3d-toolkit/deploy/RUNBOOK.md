# Runbook: remote 3D Toolkit on the Oracle VM

The hosted server lets Grok Bot and other remote MCP clients use the toolkit without installing anything. It runs as one Docker container on the existing three.ws Oracle VM, behind the site's Cloudflare Tunnel, at `https://3d-toolkit.three.ws/mcp`.

**Deploying needs the maintainer's VM and Cloudflare access.** The image has been built and run locally with the same hardening flags (see [docs/BUILD-NOTES.md](../docs/BUILD-NOTES.md#docker-image)); it has run on the production VM since 2026-12-19.

## What runs

| | |
|---|---|
| Image | built from this repo's `Dockerfile` (Node 22, headless Chromium, DejaVu fonts) |
| Container | `3d-toolkit` on its own `three-ws-3d` Docker network (not the site's), port 8080 (not published on the host). The tunnel container (`TOOLKIT_TUNNEL_CONTAINER`, default `cloudflared`) is connected to that network. |
| Egress | `DOCKER-USER` rules drop new connections from that network to private, loopback, link-local (cloud metadata) and CGNAT ranges. Chromium runs without its own sandbox in Docker, so this fence holds even if a renderer is compromised. iptables rules do not survive a reboot, so `up` installs `three-ws-3d-toolkit-egress.service`, which runs `3d-toolkit.sh rules` every time Docker starts. |
| Mode | `--remote`: https model URLs only, no file access, `screenshot_scene` and `audit_models` off |
| Public URL | `https://3d-toolkit.three.ws/mcp` (Streamable HTTP, stateless, JSON responses) |
| Health | `GET /health` → `{"status":"ok",...}`; Docker `HEALTHCHECK` uses it |
| Landing page | `GET /` with `Accept: text/html` (title, og tags, apple-touch-icon) for directory listings |
| Storage | nothing on disk. Models are fetched into memory, rendered, and dropped. Files that `optimize_model` and `convert_model` produce are kept in memory for 15 minutes and served at `/dl/<128-bit token>/<name>` (256 MB and 64 files in total, oldest dropped first; a restart forgets them). `/tmp` is a 1 GB tmpfs. |
| Secrets | none |

## Limits (from `REMOTE_LIMITS` in `src/config.ts`)

- Request body 1 MB; model download 100 MB; model plus resources 150 MB; decoded geometry 512 MB; texture pixels 256 M total.
- 120 s per tool call; 30 s per download; 5 redirects; renders at most 1024 px and 8 views.
- Rate limits: 120 points/min per bearer token or `Mcp-Session-Id`, 1,200/min per IP (shared agent platforms send many users from one IP). A metadata call costs 2, a render-type call 10. At most 16 requests in flight; past that, `503 Retry-After: 5`.
- Two pages render at once (`--concurrency 2`); renderer pages are reused for up to 50 jobs and closed after any error.

## First deploy

On the operator machine:

```bash
# 1. Copy the script to the server (same place as the other three.ws deploy scripts).
scp deploy/oracle/3d-toolkit.sh ubuntu@<oracle-vm>:/tmp/ && ssh ubuntu@<oracle-vm> 'sudo install -m 0755 /tmp/3d-toolkit.sh /opt/three-ws/3d-toolkit.sh'

# 2. Build and start it (pin a commit for reproducibility).
ssh ubuntu@<oracle-vm> 'sudo bash /opt/three-ws/3d-toolkit.sh up <commit-sha>'   # a full commit hash or a branch name

# 3. Give it its hostname on the site's tunnel (script from nirholas/three.ws).
CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh 3d-toolkit.three.ws http://3d-toolkit:8080
```

The repo must be public for step 2 (it clones over https), or set `TOOLKIT_REPO` to an authenticated URL or to a bare mirror on the server (`git clone --bare` of a bundle copied from your machine), which needs no GitHub access from the server.

## Check it

```bash
curl -s https://3d-toolkit.three.ws/health
curl -s -X POST https://3d-toolkit.three.ws/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
npx @modelcontextprotocol/inspector --cli https://3d-toolkit.three.ws/mcp --transport http --method tools/list
```

And a real call:

```bash
npx @modelcontextprotocol/inspector --cli https://3d-toolkit.three.ws/mcp --transport http \
  --method tools/call --tool-name inspect_model \
  --tool-arg model=https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Box/glTF-Binary/Box.glb
```

## Operate

| Task | Command (on the server) |
|---|---|
| Status + MCP self-test | `sudo bash /opt/three-ws/3d-toolkit.sh status` |
| Logs | `sudo bash /opt/three-ws/3d-toolkit.sh logs 300` |
| Update to a new commit | `sudo bash /opt/three-ws/3d-toolkit.sh up <sha>`. If the new container fails its checks, `up` starts the previous image again and exits non-zero. After a healthy start it keeps the new and previous images and removes older ones |
| Re-apply the egress rules | `sudo bash /opt/three-ws/3d-toolkit.sh rules` (the boot unit does this whenever Docker starts) |
| Roll back by hand | `sudo bash /opt/three-ws/3d-toolkit.sh up <previous-sha>` (the previous SHA is in `/opt/three-ws/3d-toolkit/deployed-commit` before you update; its image is kept) |
| Stop | `sudo bash /opt/three-ws/3d-toolkit.sh down` |
| Let screenshot_scene open a site | `TOOLKIT_ALLOW_HOSTS=demo.three.ws sudo -E bash /opt/three-ws/3d-toolkit.sh up <sha>` |

## Cost

The renderer is CPU-only (SwiftShader). A warm render of a typical model at 320–400 px takes well under a second of CPU; a cold renderer page (first call after start, or after 50 jobs) takes 2–10 s on an idle core. `optimize_model` renders 12 views and runs the pipeline: a few seconds for small models, up to a minute for 50 MB models. Memory: about 300 MB idle with Chromium warm; budget 1–2 GB under load. The 3 GB / 2 CPU container caps keep it from starving the site on the same VM.

## Security notes

Every outbound request (the model, its `.bin` and textures, and in screenshot mode every page subresource) goes through the SSRF guard, which resolves DNS once, refuses non-public addresses, and connects to the address it checked. The browser never touches the network directly. The container runs as a non-root user with a read-only root filesystem and no Linux capabilities; Chromium's own sandbox is off inside Docker (it needs user namespaces), so the container is the boundary. The full summary is in the README's [Security](../README.md#security) section; to report a problem, see [SECURITY.md](../SECURITY.md).

## Before submitting to grok-bot.directory

The directory checks (from `cursor/community-plugins` `inspectMcpServer`): POST `/mcp` answers directly (no redirect) within 5 s, `initialize` returns `serverInfo` with `name`, `title`, `version`, `websiteUrl` and `icons`, `tools/list` works without auth, and `/` serves HTML with a title, `og:site_name`, a description and an apple-touch-icon. The `status` command above checks the first three; check the landing page with `curl -H 'accept: text/html' https://3d-toolkit.three.ws/`.
