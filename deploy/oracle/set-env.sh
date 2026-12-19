#!/usr/bin/env bash
#
# Set one variable in the app environment and restart the app with it. Run ON the
# server as root. The value is never printed and never appears in the command line:
#
#   sudo bash /opt/three-ws/set-env.sh THREE_QUOTE_SECRET --generate   # new random secret
#   sudo bash /opt/three-ws/set-env.sh S3_SECRET_ACCESS_KEY            # type or paste it when asked
#   sudo bash /opt/three-ws/set-env.sh X402_XLAYER_RELAYER_KEY --generate-evm-key --replace
#
# `docker restart` keeps the old environment, so this re-runs up.sh for the release
# that is already live, which recreates the container (a few seconds of downtime).
#
# Options:
#   --generate    use 48 random bytes, base64url, instead of asking
#   --generate-evm-key  make a new EVM wallet, store its key and print only its address
#   --replace     overwrite a variable that already has a value
#   --no-restart  only edit the file (set several variables, then restart on the last)
#
# The previous file is kept next to it as app.env.bak-<time>, mode 600.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
ENV_FILE="${ROOT}/app.env"
die() { printf '[set-env] ERROR: %s\n' "$*" >&2; exit 1; }

KEY="" GENERATE=0 EVM=0 REPLACE=0 RESTART=1
for arg in "$@"; do
  case "${arg}" in
    --generate) GENERATE=1 ;;
    --generate-evm-key) EVM=1 ;;
    --replace) REPLACE=1 ;;
    --no-restart) RESTART=0 ;;
    -*) die "unknown option ${arg}" ;;
    *) [[ -z "${KEY}" ]] || die "one variable at a time; the value is read from the prompt, not the command line"; KEY="${arg}" ;;
  esac
done

[[ "${KEY}" =~ ^[A-Z][A-Z0-9_]*$ ]] || die "usage: set-env.sh NAME [--generate | --generate-evm-key] [--replace] [--no-restart]"
# Owner rule 2026-12-19: Grok runs only on the team's own machine until every
# feature is tested, and an env line added by accident must not turn it on.
# The app ignores these names anyway (api/_lib/xai-key-gate.js); this stops the
# key from ever landing on the server.
case "${KEY}" in
  GROK_API_KEY | XAI_API_KEY | XAI_INTERNAL_KEY)
    die "${KEY} is an xAI key, and xAI keys do not go on this server (owner rule 2026-12-19). Internal testing runs on the team's own machine: docs/ops/grok-internal-testing.md" ;;
esac
[[ -f "${ENV_FILE}" ]] || die "${ENV_FILE} is missing"
if grep -q "^${KEY}=." "${ENV_FILE}" && (( ! REPLACE )); then
  die "${KEY} already has a value; add --replace to overwrite it"
fi

ADDRESS=""
if (( EVM )); then
  # viem comes from the live release; the container gets no network and no environment.
  read -r VALUE ADDRESS < <(docker run --rm --network none -v "$(readlink -f "${ROOT}/current")":/app:ro -w /app node:24 \
    node --input-type=module -e 'import { generatePrivateKey, privateKeyToAddress } from "viem/accounts"; const k = generatePrivateKey(); console.log(k, privateKeyToAddress(k));') || true
  [[ "${VALUE:-}" =~ ^0x[0-9a-f]{64}$ && "${ADDRESS}" =~ ^0x[0-9a-fA-F]{40}$ ]] || die "could not generate a wallet; nothing changed"
elif (( GENERATE )); then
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
[[ -z "${ADDRESS}" ]] || echo "[set-env] its wallet address is ${ADDRESS}"

if (( RESTART )); then
  COMMIT="$(basename "$(readlink -f "${ROOT}/current")")"
  [[ "${COMMIT}" =~ ^[0-9a-f]{40}$ ]] || die "${ROOT}/current does not point at a release; restart with up.sh yourself"
  SKIP_TUNNEL=1 THREE_WS_COMMIT="${COMMIT}" bash "${ROOT}/up.sh"
fi
