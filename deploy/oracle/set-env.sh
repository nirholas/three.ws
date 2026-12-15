#!/usr/bin/env bash
#
# Set one variable in the app environment and restart the app with it. Run ON the
# server as root. The value is never printed and never appears in the command line:
#
#   sudo bash /opt/three-ws/set-env.sh THREE_QUOTE_SECRET --generate   # new random secret
#   sudo bash /opt/three-ws/set-env.sh S3_SECRET_ACCESS_KEY            # type or paste it when asked
#
# `docker restart` keeps the old environment, so this re-runs up.sh for the release
# that is already live, which recreates the container (a few seconds of downtime).
#
# Options:
#   --generate    use 48 random bytes, base64url, instead of asking
#   --replace     overwrite a variable that already has a value
#   --no-restart  only edit the file (set several variables, then restart on the last)
#
# The previous file is kept next to it as app.env.bak-<time>, mode 600.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
ENV_FILE="${ROOT}/app.env"
die() { printf '[set-env] ERROR: %s\n' "$*" >&2; exit 1; }

KEY="" GENERATE=0 REPLACE=0 RESTART=1
for arg in "$@"; do
  case "${arg}" in
    --generate) GENERATE=1 ;;
    --replace) REPLACE=1 ;;
    --no-restart) RESTART=0 ;;
    -*) die "unknown option ${arg}" ;;
    *) [[ -z "${KEY}" ]] || die "one variable at a time; the value is read from the prompt, not the command line"; KEY="${arg}" ;;
  esac
done

[[ "${KEY}" =~ ^[A-Z][A-Z0-9_]*$ ]] || die "usage: set-env.sh NAME [--generate] [--replace] [--no-restart]"
[[ -f "${ENV_FILE}" ]] || die "${ENV_FILE} is missing"
if grep -q "^${KEY}=." "${ENV_FILE}" && (( ! REPLACE )); then
  die "${KEY} already has a value; add --replace to overwrite it"
fi

if (( GENERATE )); then
  VALUE="$(head -c 48 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
elif [[ -t 0 ]]; then
  read -rsp "Value for ${KEY} (hidden): " VALUE; echo
else
  IFS= read -r VALUE || [[ -n "${VALUE}" ]]
fi
# A pasted secret with a stray space or line ending is rejected by the service it is for.
VALUE="${VALUE#"${VALUE%%[![:space:]]*}"}"
VALUE="${VALUE%"${VALUE##*[![:space:]]}"}"
[[ -n "${VALUE}" ]] || die "empty value; nothing changed"

cp -p "${ENV_FILE}" "${ENV_FILE}.bak-$(date -u +%Y%m%dT%H%M%SZ)"
NEXT="$(mktemp "${ENV_FILE}.XXXXXX")"
trap 'rm -f "${NEXT}"' EXIT
grep -v "^${KEY}=" "${ENV_FILE}" > "${NEXT}" || true
[[ ! -s "${NEXT}" || -z "$(tail -c1 "${NEXT}")" ]] || echo >> "${NEXT}"
printf '%s=%s\n' "${KEY}" "${VALUE}" >> "${NEXT}"
chmod 600 "${NEXT}"
mv "${NEXT}" "${ENV_FILE}"
echo "[set-env] ${KEY} is set (${#VALUE} characters)"

if (( RESTART )); then
  COMMIT="$(basename "$(readlink -f "${ROOT}/current")")"
  [[ "${COMMIT}" =~ ^[0-9a-f]{40}$ ]] || die "${ROOT}/current does not point at a release; restart with up.sh yourself"
  SKIP_TUNNEL=1 THREE_WS_COMMIT="${COMMIT}" bash "${ROOT}/up.sh"
fi
