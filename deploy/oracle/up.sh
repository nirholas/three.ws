#!/usr/bin/env bash
#
# Build and run three.ws on a server prepared by provision.sh, behind a
# Cloudflare Tunnel. Run ON the server as root:
#
#   sudo THREE_WS_COMMIT=<full commit hash> bash /opt/three-ws/up.sh
#
# Each commit builds in its own folder, ${ROOT}/releases/<commit>, while the
# current release keeps serving. Only after the build succeeds is the app
# container switched over, and if the new release does not answer HTTP 200
# within three minutes the previous release is started again. Re-running for a
# commit that is already built only switches to it, which is also how you roll
# back: run it again with the previous commit.
#
# Files in ${ROOT} (both mode 600, never committed):
#   app.env      the app's environment (KEY=value lines)
#   tunnel.env   TUNNEL_TOKEN=<token> for the Cloudflare tunnel
#
# Environment:
#   THREE_WS_COMMIT  commit to deploy. Required: there is no default, because a lookup
#                    that came back empty once started building a four-day-old release
#   THREE_WS_REPO    git URL (default https://github.com/nirholas/three.ws)
#   ROOT             install directory (default /opt/three-ws)
#   SKIP_TUNNEL=1    start the app only, without the tunnel connector
#   BUILD_ONLY=1     build the release and stop, leaving the live site as it is
#                    (apply database migrations from the release, then re-run
#                    without it to switch)
#   KEEP_RELEASES    built releases kept on disk, current included (default 3)
#
# The app and cloudflared containers restart with Docker, so a server reboot
# needs no action.

set -uo pipefail

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
COMMIT="${THREE_WS_COMMIT:-}"
KEEP="${KEEP_RELEASES:-3}"
REL="${ROOT}/releases/${COMMIT}"

log() { printf '[up] %s\n' "$*"; }
die() { printf '[up] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "${COMMIT}" =~ ^[0-9a-f]{40}$ ]] || die "THREE_WS_COMMIT must be a full 40-character commit hash"
[[ "$(id -u)" -eq 0 ]] || die "run as root"
[[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
install -d -m 0700 "${ROOT}/releases"

# --- build the release (the running site is untouched meanwhile) ---------------
if [[ ! -f "${REL}/dist/build-info.json" ]]; then
  log "building ${COMMIT} in ${REL}"
  if [[ ! -d "${REL}/.git" ]]; then
    rm -rf "${REL}"
    git init -q "${REL}"
    git -C "${REL}" remote add origin "${REPO}"
  fi
  git -C "${REL}" fetch -q --depth 1 origin "${COMMIT}" && git -C "${REL}" checkout -q -f FETCH_HEAD \
    || die "could not fetch ${COMMIT} from ${REPO}"

  # Archived agent-3d 1.5.2 files were stored in a Google Cloud bucket that is
  # no longer reachable; skip them instead of failing the whole build.
  python3 - "${REL}/scripts/publish-lib.mjs" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
old = """		writeFileSync(resolve(outDir, name), await fetchReleaseFile(ledger, v, name, { cacheDir }));"""
new = """		try { writeFileSync(resolve(outDir, name), await fetchReleaseFile(ledger, v, name, { cacheDir })); }
		catch (e) { console.warn(`[publish-lib] SKIPPED archived ${v}/${name}: ${e.message}`); }"""
if old in s:
    open(p, "w").write(s.replace(old, new))
PY

  docker run --rm -e HOME=/tmp/h -e npm_config_cache=/tmp/h/.npm -e CI=1 \
    -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 -e PUPPETEER_SKIP_DOWNLOAD=1 \
    -v "${REL}":/app -w /app node:24 bash -c '
      set -e; mkdir -p /tmp/h; git config --global --add safe.directory /app
      npm install -g --prefix /tmp/h/g npm@11.19.1 >/dev/null 2>&1; export PATH=/tmp/h/g/bin:$PATH
      [ -d node_modules ] || npm ci --ignore-scripts --no-audit --no-fund
      npm rebuild >/dev/null 2>&1 || echo "WARN npm rebuild failed"
      npm run postinstall || echo "WARN postinstall failed"
      # test:gate first: a failed test or a plugin out of step with /mcp/3d stops
      # the release here instead of after a 20 minute build.
      for s in test:gate ensure:avatar-studio build:info:snapshot build:lib:full build:lib:site build:avatar-sdk build:chat build publish:lib pin:agent-3d build:info; do
        echo "=== $s"; npm run $s
      done' || die "build of ${COMMIT} failed; the running site is unchanged"
  log "built ${COMMIT}"
else
  log "${COMMIT} is already built"
fi

if [[ "${BUILD_ONLY:-0}" == "1" ]]; then
  log "BUILD_ONLY=1: ${REL} is ready; the live site is unchanged"
  exit 0
fi

# --- switch the app container, with automatic rollback -----------------------
start_app() {
  docker rm -f app >/dev/null 2>&1
  docker run -d --name app --network three-ws --restart unless-stopped \
    -e HOME=/tmp/h --env-file "${ROOT}/app.env" \
    -e GEO_EDGE=cloudflare -e TRUSTED_PROXY_HOPS=0 \
    -e NODE_ENV=production -e NODE_OPTIONS="--no-deprecation --max-old-space-size=8192" -e PORT=8080 \
    -v "$1":/app -w /app -p 127.0.0.1:18080:8080 node:24 node server/index.mjs >/dev/null
  # The CAD Forge builder (cad-forge.sh) and the slicer (slicer.sh) live on their own
  # networks without internet. A new container starts without those connections, so
  # they are made on every start.
  local net
  for net in three-ws-cad three-ws-slicer; do
    if docker network inspect "${net}" >/dev/null 2>&1; then docker network connect "${net}" app; fi
  done
  return 0
}
healthy() {
  local code
  for _ in $(seq 1 90); do
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 5 http://127.0.0.1:18080/ || true)"
    [[ "${code}" == "200" ]] && return 0
    sleep 2
  done
  return 1
}

docker network inspect three-ws >/dev/null 2>&1 || docker network create three-ws >/dev/null
previous="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app"}}{{.Source}}{{end}}{{end}}' app 2>/dev/null || true)"

start_app "${REL}"
if healthy; then
  log "app is serving ${COMMIT}"
  ln -sfn "${REL}" "${ROOT}/current"
else
  docker logs --tail 40 app 2>&1 | sed 's/^/[app] /'
  if [[ -n "${previous}" && "${previous}" != "${REL}" ]]; then
    log "new release did not answer 200; starting the previous one again (${previous})"
    start_app "${previous}"
    if healthy; then die "rolled back to ${previous}; ${COMMIT} needs fixing"; fi
    die "previous release is not healthy either: docker logs app"
  fi
  die "the app did not answer 200: docker logs app"
fi

# --- tunnel connector ------------------------------------------------------------
if [[ "${SKIP_TUNNEL:-0}" == "1" ]]; then
  log "SKIP_TUNNEL=1: tunnel connector left as it is"
elif [[ -z "$(docker ps -q --filter name='^cloudflared$')" ]]; then
  [[ -f "${ROOT}/tunnel.env" ]] || die "${ROOT}/tunnel.env is missing"
  docker rm -f cloudflared >/dev/null 2>&1
  docker run -d --name cloudflared --network three-ws --restart unless-stopped \
    --env-file "${ROOT}/tunnel.env" cloudflare/cloudflared:latest tunnel --no-autoupdate run >/dev/null
  sleep 15
  log "tunnel connections registered: $(docker logs cloudflared 2>&1 | grep -c 'Registered tunnel connection')"
else
  log "tunnel connector already running"
fi

# --- keep the newest releases, never the one in use ------------------------------
mapfile -t releases < <(ls -1dt "${ROOT}"/releases/*/ 2>/dev/null)
kept=0
for dir in "${releases[@]}"; do
  dir="${dir%/}"
  if [[ "${dir}" == "${REL}" || "${dir}" == "${previous}" ]] || (( kept < KEEP )); then
    kept=$((kept + 1))
    continue
  fi
  rm -rf "${dir}" && log "removed old release $(basename "${dir}")"
done
log "done"
