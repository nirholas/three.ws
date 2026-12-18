#!/usr/bin/env bash
#
# Run the OpenUSD export worker (workers/usd-export) on the server, next to the
# site. It is what POST /api/forge/export-usd and the export_openusd MCP tool need.
# Run ON the server as root:
#
#   sudo bash /opt/three-ws/usd-export.sh up [commit]   build it, start it, connect the site
#   sudo bash /opt/three-ws/usd-export.sh status        is it up, and can the site reach it?
#   sudo bash /opt/three-ws/usd-export.sh logs [lines]
#   sudo bash /opt/three-ws/usd-export.sh down          stop it (exports then answer 503)
#
# Finished packages are kept on this server in ${ROOT}/usd-export/files and served
# by the worker itself at https://usd.three.ws/files/<job>/<file>: a hostname on
# the site's Cloudflare Tunnel, made once from the operator machine with
#   bash deploy/oracle/tunnel-route.sh usd.three.ws http://usd-export:8080
# Jobs are content addressed, so the same model exported twice is served from disk.
#
# The worker downloads the model it converts (public https only, checked against
# private addresses inside the worker), so unlike the CAD Forge builder it keeps
# internet access. It holds no secret but its own key.
#
# `up` sets GCP_USD_EXPORT_URL and USD_EXPORT_KEY in app.env the first time,
# which restarts the site's container once (a few seconds). The GCP_ name is
# historical: it is the address of the worker, wherever it runs.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
DIR="${ROOT}/usd-export"
SRC="${DIR}/src"
NAME="usd-export"
NET="three-ws"
URL="http://${NAME}:8080"
PUBLIC_FILES_BASE="${USD_EXPORT_PUBLIC_BASE:-https://usd.three.ws/files}"

log() { printf '[usd-export] %s\n' "$*"; }
die() { printf '[usd-export] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create "${NET}" >/dev/null
  install -d -m 0755 "${DIR}/files"
  install -d -m 1777 "${DIR}/work"
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  docker run -d --name "${NAME}" --network "${NET}" --restart unless-stopped --init \
    --memory "${USD_EXPORT_MEMORY:-4g}" --cpus "${USD_EXPORT_CPUS:-1.5}" --pids-limit 256 \
    --read-only -v "${DIR}/work":/tmp -v "${DIR}/files":/data \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/worker.env" \
    -e HOME=/tmp -e FILES_DIR=/data -e PUBLIC_FILES_BASE="${PUBLIC_FILES_BASE}" \
    -e MAX_CONCURRENT="${USD_EXPORT_CONCURRENT:-1}" \
    "$1" >/dev/null
}

# The worker answers /health, refuses a call without its key, and hides files
# that do not exist.
probe() {
  docker exec -i "${NAME}" python3 - <<'PY'
import json, sys, time, urllib.error, urllib.request
deadline = time.time() + 90
while True:
    try:
        health = json.load(urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5))
        if health["ok"]:
            break
    except OSError:
        pass
    if time.time() > deadline:
        sys.exit("the worker did not become ready in 90 s")
    time.sleep(2)
for path, want in (("/tasks/" + "0" * 40, 401), ("/files/" + "0" * 40 + "/asset.usd", 404)):
    try:
        urllib.request.urlopen("http://127.0.0.1:8080" + path, timeout=5)
        sys.exit(path + " answered 200")
    except urllib.error.HTTPError as e:
        if e.code != want:
            sys.exit("%s answered %d, not %d" % (path, e.code, want))
print("[usd-export] health check passes, OpenUSD %s" % health["openusd"])
PY
}

connect_site() {
  running app || { log "the site's container is not running; it reaches ${URL} once it starts"; return 0; }
  docker exec app node -e "fetch('${URL}/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    || die "the site cannot reach ${URL}"
  log "the site reaches the worker"
}

up() {
  local ref="${1:-main}" commit image old
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  [[ -f "${ROOT}/set-env.sh" ]] || die "${ROOT}/set-env.sh is missing: copy it from deploy/oracle"
  install -d -m 0700 "${DIR}"
  if [[ ! -d "${SRC}/.git" ]]; then
    git init -q "${SRC}"
    git -C "${SRC}" remote add origin "${REPO}"
    git -C "${SRC}" config remote.origin.promisor true
    git -C "${SRC}" config remote.origin.partialclonefilter blob:none
  fi
  git -C "${SRC}" sparse-checkout set --no-cone /workers/usd-export/
  git -C "${SRC}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${SRC}" checkout -q -f FETCH_HEAD
  commit="$(git -C "${SRC}" rev-parse HEAD)"
  image="${NAME}:${commit:0:12}"
  # The image runs its export tests while it builds, so a broken exporter stops here.
  log "building ${image}"
  docker build -q -t "${image}" "${SRC}/workers/usd-export" >/dev/null

  [[ -s "${DIR}/worker.env" ]] || printf 'API_KEY=%s\n' "$(head -c 48 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')" > "${DIR}/worker.env"
  old="$(docker inspect -f '{{.Config.Image}}' "${NAME}" 2>/dev/null || true)"
  start "${image}"
  if ! probe; then
    docker logs --tail 40 "${NAME}" >&2 || true
    if [[ -n "${old}" && "${old}" != "${image}" ]]; then
      log "rolling back to ${old}"
      start "${old}"
    fi
    die "${image} did not pass its health check"
  fi

  local key
  key="$(sed -n 's/^API_KEY=//p' "${DIR}/worker.env")"
  if ! grep -qxF "USD_EXPORT_KEY=${key}" "${ROOT}/app.env" || ! grep -qxF "GCP_USD_EXPORT_URL=${URL}" "${ROOT}/app.env"; then
    log "pointing the site at the worker (restarts the site's container once)"
    printf '%s\n' "${key}" | bash "${ROOT}/set-env.sh" USD_EXPORT_KEY --replace --no-restart
    printf '%s\n' "${URL}" | bash "${ROOT}/set-env.sh" GCP_USD_EXPORT_URL --replace
  fi
  connect_site
  log "started ${image}; files: $(du -sh "${DIR}/files" | cut -f1) in ${DIR}/files"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  status) running "${NAME}" || die "not running: usd-export.sh up"; probe; connect_site ;;
  logs) docker logs --tail "${1:-100}" "${NAME}" ;;
  down) docker rm -f "${NAME}" >/dev/null && log "stopped" ;;
  *) die "usage: usd-export.sh up [commit] | status | logs [lines] | down" ;;
esac
