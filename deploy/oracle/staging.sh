#!/usr/bin/env bash
#
# Try a built release on a temporary public URL before it goes live, next to the
# live site on the same server. Run ON the server as root:
#
#   sudo bash /opt/three-ws/staging.sh up <commit>        start the release as app-staging and print its URL
#   sudo bash /opt/three-ws/staging.sh rehearse <commit>  run the pending migrations in a transaction, then roll back
#   sudo bash /opt/three-ws/staging.sh check <commit>     sweep every page in data/pages.json on the test copy
#   sudo bash /opt/three-ws/staging.sh status             what the test copy serves, and its URL
#   sudo bash /opt/three-ws/staging.sh down               remove the test copy and its URL
#
# The whole check, before a deploy:
#
#   sudo BUILD_ONLY=1 THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh   build, live site untouched
#   sudo bash /opt/three-ws/staging.sh up <commit>                         test copy + URL
#   sudo bash /opt/three-ws/staging.sh rehearse <commit>                   migrations, rolled back
#   sudo bash /opt/three-ws/staging.sh check <commit>                      page sweep
#   ... click through the printed URL ...
#   apply the migrations (docs/ops/oracle-production.md), then
#   sudo THREE_WS_COMMIT=<commit> bash /opt/three-ws/up.sh                 switch in seconds
#   sudo bash /opt/three-ws/staging.sh down
#
# `up` needs the release already built (BUILD_ONLY=1 above). The test copy runs
# the same release folder and the same app.env as the live app, capped at 3 GB of
# memory so it can never crowd the live site out. Its URL is a Cloudflare quick
# tunnel (https://<random>.trycloudflare.com): it needs no API token, adds no DNS
# record and never touches the site's own tunnel. The URL is new each time the
# connector starts. A fixed name such as staging.three.ws needs tunnel-route.sh
# and a Cloudflare token instead (see README.md). STAGING_TUNNEL=0 skips the URL;
# the copy is then only on the loopback port `up` prints.
#
# Several sessions can test at once: STAGING_TAG=<name> (letters, digits, dashes)
# gives a copy its own containers, app-staging-<name> and
# cloudflared-staging-<name>, so `up` and `down` never touch another copy. Give
# the same tag to every command for that copy. The loopback port is the first
# free one from 18081 up, or STAGING_PORT.
#
# The test copy is NOT a sandbox: it shares the production database, Redis and
# keys, so anything done on it is real. It starts no background jobs of its own
# (the server starts no timers, and nothing calls the crons on this host). The
# app still believes it is https://three.ws (APP_ORIGIN), so sign-in redirects
# and same-site checks may send a visitor back to the live site.
#
# `rehearse` runs every pending migration, in filename order, inside one
# transaction and always rolls it back, so it proves they apply against the real
# schema without changing it. A file that manages its own transaction or builds
# an index CONCURRENTLY cannot run inside one: it is listed, not run. Locks wait
# at most 5 s and each file at most 60 s, so a rehearsal cannot hold up the site.

set -uo pipefail

ROOT="${ROOT:-/opt/three-ws}"
TAG="${STAGING_TAG:-}"
[[ -z "${TAG}" || "${TAG}" =~ ^[a-z0-9-]{1,24}$ ]] || { printf '[staging] ERROR: STAGING_TAG must be lowercase letters, digits and dashes\n' >&2; exit 1; }
APP="app-staging${TAG:+-${TAG}}"
TUNNEL="cloudflared-staging${TAG:+-${TAG}}"

log() { printf '[staging] %s\n' "$*"; }
die() { printf '[staging] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "run as root"
cmd="${1:-}"
commit="${2:-}"

release_dir() {
  [[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || die "give the full 40-character commit hash"
  local rel="${ROOT}/releases/${commit}"
  [[ -f "${rel}/dist/build-info.json" ]] \
    || die "${commit} is not built; run: sudo BUILD_ONLY=1 THREE_WS_COMMIT=${commit} bash ${ROOT}/up.sh"
  printf '%s' "${rel}"
}

# The loopback port a running copy publishes (empty when it is not running).
port_of() { docker port "${APP}" 8080/tcp 2>/dev/null | head -1 | sed 's/.*://'; }

free_port() {
  local p
  for p in $(seq 18081 18120); do
    ss -Hltn "sport = :${p}" 2>/dev/null | grep -q . || { printf '%s' "${p}"; return 0; }
  done
  return 1
}

tunnel_url() {
  docker logs "${TUNNEL}" 2>&1 | grep -o -E 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1
}

case "${cmd}" in
  up)
    rel="$(release_dir)" || exit 1
    [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
    docker rm -f "${APP}" >/dev/null 2>&1
    PORT="${STAGING_PORT:-$(free_port)}" || die "no free loopback port in 18081-18120; set STAGING_PORT"
    [[ -n "${PORT}" ]] || die "no free loopback port in 18081-18120; set STAGING_PORT"
    started=$(date +%s)
    docker run -d --name "${APP}" --network three-ws --memory 3g \
      -e HOME=/tmp/h --env-file "${ROOT}/app.env" -e GEO_EDGE=cloudflare -e TRUSTED_PROXY_HOPS=0 \
      -e NODE_ENV=production -e NODE_OPTIONS="--no-deprecation --max-old-space-size=2048" -e PORT=8080 \
      -v "${rel}":/app -w /app -p "127.0.0.1:${PORT}:8080" node:24 node server/index.mjs >/dev/null \
      || die "could not start ${APP}"
    code=000
    for _ in $(seq 1 180); do
      code="$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${PORT}/" || true)"
      [[ "${code}" == "200" ]] && break
      sleep 1
    done
    if [[ "${code}" != "200" ]]; then
      docker logs --tail 40 "${APP}" 2>&1 | sed 's/^/[app-staging] /'
      die "the test copy did not answer 200 (last ${code}); the live site is unchanged. Remove it with: $0 down"
    fi
    log "${APP} serves ${commit} on 127.0.0.1:${PORT} (answered 200 after $(( $(date +%s) - started )) s)"
    if [[ "${STAGING_TUNNEL:-1}" == "0" ]]; then
      log "STAGING_TUNNEL=0: no public URL; the copy is on http://127.0.0.1:${PORT}"
      exit 0
    fi
    if [[ -z "$(docker ps -q --filter "name=^${TUNNEL}$")" ]]; then
      docker rm -f "${TUNNEL}" >/dev/null 2>&1
      docker run -d --name "${TUNNEL}" --network three-ws cloudflare/cloudflared:latest \
        tunnel --no-autoupdate --url "http://${APP}:8080" >/dev/null || die "could not start ${TUNNEL}"
    fi
    url=""
    for _ in $(seq 1 30); do url="$(tunnel_url)"; [[ -n "${url}" ]] && break; sleep 2; done
    [[ -n "${url}" ]] || die "the quick tunnel gave no URL: docker logs ${TUNNEL}"
    log "URL: ${url}  (a new name can take a minute to resolve)"
    ;;

  rehearse)
    rel="$(release_dir)" || exit 1
    # Piped in, so it runs against the release's own node_modules without
    # writing into the release folder.
    docker run --rm -i --env-file "${ROOT}/app.env" -v "${rel}":/app:ro -w /app node:24 \
      node --input-type=module - <<'JS'
import { readFileSync, readdirSync } from 'node:fs';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
neonConfig.webSocketConstructor = ws;
const DIR = 'api/_lib/migrations';
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) { console.error('[rehearse] no DATABASE_URL in app.env'); process.exit(2); }
const pool = new Pool({ connectionString: url });
const c = await pool.connect();
let failed = false;
try {
  const ledger = await c.query("select to_regclass('public.schema_migrations') as t");
  const applied = new Set(ledger.rows[0].t ? (await c.query('select filename from schema_migrations')).rows.map((r) => r.filename) : []);
  const pending = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().filter((f) => !applied.has(f));
  if (!pending.length) console.log('[rehearse] nothing pending');
  await c.query('begin');
  await c.query("set local lock_timeout = '5s'");
  await c.query("set local statement_timeout = '60s'");
  for (const f of pending) {
    const body = readFileSync(`${DIR}/${f}`, 'utf8');
    const code = body.replace(/--.*$/gm, '');
    if (/\bconcurrently\b/i.test(code) || /^\s*(begin|commit|start\s+transaction)\b/im.test(code)) {
      console.log(`[rehearse] NOT RUN ${f}: it manages its own transaction or builds an index concurrently; review it by hand`);
      continue;
    }
    await c.query(`savepoint s`);
    try {
      await c.query(body);
      await c.query(`release savepoint s`);
      console.log(`[rehearse] ok      ${f}`);
    } catch (e) {
      failed = true;
      await c.query(`rollback to savepoint s`);
      console.log(`[rehearse] FAILED  ${f}: ${e.message}`);
    }
  }
} finally {
  await c.query('rollback').catch(() => {});
  c.release();
  await pool.end();
}
console.log(`[rehearse] rolled back; the database is unchanged${failed ? ' (fix the failed file before applying)' : ''}`);
process.exit(failed ? 5 : 0);
JS
    ;;

  check)
    rel="$(release_dir)" || exit 1
    [[ -n "$(docker ps -q --filter "name=^${APP}$")" ]] || die "no test copy running; start it with: $0 up ${commit}"
    docker run --rm --network three-ws -v "${rel}":/app:ro -w /app node:24 \
      node scripts/check-pages.mjs --base "http://${APP}:8080" 2>&1 | grep -v -E '^\[check-pages\] [0-9]+/[0-9]+'
    errors="$(docker logs "${APP}" 2>&1 | grep -c -i -E 'unhandled|uncaught|fatal' || true)"
    log "unhandled errors in the test copy's log so far: ${errors} (read them with: docker logs ${APP})"
    ;;

  status)
    if [[ -z "$(docker ps -q --filter "name=^${APP}$")" ]]; then log "no test copy running"; exit 0; fi
    log "${APP} serves $(curl -s -m 5 "http://127.0.0.1:$(port_of)/api/version" | grep -o -E '"commit":"[0-9a-f]+"') on 127.0.0.1:$(port_of)"
    log "live site serves $(curl -s -m 5 http://127.0.0.1:18080/api/version | grep -o -E '"commit":"[0-9a-f]+"')"
    if [[ -n "$(docker ps -q --filter "name=^${TUNNEL}$")" ]]; then log "URL: $(tunnel_url)"; else log "no public URL"; fi
    ;;

  down)
    docker rm -f "${TUNNEL}" "${APP}" >/dev/null 2>&1
    log "${APP} and its URL removed; the live site is unchanged"
    ;;

  *)
    sed -n '3,10p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
