#!/usr/bin/env bash
#
# Run the slicer (workers/slicer) on the server, next to the site. It is what
# "Print without a slicer" on /print and POST /api/print/slice need.
# Run ON the server as root:
#
#   sudo bash /opt/three-ws/slicer.sh up [commit]   build it, start it, connect the site
#   sudo bash /opt/three-ws/slicer.sh status        is it up, and does a real part slice?
#   sudo bash /opt/three-ws/slicer.sh logs [lines]
#   sudo bash /opt/three-ws/slicer.sh down          stop it (/print then offers slicer apps only)
#
# The container has no route to the internet, a read-only root, no secret but its
# own key, and sits on a network that only the site's container shares.
#
# `up` sets SLICER_URL and SLICER_KEY in app.env the first time, which restarts
# the site's container once (a few seconds).

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
DIR="${ROOT}/slicer"
SRC="${DIR}/src"
NAME="slicer"
NET="three-ws-slicer"
URL="http://${NAME}:8080"

log() { printf '[slicer] %s\n' "$*"; }
die() { printf '[slicer] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create --internal "${NET}" >/dev/null
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  docker run -d --name "${NAME}" --network "${NET}" --restart unless-stopped --init \
    --memory "${SLICER_MEMORY:-4g}" --cpus "${SLICER_CPUS:-2}" --pids-limit 256 \
    --read-only --tmpfs /tmp:size=1g,mode=1777 \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/worker.env" -e MAX_CONCURRENT="${SLICER_CONCURRENT:-1}" \
    "$1" >/dev/null
}

# A real 20 mm cube through the real slicer, from inside the container.
probe() {
  docker exec -i "${NAME}" python3 - <<'PY'
import json, os, struct, sys, time, urllib.error, urllib.request
deadline = time.time() + 60
while True:
    try:
        urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5).close()
        break
    except OSError:
        if time.time() > deadline:
            sys.exit("the slicer did not start in 60 s")
        time.sleep(1)
v = [(x, y, z) for x in (0, 20) for y in (0, 20) for z in (0, 20)]
quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
tris = [t for a, b, c, d in quads for t in ((a, b, c), (a, c, d))]
stl = bytes(80) + struct.pack("<I", len(tris))
stl += b"".join(struct.pack("<12fH", 0, 0, 0, *(n for i in t for n in v[i]), 0) for t in tris)
req = urllib.request.Request(
    "http://127.0.0.1:8080/slice?printer=ender-3&material=pla&supports=0", stl,
    {"content-type": "application/octet-stream", "authorization": "Bearer " + os.environ["API_KEY"]},
)
began = time.time()
try:
    res = urllib.request.urlopen(req, timeout=90)
except urllib.error.HTTPError as err:
    sys.exit("the test part did not slice: " + err.read().decode())
report = json.loads(res.headers["x-slice-report"])
if not (len(res.read()) > 10_000 and report["filament_g"] > 0):
    sys.exit("the test part did not slice: " + json.dumps(report))
print("[slicer] test part sliced in %.1f s" % (time.time() - began))
PY
}

connect_site() {
  running app || { log "the site's container is not running; up.sh connects it when it starts"; return 0; }
  docker network connect "${NET}" app 2>/dev/null || true
  docker exec app node -e "fetch('${URL}/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    || die "the site cannot reach ${URL}"
  log "the site reaches the slicer"
}

up() {
  local ref="${1:-main}" commit image
  [[ "$(uname -m)" == "x86_64" ]] || die "the slicer image is for x86-64 only"
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  [[ -f "${ROOT}/set-env.sh" ]] || die "${ROOT}/set-env.sh is missing: copy it from deploy/oracle"
  grep -q "${NET}" "${ROOT}/up.sh" 2>/dev/null \
    || die "${ROOT}/up.sh is older than this script and would disconnect the slicer on the next deploy: copy deploy/oracle/up.sh first"
  install -d -m 0700 "${DIR}"
  if [[ ! -d "${SRC}/.git" ]]; then
    git init -q "${SRC}"
    git -C "${SRC}" remote add origin "${REPO}"
    git -C "${SRC}" config remote.origin.promisor true
    git -C "${SRC}" config remote.origin.partialclonefilter blob:none
  fi
  git -C "${SRC}" sparse-checkout set --no-cone /workers/slicer/
  git -C "${SRC}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${SRC}" checkout -q -f FETCH_HEAD
  commit="$(git -C "${SRC}" rev-parse HEAD)"
  image="${NAME}:${commit:0:12}"
  # The image slices a part for every printer while it builds, so a broken
  # profile stops here and the running slicer stays as it was.
  log "building ${image}"
  docker build -q -t "${image}" "${SRC}/workers/slicer" >/dev/null

  [[ -s "${DIR}/worker.env" ]] || printf 'API_KEY=%s\n' "$(head -c 48 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')" > "${DIR}/worker.env"
  start "${image}"
  probe

  local key
  key="$(sed -n 's/^API_KEY=//p' "${DIR}/worker.env")"
  if ! grep -qxF "SLICER_KEY=${key}" "${ROOT}/app.env" || ! grep -qxF "SLICER_URL=${URL}" "${ROOT}/app.env"; then
    log "pointing the site at the slicer (restarts the site's container once)"
    printf '%s\n' "${key}" | bash "${ROOT}/set-env.sh" SLICER_KEY --replace --no-restart
    printf '%s\n' "${URL}" | bash "${ROOT}/set-env.sh" SLICER_URL --replace
  fi
  connect_site
  log "started ${image}"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  status) running "${NAME}" || die "not running: slicer.sh up"; probe; connect_site ;;
  logs) docker logs --tail "${1:-100}" "${NAME}" ;;
  down) docker rm -f "${NAME}" >/dev/null && log "stopped" ;;
  *) die "usage: slicer.sh up [commit] | status | logs [lines] | down" ;;
esac
