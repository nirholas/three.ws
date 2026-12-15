#!/usr/bin/env bash
#
# Run the OKX.AI marketplace chat bot (workers/okx-chat-bot) on the server, next
# to the site. Run ON the server as root:
#
#   sudo bash /opt/three-ws/okx-bot.sh up [commit]   build it and start it
#   sudo bash /opt/three-ws/okx-bot.sh login         sign the OKX wallet in (prints a link)
#   sudo bash /opt/three-ws/okx-bot.sh status        can it receive and answer a message?
#   sudo bash /opt/three-ws/okx-bot.sh listing       the listing's review state
#   sudo bash /opt/three-ws/okx-bot.sh resubmit      update the listing and send it to review
#   sudo bash /opt/three-ws/okx-bot.sh cli ...       run any onchainos command
#   sudo bash /opt/three-ws/okx-bot.sh logs
#
# Run the bot on ONE machine only. Its chat identity lives in the Docker volume
# three-ws-okx-bot-state, which survives rebuilds and reboots; a second copy
# running elsewhere would corrupt it.
#
# What the container can reach: the internet, and the one database URL its
# heartbeat needs. It gets no other secret from app.env, no published port and no
# route to the site's containers, and the AI session that answers buyers runs as
# an unprivileged user that cannot read the database URL.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
DIR="${ROOT}/okx-bot"
SRC="${DIR}/src"
NAME="okx-chat-bot"
VOLUME="three-ws-okx-bot-state"
AGENT="${OKX_BOT_AGENT_ID:-2632}"

log() { printf '[okx-bot] %s\n' "$*"; }
die() { printf '[okx-bot] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^${NAME}\$")" ]]; }
# The CLIs as the same unprivileged user, and against the same state, as the bot.
# docker exec hands every command the container's environment, database URL
# included, so it is cleared while still root and the user is dropped after that.
wallet() {
  docker exec -i -w /state "${NAME}" env -i HOME=/state PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 \
    setpriv --reuid 1000 --regid 1000 --clear-groups "$@"
}
# One field of the last JSON line on stdin: field data.loginUrl
field() {
  python3 -c '
import json, sys
lines = [l for l in sys.stdin.read().splitlines() if l.strip().startswith("{")]
value = json.loads(lines[-1]) if lines else {}
for key in sys.argv[1].split("."):
    value = value.get(key) if isinstance(value, dict) else None
print("" if value is None else value)' "$1"
}

up() {
  local ref="${1:-main}"
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  install -d -m 0700 "${DIR}"

  if [[ ! -d "${SRC}/.git" ]]; then
    git init -q "${SRC}"
    git -C "${SRC}" remote add origin "${REPO}"
    git -C "${SRC}" config remote.origin.promisor true
    git -C "${SRC}" config remote.origin.partialclonefilter blob:none
  fi
  # Only what the image copies: the whole repository is several gigabytes.
  git -C "${SRC}" sparse-checkout set --no-cone /package.json /package-lock.json /.npmrc /.dockerignore \
    /api/ /scripts/ /workers/okx-chat-bot/ /.agents/skills/
  git -C "${SRC}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${SRC}" checkout -q -f FETCH_HEAD
  local commit image
  commit="$(git -C "${SRC}" rev-parse HEAD)"
  image="${NAME}:${commit:0:12}"
  log "building ${image}"
  docker build -q -f "${SRC}/workers/okx-chat-bot/Dockerfile" -t "${image}" "${SRC}" >/dev/null

  grep -m1 '^DATABASE_URL=' "${ROOT}/app.env" > "${DIR}/db.env" || die "DATABASE_URL is not in app.env"
  # The free AI lane answers through three.ws's own model proxy. Its key belongs to
  # an account that owns nothing else.
  if [[ ! -s "${DIR}/gateway.env" ]]; then
    log "setting up the free AI lane"
    docker run --rm --env-file "${ROOT}/app.env" -v "${SRC}/scripts:/app/scripts:ro" -v "${DIR}:/out" "${image}" \
      node scripts/okx-bot-llm-gateway.mjs --apply --env-file /out/gateway.env \
      || log "the AI lane did not answer its test; the bot keeps retrying it every 15 minutes"
  fi
  [[ -s "${DIR}/gateway.env" ]] || die "the AI lane has no key: nothing was started"

  docker network inspect three-ws-okx-bot >/dev/null 2>&1 || docker network create three-ws-okx-bot >/dev/null
  docker rm -f -t 60 "${NAME}" >/dev/null 2>&1 || true
  docker run -d --name "${NAME}" --network three-ws-okx-bot --restart unless-stopped --init \
    --memory 3g --cpus 1 --pids-limit 512 \
    --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add KILL --cap-add SETGID --cap-add SETUID \
    --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${DIR}/db.env" --env-file "${DIR}/gateway.env" \
    -e PORT=8080 -e OKX_BOT_AGENT_ID="${AGENT}" -e OKX_A2A_AI_PERMISSION_PRESET=bypass \
    -e OKX_BOT_HOST_LABEL=oracle:three-ws-amd -e OKX_BOT_HOST_DURABLE=1 \
    -v "${VOLUME}:/state" "${image}" >/dev/null
  log "started ${image}. If this is a new volume, run: okx-bot.sh login"
}

status() {
  running || die "the bot is not running: okx-bot.sh up"
  docker exec "${NAME}" curl -s http://127.0.0.1:8080/readyz | python3 -c '
import json, sys
b = json.load(sys.stdin)
h, p, s = b["health"], b["provider"], b.get("session") or {}
print("ready:    " + ("yes" if h["ready"] else "no, " + h["reason"]))
print("          " + h["detail"])
print("signed in: " + (s.get("email") or "yes" if s.get("loggedIn") else "no"))
print("AI lane:   %s (%s)" % (p["lane"], p["verdict"] or "not tested yet"))
sys.exit(0 if h["ready"] else 1)'
}

login() {
  running || die "the bot is not running: okx-bot.sh up"
  local started session url
  started="$(wallet onchainos wallet login --phase init)"
  session="$(field data.authSessionId <<<"${started}")"
  url="$(field data.loginUrl <<<"${started}")"
  [[ -n "${session}" && -n "${url}" ]] || die "OKX did not return a login link: ${started:0:300}"
  printf '\nOpen this link in your browser, choose email, and enter the code OKX sends you:\n\n  %s\n\nWaiting...\n' "${url}"
  for _ in 1 2 3 4 5; do
    wallet onchainos wallet login --phase poll --session-id "${session}" >/dev/null 2>&1 || true
    if [[ "$(wallet onchainos wallet status | field data.loggedIn)" == "True" ]]; then
      wallet okx-a2a agent refresh --json >/dev/null 2>&1 || true
      log "signed in as $(wallet onchainos wallet status | field data.email)"
      return 0
    fi
  done
  die "not signed in yet; run login again for a fresh link"
}

resubmit() {
  running || die "the bot is not running: okx-bot.sh up"
  status || die "a reviewer messages the bot, so it has to be ready first"
  local health
  health="$(curl -s -m 60 https://three.ws/api/okx/3d/health)"
  if [[ "$(field ok <<<"${health}")" != "True" ]]; then
    die "the service cannot deliver or collect yet, and a reviewer would see that: $(python3 -c '
import json, sys
print("; ".join("%s: %s" % (s["name"], s.get("error")) for s in json.load(sys.stdin)["subsystems"] if not s["ok"]))' <<<"${health}")"
  fi

  local listed delta
  listed="$(wallet onchainos agent service-list --agent-id "${AGENT}")"
  delta="$(docker run --rm -i -v "${SRC}/scripts:/app/scripts:ro" "$(docker inspect -f '{{.Config.Image}}' "${NAME}")" \
    node scripts/okx-listing-payload.mjs --delta <<<"${listed}")" || die "could not build the update"
  printf '\nThis writes to agent #%s on X Layer, then sends it to OKX for review:\n\n' "${AGENT}"
  python3 -c '
import json, sys
for e in json.load(sys.stdin):
    print("  %-7s %-24s %s USDT  %s" % (e["operation"], e["serviceName"], e["fee"], e.get("endpoint", "")))' <<<"${delta}"
  local answer=""
  read -rp $'\nType resubmit to go ahead: ' answer </dev/tty || true
  [[ "${answer}" == "resubmit" ]] || die "nothing was sent"
  wallet onchainos agent update --agent-id "${AGENT}" --service "${delta}"
  wallet onchainos agent activate --agent-id "${AGENT}" --preferred-language en-US
  log "sent. Check the review with: okx-bot.sh listing"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  login) login ;;
  status) status ;;
  listing) wallet onchainos agent get-agents --agent-ids "${AGENT}" ;;
  resubmit) resubmit ;;
  cli) wallet onchainos "$@" ;;
  logs) docker logs --tail "${1:-100}" "${NAME}" ;;
  *) die "usage: okx-bot.sh up [commit] | login | status | listing | resubmit | cli ... | logs [lines]" ;;
esac
