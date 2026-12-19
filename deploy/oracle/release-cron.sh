#!/usr/bin/env bash
#
# Publish the weekly "three.ws Week of YYYY-MM-DD" GitHub Release every Monday
# at 15:00 UTC, the schedule vercel.json gives /api/cron/github-release. Run ON
# the server as root:
#
#   sudo bash /opt/three-ws/release-cron.sh             # say what it would do
#   sudo bash /opt/three-ws/release-cron.sh --install   # schedule the job
#   sudo bash /opt/three-ws/release-cron.sh --run       # run it now
#   sudo bash /opt/three-ws/release-cron.sh --remove
#
# Google Cloud Scheduler used to call this job. Nothing has since the move to
# this server, so no release went out after v2026.11.30. It is kept apart from
# privacy-crons.sh on purpose: that script holds only jobs that never post
# publicly, and this one does.
#
# The app also needs, in app.env (set with set-env.sh):
#   CRON_EXTRA=github-release   the job is not in ESSENTIAL_CRONS, so the cron
#                               profile gate answers "skipped" without it
#   GITHUB_RELEASE_TOKEN        fine-grained PAT, Contents: read and write on
#                               nirholas/three.ws only
# The job answers 200 "skipped" when either is missing, so --run reports what
# the app said rather than just "ok".
#
# Running it twice in a week is safe: the app skips a tag that already exists.
# The secret is read from app.env when the job runs and handed to curl on
# standard input, so it is never in the cron file, the process list or the log.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
ENV_FILE="${ROOT}/app.env"
CRON_FILE="${CRON_FILE:-/etc/cron.d/three-ws-release}"
LOG="${ROOT}/release-cron.log"
ORIGIN="${ORIGIN:-http://127.0.0.1:18080}"
JOB="github-release"
SCHEDULE="0 15 * * 1"

die() { printf '[release-cron] ERROR: %s\n' "$*" >&2; exit 1; }

secret() {
  local value
  value="$(sed -n 's/^CRON_SECRET=//p' "${ENV_FILE}" 2>/dev/null | tail -n 1)"
  [[ -n "${value}" ]] || die "CRON_SECRET has no value in ${ENV_FILE}. Set it with: sudo bash ${ROOT}/set-env.sh CRON_SECRET --generate"
  printf '%s' "${value}"
}

run_job() {
  local key out code body
  key="$(secret)"
  exec 9>"${ROOT}/.release-cron.lock"
  flock -n 9 || { echo "$(date -u +%FT%TZ) ${JOB} still running, skipped"; return 0; }
  out="$(printf 'header = "Authorization: Bearer %s"\n' "${key}" \
    | curl -sS -m 120 -K - -w '\n%{http_code}' "${ORIGIN}/api/cron/${JOB}" 2>&1)" || true
  code="${out##*$'\n'}"
  body="$(printf '%s' "${out%$'\n'*}" | tr -d '\r\n' | cut -c1-400)"
  if [[ "${code}" == "200" ]]; then
    echo "$(date -u +%FT%TZ) ${JOB} ${body}"
  else
    echo "$(date -u +%FT%TZ) ${JOB} FAILED ${code}: ${body}"
    return 1
  fi
}

cron_lines() {
  echo "# Installed by deploy/oracle/release-cron.sh. Remove with: release-cron.sh --remove"
  echo "SHELL=/bin/bash"
  echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  echo "${SCHEDULE} root bash ${ROOT}/release-cron.sh --run >> ${LOG} 2>&1"
}

case "${1:-}" in
  --run)
    run_job
    ;;
  --install)
    [[ "$(id -u)" -eq 0 || -n "${ALLOW_NON_ROOT:-}" ]] || die "run as root"
    secret >/dev/null
    # The full tick runs this job too when CRON_EXTRA names it.
    if grep -rqs 'scheduler-tick' "$(dirname "${CRON_FILE}")"; then
      die "a scheduler-tick cron is already installed, and it runs this job too. Nothing to do."
    fi
    if [[ "$(readlink -f "$0")" != "${ROOT}/release-cron.sh" ]]; then
      install -m 700 "$0" "${ROOT}/release-cron.sh"
    fi
    cron_lines > "${CRON_FILE}.new"
    chmod 644 "${CRON_FILE}.new"
    mv "${CRON_FILE}.new" "${CRON_FILE}"
    echo "[release-cron] installed in ${CRON_FILE}; log: ${LOG}"
    echo "[release-cron] check it now: sudo bash ${ROOT}/release-cron.sh --run"
    ;;
  --remove)
    rm -f "${CRON_FILE}"
    echo "[release-cron] removed ${CRON_FILE}"
    ;;
  '')
    echo "[release-cron] would write ${CRON_FILE}:"
    cron_lines
    echo "[release-cron] nothing changed. Add --install to schedule the job."
    ;;
  *) die "unknown option $1" ;;
esac
