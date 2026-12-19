#!/usr/bin/env bash
#
# Run the scheduled jobs that keep the privacy policy's promises, and nothing
# else. Run ON the server as root:
#
#   sudo bash /opt/three-ws/privacy-crons.sh             # say what it would do
#   sudo bash /opt/three-ws/privacy-crons.sh --install   # schedule the jobs
#   sudo bash /opt/three-ws/privacy-crons.sh --run NAME  # run one job now
#   sudo bash /opt/three-ws/privacy-crons.sh --remove
#
# Google Cloud Scheduler used to run every cron. Since the move to this server
# nothing does, so deleted accounts are not purged and expired records pile up.
# Turning the whole schedule back on is a separate decision, because some of those
# crons spend funds or post publicly. None of the jobs below does either: they
# delete expired data, screen public models, and warn about reports whose legal
# deadline is close.
#
# This list must stay inside ESSENTIAL_CRONS (api/_lib/cron-profile.js), and each
# schedule must match vercel.json; tests/privacy-crons.test.js checks both.
#
# The secret is read from app.env when a job runs and handed to curl on standard
# input, so it is never in the cron file, the process list or the log.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
ENV_FILE="${ROOT}/app.env"
CRON_FILE="${CRON_FILE:-/etc/cron.d/three-ws-privacy}"
LOG="${ROOT}/privacy-crons.log"
ORIGIN="${ORIGIN:-http://127.0.0.1:18080}"

JOBS='
purge-deleted-accounts|17 4 * * *
db-retention|*/15 * * * *
audit-log-cleanup|0 4 * * *
cleanup-csrf-tokens|17 * * * *
siwx-gc|0 3 * * *
content-safety-sweep|*/5 * * * *
anon-upload-sweep|17 * * * *
studio-teams-photo-sweep|47 * * * *
forge-storage-purge|*/15 * * * *
'

die() { printf '[privacy-crons] ERROR: %s\n' "$*" >&2; exit 1; }
job_names() { printf '%s' "${JOBS}" | sed -n 's/|.*//p'; }

secret() {
  local value
  value="$(sed -n 's/^CRON_SECRET=//p' "${ENV_FILE}" 2>/dev/null | tail -n 1)"
  [[ -n "${value}" ]] || die "CRON_SECRET has no value in ${ENV_FILE}. Set it with: sudo bash ${ROOT}/set-env.sh CRON_SECRET --generate"
  printf '%s' "${value}"
}

run_job() {
  job_names | grep -qxF -- "$1" || die "unknown job '$1'. Jobs: $(job_names | tr '\n' ' ')"
  local key out code
  key="$(secret)"
  # One run of a job at a time: a slow one must not overlap itself.
  exec 9>"${ROOT}/.privacy-cron-$1.lock"
  flock -n 9 || { echo "$(date -u +%FT%TZ) $1 still running, skipped"; return 0; }
  out="$(printf 'header = "Authorization: Bearer %s"\n' "${key}" \
    | curl -sS -m 600 -K - -w '\n%{http_code}' "${ORIGIN}/api/cron/$1" 2>&1)" || true
  code="${out##*$'\n'}"
  if [[ "${code}" == "200" ]]; then
    echo "$(date -u +%FT%TZ) $1 ok"
  else
    echo "$(date -u +%FT%TZ) $1 FAILED ${code}: $(printf '%s' "${out%$'\n'*}" | tr -d '\r\n' | cut -c1-300)"
    return 1
  fi
}

cron_lines() {
  echo "# Installed by deploy/oracle/privacy-crons.sh. Remove with: privacy-crons.sh --remove"
  echo "SHELL=/bin/bash"
  echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  printf '%s' "${JOBS}" | while IFS='|' read -r name when; do
    [[ -n "${name}" ]] && echo "${when} root bash ${ROOT}/privacy-crons.sh --run ${name} >> ${LOG} 2>&1"
  done
}

case "${1:-}" in
  --run)
    [[ -n "${2:-}" ]] || die "name a job: $(job_names | tr '\n' ' ')"
    run_job "$2"
    ;;
  --install)
    [[ "$(id -u)" -eq 0 || -n "${ALLOW_NON_ROOT:-}" ]] || die "run as root"
    secret >/dev/null
    # The full tick runs these jobs too. Both at once would fire each one twice.
    if grep -rqs 'scheduler-tick' "$(dirname "${CRON_FILE}")"; then
      die "a scheduler-tick cron is already installed, and it runs these jobs too. Nothing to do."
    fi
    if [[ "$(readlink -f "$0")" != "${ROOT}/privacy-crons.sh" ]]; then
      install -m 700 "$0" "${ROOT}/privacy-crons.sh"
    fi
    cron_lines > "${CRON_FILE}.new"
    chmod 644 "${CRON_FILE}.new"
    mv "${CRON_FILE}.new" "${CRON_FILE}"
    echo "[privacy-crons] installed $(job_names | grep -c .) jobs in ${CRON_FILE}; log: ${LOG}"
    echo "[privacy-crons] check one now: sudo bash ${ROOT}/privacy-crons.sh --run cleanup-csrf-tokens"
    ;;
  --remove)
    rm -f "${CRON_FILE}"
    echo "[privacy-crons] removed ${CRON_FILE}"
    ;;
  '')
    echo "[privacy-crons] would write ${CRON_FILE}:"
    cron_lines
    echo "[privacy-crons] nothing changed. Add --install to schedule these jobs."
    ;;
  *) die "unknown option $1" ;;
esac
