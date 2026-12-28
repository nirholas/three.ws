#!/usr/bin/env bash
#
# Check the Grok-facing MCP connectors every five minutes, the schedule
# vercel.json gives /api/cron/mcp-probe. Run ON the server as root:
#
#   sudo bash /opt/three-ws/probe-cron.sh             # say what it would do
#   sudo bash /opt/three-ws/probe-cron.sh --install   # schedule the job
#   sudo bash /opt/three-ws/probe-cron.sh --run       # run it now
#   sudo bash /opt/three-ws/probe-cron.sh --remove
#
# Nothing else on this server calls this job. Until it is installed the public
# uptime numbers (/api/status/mcp) stop at 2026-12-07 and nobody is paged when a
# connector breaks. It is kept apart from privacy-crons.sh because that script
# holds only the jobs that keep the privacy policy's promises.
#
# Install it BEFORE deploying a build that lists mcp-probe in ESSENTIAL_CRONS
# (api/_lib/cron-profile.js). From that build on, a probe that is not running
# reads `down` in /api/healthz instead of `held`. On an older build the job logs
# NOT RUN and does no harm; no CRON_EXTRA entry is needed either way.
#
# The job reads the connectors, writes one row per server and pages ops when a
# server fails twice in a row. It spends nothing and posts nothing publicly.
# The secret is read from app.env when the job runs and handed to curl on
# standard input, so it is never in the cron file, the process list or the log.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
ENV_FILE="${ROOT}/app.env"
CRON_FILE="${CRON_FILE:-/etc/cron.d/three-ws-probe}"
LOG="${ROOT}/probe-cron.log"
ORIGIN="${ORIGIN:-http://127.0.0.1:18080}"
JOB="mcp-probe"
SCHEDULE="*/5 * * * *"

die() { printf '[probe-cron] ERROR: %s\n' "$*" >&2; exit 1; }

secret() {
  local value
  value="$(sed -n 's/^CRON_SECRET=//p' "${ENV_FILE}" 2>/dev/null | tail -n 1)"
  [[ -n "${value}" ]] || die "CRON_SECRET has no value in ${ENV_FILE}. Set it with: sudo bash ${ROOT}/set-env.sh CRON_SECRET --generate"
  printf '%s' "${value}"
}

run_job() {
  local key out code body
  key="$(secret)"
  exec 9>"${ROOT}/.probe-cron.lock"
  flock -n 9 || { echo "$(date -u +%FT%TZ) ${JOB} still running, skipped"; return 0; }
  out="$(printf 'header = "Authorization: Bearer %s"\n' "${key}" \
    | curl -sS -m 120 -K - -w '\n%{http_code}' "${ORIGIN}/api/cron/${JOB}" 2>&1)" || true
  code="${out##*$'\n'}"
  body="$(printf '%s' "${out%$'\n'*}" | tr -d '\r\n')"
  # The app answers 200 for a switched-off job and for a failed probe too, so
  # the status code alone would log both as healthy.
  if [[ "${code}" == "200" && "${body}" == *'"skipped"'* ]]; then
    echo "$(date -u +%FT%TZ) ${JOB} NOT RUN: the app's cron profile holds it off. Deploy a build that lists mcp-probe in ESSENTIAL_CRONS"
    return 1
  elif [[ "${code}" == "200" && "${body}" == '{"ok":true'* ]]; then
    echo "$(date -u +%FT%TZ) ${JOB} ok"
  else
    echo "$(date -u +%FT%TZ) ${JOB} FAILED ${code}: ${body:0:400}"
    return 1
  fi
}

cron_lines() {
  echo "# Installed by deploy/oracle/probe-cron.sh. Remove with: probe-cron.sh --remove"
  echo "SHELL=/bin/bash"
  echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  echo "${SCHEDULE} root bash ${ROOT}/probe-cron.sh --run >> ${LOG} 2>&1"
}

case "${1:-}" in
  --run)
    run_job
    ;;
  --install)
    [[ "$(id -u)" -eq 0 || -n "${ALLOW_NON_ROOT:-}" ]] || die "run as root"
    secret >/dev/null
    # The full tick runs this job too.
    if grep -rqs 'scheduler-tick' "$(dirname "${CRON_FILE}")"; then
      die "a scheduler-tick cron is already installed, and it runs this job too. Nothing to do."
    fi
    if [[ "$(readlink -f "$0")" != "${ROOT}/probe-cron.sh" ]]; then
      install -m 700 "$0" "${ROOT}/probe-cron.sh"
    fi
    cron_lines > "${CRON_FILE}.new"
    chmod 644 "${CRON_FILE}.new"
    mv "${CRON_FILE}.new" "${CRON_FILE}"
    echo "[probe-cron] installed in ${CRON_FILE}; log: ${LOG}"
    echo "[probe-cron] check it now: sudo bash ${ROOT}/probe-cron.sh --run"
    ;;
  --remove)
    rm -f "${CRON_FILE}"
    echo "[probe-cron] removed ${CRON_FILE}"
    ;;
  '')
    echo "[probe-cron] would write ${CRON_FILE}:"
    cron_lines
    echo "[probe-cron] nothing changed. Add --install to schedule the job."
    ;;
  *) die "unknown option $1" ;;
esac
