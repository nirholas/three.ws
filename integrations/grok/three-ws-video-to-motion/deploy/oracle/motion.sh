#!/usr/bin/env bash
#
# Run three.ws Video to Motion (motion.three.ws) on the three.ws Oracle server, next
# to the site. Modeled on three.ws deploy/oracle/usd-export.sh. Run ON the server as root:
#
#   sudo bash /opt/three-ws/motion.sh up <commit>   build <commit>, swap to it, roll back if unhealthy
#   sudo bash /opt/three-ws/motion.sh status        containers, health, readiness, queue
#   sudo bash /opt/three-ws/motion.sh logs [lines]
#   sudo bash /opt/three-ws/motion.sh rollback      start the previously running images again
#   sudo bash /opt/three-ws/motion.sh drain         stop taking jobs: cancel everything queued
#   sudo bash /opt/three-ws/motion.sh down          stop both containers (data is kept)
#
# Containers (and nothing else is touched; the site's own containers, app, cloudflared,
# multiplayer and usd-export, are left alone):
#   motion-api     on the shared "three-ws" network so cloudflared reaches http://motion-api:8080
#   motion-worker  --network none: it never talks to anything; it reads and writes the shared volume
#
# Limits keep three.ws fast on the 2-OCPU / 16 GB host: worker 1 CPU / 2.5 GB, API 0.5 CPU / 512 MB
# (MOTION_WORKER_CPUS, MOTION_WORKER_MEMORY, MOTION_API_CPUS, MOTION_API_MEMORY).
#
# Files (mode 600, never committed):
#   ${DIR}/motion.env     V2M_* settings (see docs/RUNBOOK.md); created with safe defaults on first run
#   ${DIR}/data/          SQLite queue, inputs (deleted as jobs end) and results (deleted after 24 h)
#   ${DIR}/data/api-keys.json   optional API keys (sha256 of each key; see RUNBOOK "Rotate keys")
#
# Releases: each commit is fetched into ${DIR}/releases/<commit> (sparse, blobless) and built
# into images tagged with the commit; the last KEEP_RELEASES are kept for rollback.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
DIR="${ROOT}/motion"
REPO="${MOTION_REPO:-https://github.com/nirholas/three-ws-video-to-motion}"
NET="three-ws"
API="motion-api"
WORKER="motion-worker"
KEEP="${KEEP_RELEASES:-3}"

log() { printf '[motion] %s\n' "$*"; }
die() { printf '[motion] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

ensure_env() {
  install -d -m 0700 "${DIR}" "${DIR}/releases"
  install -d -m 0700 -o 10001 -g 10001 "${DIR}/data"
  if [[ ! -s "${DIR}/motion.env" ]]; then
    cat > "${DIR}/motion.env" <<EOF
V2M_PUBLIC_URL=https://motion.three.ws
V2M_ALLOWED_HOSTS=motion.three.ws
V2M_TRUST_PROXY=1
V2M_QUEUE_CAP=20
V2M_WORKERS=1
V2M_MODEL=heavy
V2M_RESULT_TTL_HOURS=24
V2M_FREE_JOBS_PER_HOUR=10
V2M_IP_JOBS_PER_HOUR=120
V2M_API_KEYS_FILE=/data/api-keys.json
V2M_WORKER_MEM_MB=2048
EOF
    chmod 600 "${DIR}/motion.env"
    log "wrote default ${DIR}/motion.env"
  fi
}

start_api() {
  docker rm -f "${API}" >/dev/null 2>&1 || true
  docker run -d --name "${API}" --network "${NET}" --restart unless-stopped --init \
    --cpus "${MOTION_API_CPUS:-0.5}" --memory "${MOTION_API_MEMORY:-512m}" --pids-limit 128 \
    --read-only --tmpfs /tmp:size=64m --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/motion.env" -v "${DIR}/data":/data \
    "$1" >/dev/null
}

start_worker() {
  docker rm -f "${WORKER}" >/dev/null 2>&1 || true
  # /ready trusts this file's age; remove the old worker's so only the new one can make the API ready.
  rm -f "${DIR}/data/worker.alive"
  docker run -d --name "${WORKER}" --network none --restart unless-stopped --init \
    --cpus "${MOTION_WORKER_CPUS:-1.0}" --memory "${MOTION_WORKER_MEMORY:-2560m}" --pids-limit 256 \
    --read-only --tmpfs /tmp:size=64m --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/motion.env" -v "${DIR}/data":/data \
    "$1" >/dev/null
}

# Health: the API answers /health, the worker loop has checked in (/ready), and the MCP
# endpoint completes an initialize handshake the way the directory inspector does.
probe() {
  docker exec -i "${API}" python - <<'PY'
import json, sys, time, urllib.request
base = "http://127.0.0.1:8080"
deadline = time.time() + 120
while True:
    try:
        if json.load(urllib.request.urlopen(base + "/health", timeout=5))["ok"]:
            ready = json.load(urllib.request.urlopen(base + "/ready", timeout=5))
            if ready["ready"]:
                break
    except Exception:
        pass
    if time.time() > deadline:
        sys.exit("not healthy and ready within 120 s")
    time.sleep(3)
body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
    "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "deploy-probe", "version": "1"}}}).encode()
req = urllib.request.Request(base + "/mcp", data=body, method="POST", headers={
    "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18", "Host": "motion.three.ws"})
t = time.time()
r = urllib.request.urlopen(req, timeout=5)
text = r.read().decode()
if "three-ws-video-to-motion" not in text:
    sys.exit("MCP initialize did not return the server info")
print("[motion] healthy, ready, MCP initialize in %.0f ms" % (1000 * (time.time() - t)))
PY
  # and neither container is crash-looping
  sleep 15
  local c
  for c in "${API}" "${WORKER}"; do
    [[ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "${c}")" == "true 0" ]] || { log "${c} is restarting"; return 1; }
  done
}

# Fetch <commit> into releases/<commit>. Docker copies host file modes into the images and both
# containers run as uid 10001, so the tree must be world-readable inside the release (the releases
# folder itself stays 0700, so nothing becomes readable to other host users).
fetch_release() {
  local commit="$1" rel="${DIR}/releases/$1"
  (
    umask 022
    if [[ ! -d "${rel}/.git" ]]; then
      rm -rf "${rel}"
      git init -q "${rel}"
      git -C "${rel}" remote add origin "${REPO}"
    fi
    git -C "${rel}" fetch -q --depth 1 --filter=blob:none origin "${commit}" || die "could not fetch ${commit} from ${REPO}"
    git -C "${rel}" checkout -q -f FETCH_HEAD
    # git only tracks the executable bit, so a release folder written by an older version of
    # this script keeps its 0600 files across a re-run: make them readable too.
    chmod -R go+rX,go-w "${rel}"
  )
  [[ "$(git -C "${rel}" rev-parse HEAD)" == "${commit}" ]] || die "checked out the wrong commit"
}

up() {
  local commit="${1:-}" rel api_img wk_img old_api old_wk
  [[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || die "give a full 40-character commit hash"
  ensure_env
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create "${NET}" >/dev/null
  rel="${DIR}/releases/${commit}"
  fetch_release "${commit}"
  api_img="three-ws-motion-api:${commit:0:12}"
  wk_img="three-ws-motion-worker:${commit:0:12}"
  log "building ${api_img} and ${wk_img} (the worker builds ffmpeg; first build takes several minutes)"
  docker build -q -f "${rel}/deploy/api.Dockerfile" -t "${api_img}" "${rel}" >/dev/null || die "API image build failed"
  docker build -q -f "${rel}/deploy/worker.Dockerfile" -t "${wk_img}" "${rel}" >/dev/null || die "worker image build failed"

  old_api="$(docker inspect -f '{{.Config.Image}}' "${API}" 2>/dev/null || true)"
  old_wk="$(docker inspect -f '{{.Config.Image}}' "${WORKER}" 2>/dev/null || true)"
  printf '%s\n%s\n' "${old_api}" "${old_wk}" > "${DIR}/previous"
  start_worker "${wk_img}"
  start_api "${api_img}"
  if ! probe; then
    docker logs --tail 40 "${API}" >&2 || true
    docker logs --tail 40 "${WORKER}" >&2 || true
    if [[ -n "${old_api}" && -n "${old_wk}" ]]; then
      log "rolling back to ${old_api} / ${old_wk}"
      start_worker "${old_wk}"
      start_api "${old_api}"
      probe || die "the previous release is not healthy either"
    else
      docker rm -f "${API}" "${WORKER}" >/dev/null 2>&1 || true
    fi
    die "${commit} did not pass its health check"
  fi
  printf '%s\n' "${commit}" > "${DIR}/current"
  prune
  log "live: ${commit} (worker $(docker inspect -f '{{.HostConfig.NanoCpus}}' "${WORKER}" | awk '{print $1/1e9}') CPU)"
}

prune() {
  local keep
  keep="$(ls -1t "${DIR}/releases" | head -n "${KEEP}")"
  for r in "${DIR}"/releases/*; do
    grep -qxF "$(basename "${r}")" <<<"${keep}" || { rm -rf "${r}"; log "pruned release $(basename "${r}")"; }
  done
  for img in $(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^three-ws-motion-(api|worker):'); do
    tag="${img##*:}"
    grep -q "^${tag}" <<<"${keep}" || docker rmi "${img}" >/dev/null 2>&1 || true
  done
}

rollback() {
  [[ -s "${DIR}/previous" ]] || die "no previous release recorded"
  local a w
  a="$(sed -n 1p "${DIR}/previous")"; w="$(sed -n 2p "${DIR}/previous")"
  [[ -n "${a}" && -n "${w}" ]] || die "no previous release recorded"
  start_worker "${w}"; start_api "${a}"; probe
  log "rolled back to ${a} / ${w}"
}

status() {
  for c in "${API}" "${WORKER}"; do
    running "${c}" && log "${c}: $(docker inspect -f '{{.Config.Image}} up since {{.State.StartedAt}}' "${c}")" || log "${c}: not running"
  done
  [[ -s "${DIR}/current" ]] && log "current commit: $(cat "${DIR}/current")"
  running "${API}" && probe
  running "${API}" && docker exec "${API}" python -c "
import urllib.request; t = urllib.request.urlopen('http://127.0.0.1:8080/metrics', timeout=5).read().decode()
print('\n'.join(l for l in t.splitlines() if l.startswith('v2m_jobs{')))"
  log "disk: $(du -sh "${DIR}/data" | cut -f1) in ${DIR}/data"
}

drain() {
  running "${API}" || die "the API is not running"
  # request_cancel: waiting jobs are cancelled at once (their link is forgotten and their input deleted);
  # running ones stop at their next heartbeat.
  docker exec "${API}" python -c "
from v2m.service.store import ACTIVE, Store
s = Store('/data')
with s._conn() as c:
    ids = [r['id'] for r in c.execute('SELECT id FROM jobs WHERE status IN (%s)' % ','.join('?' * len(ACTIVE)), ACTIVE)]
for i in ids:
    s.request_cancel(i)
print('[motion] cancel requested for', len(ids), 'jobs')
s.sweep()"
}

main() {
  [[ "$(id -u)" -eq 0 ]] || die "run as root"
  cmd="${1:-}"; shift || true
  case "${cmd}" in
    up) up "$@" ;;
    status) status ;;
    logs) docker logs --tail "${1:-100}" "${API}"; docker logs --tail "${1:-100}" "${WORKER}" ;;
    rollback) rollback ;;
    drain) drain ;;
    down) docker rm -f "${API}" "${WORKER}" >/dev/null 2>&1 || true; log "stopped (data kept in ${DIR}/data)" ;;
    *) die "usage: motion.sh up <commit> | status | logs [lines] | rollback | drain | down" ;;
  esac
}

# Run only when executed, so tests can source the functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
