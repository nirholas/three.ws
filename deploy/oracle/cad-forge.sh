#!/usr/bin/env bash
#
# Run the CAD Forge builder (workers/cad-forge) on the server, next to the site.
# It is what /cad, POST /api/cad and the cad_* MCP tools need to build anything.
# Run ON the server as root:
#
#   sudo bash /opt/three-ws/cad-forge.sh up [commit]   build it, start it, connect the site
#   sudo bash /opt/three-ws/cad-forge.sh status        is it up, and does a real part build?
#   sudo bash /opt/three-ws/cad-forge.sh logs [lines]
#   sudo bash /opt/three-ws/cad-forge.sh down          stop it (/cad then says it is unavailable)
#
# The builder runs programs that strangers and language models wrote. On top of
# the sandbox inside it (workers/cad-forge/README.md, "Isolation"), the container
# has no route to the internet, a read-only root, no secret but its own key, and
# sits on a network that only the site's container shares.
#
# `up` sets GCP_CAD_FORGE_URL and CAD_FORGE_KEY in app.env the first time, which
# restarts the site's container once (a few seconds). The GCP_ name is historical:
# it is the address of the builder, wherever it runs.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
DIR="${ROOT}/cad-forge"
SRC="${DIR}/src"
NAME="cad-forge"
NET="three-ws-cad"
URL="http://${NAME}:8080"

log() { printf '[cad-forge] %s\n' "$*"; }
die() { printf '[cad-forge] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create --internal "${NET}" >/dev/null
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  # SETUID/SETGID/CHOWN: each build drops to its own user. KILL and DAC_OVERRIDE:
  # the parent stops that user's process and removes its folder.
  docker run -d --name "${NAME}" --network "${NET}" --restart unless-stopped --init \
    --memory "${CAD_FORGE_MEMORY:-4g}" --cpus "${CAD_FORGE_CPUS:-1.5}" --pids-limit 256 \
    --read-only --tmpfs /tmp:size=512m,mode=1777 \
    --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add KILL --cap-add SETGID --cap-add SETUID \
    --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/worker.env" -e MAX_CONCURRENT="${CAD_FORGE_CONCURRENT:-1}" \
    "$1" >/dev/null
}

# A real part through the real sandbox, from inside the container.
probe() {
  docker exec -i "${NAME}" python3 - <<'PY'
import json, os, sys, time, urllib.request
deadline = time.time() + 90
while True:
    try:
        health = json.load(urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5))
        if health["warm"]:
            break
    except OSError:
        pass
    if time.time() > deadline:
        sys.exit("the builder did not become ready in 90 s")
    time.sleep(2)
code = "from build123d import *\nresult = Box(40, 20, 5) - Cylinder(3, 5)\n"
req = urllib.request.Request(
    "http://127.0.0.1:8080/build",
    json.dumps({"code": code}).encode(),
    {"content-type": "application/json", "authorization": "Bearer " + os.environ["API_KEY"]},
)
out = json.load(urllib.request.urlopen(req, timeout=90))
if not (out["ok"] and out["seccomp"] and out["metrics"]["size_mm"] == [40.0, 20.0, 5.0]):
    sys.exit("the test part did not build: " + json.dumps(out.get("error")))
print("[cad-forge] test part built in %.1f s, sandbox on" % out["elapsed_s"])
PY
}

connect_site() {
  running app || { log "the site's container is not running; up.sh connects it when it starts"; return 0; }
  docker network connect "${NET}" app 2>/dev/null || true
  docker exec app node -e "fetch('${URL}/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    || die "the site cannot reach ${URL}"
  log "the site reaches the builder"
}

up() {
  local ref="${1:-main}" commit image
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  [[ -f "${ROOT}/set-env.sh" ]] || die "${ROOT}/set-env.sh is missing: copy it from deploy/oracle"
  grep -q "${NET}" "${ROOT}/up.sh" 2>/dev/null \
    || die "${ROOT}/up.sh is older than this script and would disconnect the builder on the next deploy: copy deploy/oracle/up.sh first"
  install -d -m 0700 "${DIR}"
  if [[ ! -d "${SRC}/.git" ]]; then
    git init -q "${SRC}"
    git -C "${SRC}" remote add origin "${REPO}"
    git -C "${SRC}" config remote.origin.promisor true
    git -C "${SRC}" config remote.origin.partialclonefilter blob:none
  fi
  git -C "${SRC}" sparse-checkout set --no-cone /workers/cad-forge/
  git -C "${SRC}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${SRC}" checkout -q -f FETCH_HEAD
  commit="$(git -C "${SRC}" rev-parse HEAD)"
  image="${NAME}:${commit:0:12}"
  # The image runs its own tests and escape attempts while it builds (about 5
  # minutes the first time), so a broken sandbox stops here.
  log "building ${image}"
  docker build -q -t "${image}" "${SRC}/workers/cad-forge" >/dev/null

  [[ -s "${DIR}/worker.env" ]] || printf 'API_KEY=%s\n' "$(head -c 48 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')" > "${DIR}/worker.env"
  start "${image}"
  probe

  local key
  key="$(sed -n 's/^API_KEY=//p' "${DIR}/worker.env")"
  if ! grep -qxF "CAD_FORGE_KEY=${key}" "${ROOT}/app.env" || ! grep -qxF "GCP_CAD_FORGE_URL=${URL}" "${ROOT}/app.env"; then
    log "pointing the site at the builder (restarts the site's container once)"
    printf '%s\n' "${key}" | bash "${ROOT}/set-env.sh" CAD_FORGE_KEY --replace --no-restart
    printf '%s\n' "${URL}" | bash "${ROOT}/set-env.sh" GCP_CAD_FORGE_URL --replace
  fi
  connect_site
  log "started ${image}"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  status) running "${NAME}" || die "not running: cad-forge.sh up"; probe; connect_site ;;
  logs) docker logs --tail "${1:-100}" "${NAME}" ;;
  down) docker rm -f "${NAME}" >/dev/null && log "stopped" ;;
  *) die "usage: cad-forge.sh up [commit] | status | logs [lines] | down" ;;
esac
