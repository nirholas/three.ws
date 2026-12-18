#!/usr/bin/env bash
#
# Run the multiplayer game server (multiplayer/, Colyseus) on the server, next to
# the site. It is what /play, /walk, /agora, /irl, Coin Wars, Living Stages and the
# /ar/studio shared rooms connect to. Run ON the server as root:
#
#   sudo bash /opt/three-ws/multiplayer.sh up [commit]   build it, start it, connect the site
#   sudo bash /opt/three-ws/multiplayer.sh status        is it up, and can the site reach it?
#   sudo bash /opt/three-ws/multiplayer.sh logs [lines]
#   sudo bash /opt/three-ws/multiplayer.sh down          stop it (the worlds go single-player)
#
# Browsers reach it at wss://mp.three.ws: a hostname on the same Cloudflare Tunnel
# as the site, routed to http://multiplayer:2567 on the `three-ws` Docker network.
# That route and its DNS record are made once from the operator machine with
# deploy/oracle/tunnel-route.sh. The pages name the address in their
# <meta name="game-server"> / <meta name="walk-server"> tags.
#
# The container gets only the variables the game server reads, copied from
# app.env on every `up`, so both sides always share the same signing secret.
# `up` sets MULTIPLAYER_INTERNAL_URL in app.env the first time, which restarts the
# site's container once (a few seconds).
#
# Rooms live in memory, so `up` and `down` drop everyone in a world for the few
# seconds the container takes to restart; clients reconnect on their own.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
DIR="${ROOT}/multiplayer"
SRC="${DIR}/src"
NAME="multiplayer"
NET="three-ws"
PORT=2567
URL="http://${NAME}:${PORT}"

# What the game server reads (multiplayer/src). Anything unset stays unset and the
# server logs which capability it is missing.
PASS_THROUGH=(
  MULTIPLAYER_SHARED_SECRET HOLDER_PASS_SECRET
  UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN KV_REST_API_URL KV_REST_API_TOKEN
  GAME_TOKEN_SECRET GAME_TOKEN_MINT GAME_TOKEN_TREASURY GAME_TOKEN_DECIMALS GAME_TOKEN_VERIFY_COMMITMENT
  REALM_TRANSFER_SECRET WAR_RESULT_SECRET WAR_TICKET_SECRET
  PLAY_GATE_MIN PLAY_GATE_MINT THREE_MINT HOLDER_MIN_USD PAYMENT_RECIPIENT_SOLANA
  SOLANA_RPC_URL EVENT_CONFIG_URL MONITOR_USER MONITOR_PASS
)

log() { printf '[multiplayer] %s\n' "$*"; }
die() { printf '[multiplayer] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

write_env() {
  local next key line
  next="$(mktemp "${DIR}/worker.env.XXXXXX")"
  {
    echo "NODE_ENV=production"
    echo "PORT=${PORT}"
    echo "ALLOWED_ORIGINS=${MULTIPLAYER_ALLOWED_ORIGINS:-https://three.ws,https://www.three.ws}"
    # Measured on the old host: 250 players in one room, p95 455 ms. See multiplayer/deploy-cloudrun.sh.
    echo "WALK_ROOM_MAX_CLIENTS=${WALK_ROOM_MAX_CLIENTS:-250}"
    echo "WORLD_API_BASE=https://three.ws"
    for key in "${PASS_THROUGH[@]}"; do
      line="$(grep -m1 "^${key}=." "${ROOT}/app.env" || true)"
      [[ -z "${line}" ]] || printf '%s\n' "${line}"
    done
  } > "${next}"
  chmod 600 "${next}"
  mv "${next}" "${DIR}/worker.env"
}

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create "${NET}" >/dev/null
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  docker run -d --name "${NAME}" --network "${NET}" --restart unless-stopped --init \
    --memory "${MULTIPLAYER_MEMORY:-4g}" --cpus "${MULTIPLAYER_CPUS:-2}" --pids-limit 512 \
    --read-only --tmpfs /tmp:size=64m \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/worker.env" \
    -p "127.0.0.1:${PORT}:${PORT}" \
    "$1" >/dev/null
}

probe() {
  local i
  for i in $(seq 1 45); do
    if curl -fsS -m 3 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
      log "health check passes"
      return 0
    fi
    sleep 2
  done
  docker logs --tail 40 "${NAME}" >&2 || true
  die "the game server did not answer /health in 90 s"
}

connect_site() {
  running app || { log "the site's container is not running; it reaches ${URL} once it starts"; return 0; }
  docker exec app node -e "fetch('${URL}/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    || die "the site cannot reach ${URL}"
  log "the site reaches the game server"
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
  git -C "${SRC}" sparse-checkout set --no-cone /multiplayer/
  git -C "${SRC}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${SRC}" checkout -q -f FETCH_HEAD
  commit="$(git -C "${SRC}" rev-parse HEAD)"
  image="${NAME}:${commit:0:12}"
  log "building ${image}"
  docker build -q -t "${image}" "${SRC}/multiplayer" >/dev/null

  write_env
  old="$(docker inspect -f '{{.Config.Image}}' "${NAME}" 2>/dev/null || true)"
  start "${image}"
  if ! probe; then
    if [[ -n "${old}" && "${old}" != "${image}" ]]; then
      log "rolling back to ${old}"
      start "${old}"
    fi
    exit 1
  fi

  if ! grep -qxF "MULTIPLAYER_INTERNAL_URL=${URL}" "${ROOT}/app.env"; then
    log "pointing the site at the game server (restarts the site's container once)"
    printf '%s\n' "${URL}" | bash "${ROOT}/set-env.sh" MULTIPLAYER_INTERNAL_URL --replace
  fi
  connect_site
  log "started ${image}"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  status) running "${NAME}" || die "not running: multiplayer.sh up"; probe; connect_site ;;
  logs) docker logs --tail "${1:-100}" "${NAME}" ;;
  down) docker rm -f "${NAME}" >/dev/null && log "stopped" ;;
  *) die "usage: multiplayer.sh up [commit] | status | logs [lines] | down" ;;
esac
