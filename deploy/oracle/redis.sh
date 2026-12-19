#!/usr/bin/env bash
#
# Run the site's Redis on this server: Valkey, plus an Upstash-compatible REST
# proxy (serverless-redis-http) in front of it, so the app and the game server
# keep talking the Upstash REST protocol they already speak (UPSTASH_REDIS_REST_URL
# / _TOKEN) with no code change and no per-command quota. Run ON the server as root:
#
#   sudo bash /opt/three-ws/redis.sh up                 start Valkey + the REST proxy (site untouched)
#   sudo bash /opt/three-ws/redis.sh switch [--migrate]  point the site at it; --migrate first copies
#                                                       every key from the Redis the site uses now
#   sudo bash /opt/three-ws/redis.sh status             is it up, and can the site reach it?
#   sudo bash /opt/three-ws/redis.sh rollback           point the site back at the previous Redis
#   sudo bash /opt/three-ws/redis.sh logs [lines]
#   sudo bash /opt/three-ws/redis.sh down               stop both containers (data stays on disk)
#
# Why: a hosted free tier (Upstash, 500k commands/month) cannot carry the site.
# On 2026-12-19 it measured ~25 commands/s, about 2M a day, and two free
# databases ran dry within a day each. One long-lived server needs no serverless
# Redis: a local one answers in well under a millisecond and costs nothing.
#
# Both containers sit on the `three-ws` Docker network with no published ports.
# The site reaches the proxy at http://redis-http:80. Data lives in
# /opt/three-ws/redis/data (AOF, fsync every second), so it survives restarts and
# deploys. The password and the REST token are generated on the first `up` and
# kept in /opt/three-ws/redis (mode 600); they never appear on a command line.
#
# `switch` saves the site's current Redis URL and token to redis/previous.env
# before replacing them, which is what `rollback` restores. Each set-env.sh call
# also leaves an app.env backup. After a switch or rollback, re-run
# `multiplayer.sh up <commit>` so the game server copies the new values.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
DIR="${ROOT}/redis"
NET="three-ws"
DB="redis"
HTTP="redis-http"
URL="http://${HTTP}:80"
# Pinned by digest: valkey/valkey:8.1-alpine and hiett/serverless-redis-http:0.0.10.
VALKEY_IMAGE="${VALKEY_IMAGE:-valkey/valkey@sha256:bed06242130285d540e3ab29a3a4128b72a05aeef0753d89320d5c1bd9a3998f}"
SRH_IMAGE="${SRH_IMAGE:-hiett/serverless-redis-http@sha256:5b0bb9239fce53abf87b2018a7a0deb9ec7bd900c5360738fe5fbeeb426f9150}"
VALKEY_UID=999

log() { printf '[redis] %s\n' "$*"; }
die() { printf '[redis] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }
secret() { head -c 36 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '='; }
env_value() { grep -m1 "^$1=" "$2" 2>/dev/null | cut -d= -f2- || true; }

write_config() {
  install -d -m 0700 "${DIR}"
  install -d -m 0700 -o "${VALKEY_UID}" -g "${VALKEY_UID}" "${DIR}/data"
  if [[ ! -f "${DIR}/secrets.env" ]]; then
    { echo "REDIS_PASSWORD=$(secret)"; echo "SRH_TOKEN=$(secret)"; } > "${DIR}/secrets.env"
    chmod 600 "${DIR}/secrets.env"
    log "generated a new password and REST token"
  fi
  local pass token
  pass="$(env_value REDIS_PASSWORD "${DIR}/secrets.env")"
  token="$(env_value SRH_TOKEN "${DIR}/secrets.env")"
  cat > "${DIR}/valkey.conf" <<EOF
bind 0.0.0.0
protected-mode yes
port 6379
requirepass ${pass}
dir /data
appendonly yes
appendfsync everysec
save 3600 1 300 100
maxmemory ${REDIS_MAXMEMORY:-2gb}
maxmemory-policy allkeys-lru
EOF
  chown "${VALKEY_UID}:${VALKEY_UID}" "${DIR}/valkey.conf"
  chmod 600 "${DIR}/valkey.conf"
  {
    echo "SRH_MODE=env"
    echo "SRH_TOKEN=${token}"
    echo "SRH_CONNECTION_STRING=redis://default:${pass}@${DB}:6379"
  } > "${DIR}/srh.env"
  chmod 600 "${DIR}/srh.env"
}

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create "${NET}" >/dev/null
  docker rm -f "${DB}" "${HTTP}" >/dev/null 2>&1 || true
  docker run -d --name "${DB}" --network "${NET}" --restart unless-stopped \
    --user "${VALKEY_UID}:${VALKEY_UID}" \
    --memory "${REDIS_CONTAINER_MEMORY:-3g}" --cpus 1 --pids-limit 256 \
    --read-only --tmpfs /tmp:size=16m \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=10m --log-opt max-file=3 \
    -v "${DIR}/data:/data" -v "${DIR}/valkey.conf:/etc/valkey/valkey.conf:ro" \
    "${VALKEY_IMAGE}" valkey-server /etc/valkey/valkey.conf >/dev/null
  docker run -d --name "${HTTP}" --network "${NET}" --restart unless-stopped \
    --memory 512m --cpus 1 --pids-limit 256 \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=10m --log-opt max-file=3 \
    --env-file "${DIR}/srh.env" \
    "${SRH_IMAGE}" >/dev/null
}

# One REST command against the proxy, from a throwaway container on the network
# (the site's container may not be up). The token is passed through the
# environment, never the command line. The proxy rejects a body without
# `content-type: application/json` (400), which every client here sends.
rest_ping() {
  docker run --rm --network "${NET}" --env-file "${DIR}/secrets.env" node:24 node -e "
    fetch('${URL}', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.SRH_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(['PING']) })
      .then((r) => r.json()).then((j) => process.exit(j.result === 'PONG' ? 0 : 1), () => process.exit(1));" >/dev/null 2>&1
}

probe() {
  local i
  for i in $(seq 1 30); do
    if rest_ping; then log "REST proxy answers PONG"; return 0; fi
    sleep 2
  done
  docker logs --tail 30 "${DB}" >&2 || true
  docker logs --tail 30 "${HTTP}" >&2 || true
  die "the REST proxy did not answer in 60 s"
}

up() {
  write_config
  start
  probe
  log "started (${URL})"
}

# Copy every key, with its TTL, from one Upstash-REST endpoint to another. Type
# aware (string, list, hash, set, zset), so it works across Redis vendors where
# DUMP/RESTORE payloads may not.
migrate() {
  local src_url="$1" src_token="$2" envf
  envf="$(mktemp "${DIR}/migrate.env.XXXXXX")"
  {
    echo "SRC_URL=${src_url}"; echo "SRC_TOKEN=${src_token}"
    echo "DST_URL=${URL}"; echo "DST_TOKEN=$(env_value SRH_TOKEN "${DIR}/secrets.env")"
  } > "${envf}"
  # shellcheck disable=SC2016
  docker run --rm --network "${NET}" --env-file "${envf}" node:24 node --input-type=module -e '
    const call = async (url, token, cmd) => {
      const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmd) });
      const j = await r.json();
      if (j.error) throw new Error(`${cmd[0]}: ${j.error}`);
      return j.result;
    };
    const src = (c) => call(process.env.SRC_URL, process.env.SRC_TOKEN, c);
    const dst = (c) => call(process.env.DST_URL, process.env.DST_TOKEN, c);
    const keys = [];
    let cursor = "0";
    do { const [next, batch] = await src(["SCAN", cursor, "COUNT", "1000"]); cursor = String(next); keys.push(...batch); } while (cursor !== "0");
    let copied = 0, skipped = 0, failed = 0;
    const copy = async (key) => {
      const type = await src(["TYPE", key]);
      const pttl = Number(await src(["PTTL", key]));
      if (pttl === -2) { skipped++; return; }
      let write;
      if (type === "string") { const v = await src(["GET", key]); if (v == null) { skipped++; return; } write = ["SET", key, v]; }
      else if (type === "list") { const v = await src(["LRANGE", key, "0", "-1"]); if (!v.length) { skipped++; return; } write = ["RPUSH", key, ...v]; }
      else if (type === "hash") { const v = await src(["HGETALL", key]); if (!v.length) { skipped++; return; } write = ["HSET", key, ...v]; }
      else if (type === "set") { const v = await src(["SMEMBERS", key]); if (!v.length) { skipped++; return; } write = ["SADD", key, ...v]; }
      else if (type === "zset") { const v = await src(["ZRANGE", key, "0", "-1", "WITHSCORES"]); if (!v.length) { skipped++; return; } const a = []; for (let i = 0; i < v.length; i += 2) a.push(String(v[i + 1]), v[i]); write = ["ZADD", key, ...a]; }
      else { skipped++; return; }
      await dst(["DEL", key]);
      await dst(write.map(String));
      if (pttl > 0) await dst(["PEXPIRE", key, String(pttl)]);
      copied++;
    };
    let i = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (i < keys.length) { const k = keys[i++]; try { await copy(k); } catch (e) { failed++; if (failed <= 5) console.error(`[redis] could not copy one key: ${e.message}`); } }
    }));
    console.log(`[redis] migrate: ${keys.length} keys found, ${copied} copied, ${skipped} skipped (expired/empty/other type), ${failed} failed`);
  '
  rm -f "${envf}"
}

point_site() {
  local url="$1" token="$2"
  printf '%s\n' "${url}" | bash "${ROOT}/set-env.sh" UPSTASH_REDIS_REST_URL --replace --no-restart
  printf '%s\n' "${token}" | bash "${ROOT}/set-env.sh" UPSTASH_REDIS_REST_TOKEN --replace
}

switch() {
  local do_migrate=0 cur_url cur_token
  [[ "${1:-}" != "--migrate" ]] || do_migrate=1
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  [[ -f "${ROOT}/set-env.sh" ]] || die "${ROOT}/set-env.sh is missing: copy it from deploy/oracle"
  running "${DB}" && running "${HTTP}" || die "not running: redis.sh up"
  probe
  cur_url="$(env_value UPSTASH_REDIS_REST_URL "${ROOT}/app.env")"
  cur_token="$(env_value UPSTASH_REDIS_REST_TOKEN "${ROOT}/app.env")"
  [[ "${cur_url}" != "${URL}" ]] || { log "the site already uses ${URL}"; return 0; }
  if [[ -n "${cur_url}" ]]; then
    { echo "UPSTASH_REDIS_REST_URL=${cur_url}"; echo "UPSTASH_REDIS_REST_TOKEN=${cur_token}"; } > "${DIR}/previous.env"
    chmod 600 "${DIR}/previous.env"
    log "saved the current Redis settings to ${DIR}/previous.env"
    (( ! do_migrate )) || migrate "${cur_url}" "${cur_token}"
  fi
  log "pointing the site at ${URL} (restarts the site's container once)"
  point_site "${URL}" "$(env_value SRH_TOKEN "${DIR}/secrets.env")"
  log "done; now re-run multiplayer.sh up <commit> so the game server follows"
}

rollback() {
  [[ -f "${DIR}/previous.env" ]] || die "no ${DIR}/previous.env to roll back to"
  log "pointing the site back at the previous Redis (restarts the site's container once)"
  point_site "$(env_value UPSTASH_REDIS_REST_URL "${DIR}/previous.env")" "$(env_value UPSTASH_REDIS_REST_TOKEN "${DIR}/previous.env")"
}

status() {
  running "${DB}" || die "${DB} is not running: redis.sh up"
  running "${HTTP}" || die "${HTTP} is not running: redis.sh up"
  probe
  if [[ "$(env_value UPSTASH_REDIS_REST_URL "${ROOT}/app.env")" == "${URL}" ]]; then
    log "the site is pointed at ${URL}"
  else
    log "the site is NOT pointed here yet (redis.sh switch)"
  fi
  docker exec "${DB}" sh -c 'valkey-cli --no-auth-warning -a "$(sed -n "s/^requirepass //p" /etc/valkey/valkey.conf)" info keyspace | tail -n +2; valkey-cli --no-auth-warning -a "$(sed -n "s/^requirepass //p" /etc/valkey/valkey.conf)" info memory | grep -E "^used_memory_human|^maxmemory_human"'
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up ;;
  switch) switch "$@" ;;
  status) status ;;
  rollback) rollback ;;
  logs) docker logs --tail "${1:-100}" "${DB}"; docker logs --tail "${1:-100}" "${HTTP}" ;;
  down) docker rm -f "${DB}" "${HTTP}" >/dev/null && log "stopped (data kept in ${DIR}/data)" ;;
  *) die "usage: redis.sh up | switch [--migrate] | status | rollback | logs [lines] | down" ;;
esac
