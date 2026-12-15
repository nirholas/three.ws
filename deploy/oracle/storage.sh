#!/usr/bin/env bash
#
# Give three.ws somewhere to save files while Cloudflare R2 refuses its key: a
# private bucket in this Oracle tenancy, used through the app's storage fallback
# (api/_lib/storage-fallback.js). Run from the operator machine:
#
#   bash deploy/oracle/storage.sh
#
# What it creates in the tenancy, each only if it does not exist yet:
#   bucket  three-ws-storage       private, no public access
#   group   three-ws-storage
#   user    three-ws-storage-app   no console use
#   policy  three-ws-storage       that group may read this bucket and manage its objects, nothing else
#   key     one S3 access key for that user (a user can hold two)
#
# Then it puts the key in the server's app.env without printing it, checks every
# call the app makes against the bucket, and restarts the app. If the check fails
# app.env is put back as it was and the running app is never touched.
#
# The release on the server must include scripts/storage-fallback-check.mjs.
#
# To undo: set STORAGE_FALLBACK_S3_ENDPOINT aside in /opt/three-ws/app.env and
# restart. Files already saved stay in the bucket.
#
# Environment:
#   OCI        path to the OCI CLI (default: oci, then ~/.oci-cli-venv/bin/oci)
#   HOST       server address (default: the contents of ~/.oci-three-ws-ip)
#   SSH_KEY    default ~/.ssh/oracle_three_ws
#   USER_EMAIL some tenancies require an address on every user; asked for by Oracle's error if so

set -euo pipefail
export SUPPRESS_LABEL_WARNING=True
NAME=three-ws-storage
SERVICE_USER=three-ws-storage-app
OCI="${OCI:-$(command -v oci || echo "$HOME/.oci-cli-venv/bin/oci")}"
HOST="${HOST:-$(cat "$HOME/.oci-three-ws-ip")}"
SSH=(ssh -i "${SSH_KEY:-$HOME/.ssh/oracle_three_ws}" "ubuntu@${HOST}")
log() { printf '[storage] %s\n' "$*"; }
die() { printf '[storage] ERROR: %s\n' "$*" >&2; exit 1; }

conf() { sed -n "s/^$1 *= *//p" "$HOME/.oci/config" | head -1; }
TENANCY="$(conf tenancy)"; REGION="$(conf region)"
[[ -n "${TENANCY}" && -n "${REGION}" ]] || die "no tenancy or region in ~/.oci/config"
"${SSH[@]}" 'sudo test -f /opt/three-ws/current/scripts/storage-fallback-check.mjs' \
  || die "the live release has no scripts/storage-fallback-check.mjs; deploy a newer commit first"

# First id whose name matches, or nothing.
by_name() { "${OCI}" iam "$1" list --all --query "data[?name=='$2'].id | [0]" --raw-output 2>/dev/null | grep -v '^null$' || true; }

NAMESPACE="$("${OCI}" os ns get --query data --raw-output)"
if "${OCI}" os bucket get --name "${NAME}" >/dev/null 2>&1; then
  log "bucket ${NAME} exists"
else
  "${OCI}" os bucket create -c "${TENANCY}" --name "${NAME}" --public-access-type NoPublicAccess >/dev/null
  log "created private bucket ${NAME}"
fi

GROUP_ID="$(by_name group "${NAME}")"
if [[ -z "${GROUP_ID}" ]]; then
  GROUP_ID="$("${OCI}" iam group create --name "${NAME}" --description "three.ws app: the ${NAME} bucket only" --query data.id --raw-output)"
  log "created group ${NAME}"
fi
USER_ID="$(by_name user "${SERVICE_USER}")"
if [[ -z "${USER_ID}" ]]; then
  USER_ID="$("${OCI}" iam user create --name "${SERVICE_USER}" --description "three.ws app storage key. No console use." \
    ${USER_EMAIL:+--email "${USER_EMAIL}"} --query data.id --raw-output)"
  log "created user ${SERVICE_USER}"
fi
"${OCI}" iam group list-users --group-id "${GROUP_ID}" --all --query 'data[].id' 2>/dev/null | grep -q "${USER_ID}" \
  || "${OCI}" iam group add-user --group-id "${GROUP_ID}" --user-id "${USER_ID}" >/dev/null
if [[ -z "$("${OCI}" iam policy list -c "${TENANCY}" --all --query "data[?name=='${NAME}'].id | [0]" --raw-output 2>/dev/null | grep -v '^null$' || true)" ]]; then
  "${OCI}" iam policy create -c "${TENANCY}" --name "${NAME}" --description "The three.ws app may use one bucket" \
    --statements "[\"Allow group ${NAME} to read buckets in tenancy where target.bucket.name='${NAME}'\",\"Allow group ${NAME} to manage objects in tenancy where target.bucket.name='${NAME}'\"]" >/dev/null
  log "created policy ${NAME}"
fi

KEYS="$(mktemp)"; trap 'rm -f "${KEYS}"' EXIT; chmod 600 "${KEYS}"
"${OCI}" iam customer-secret-key create --user-id "${USER_ID}" --display-name "three.ws app $(date -u +%Y-%m-%d)" >"${KEYS}" \
  || die "could not create an access key (a user holds at most two; delete an old one first)"
field() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["data"][sys.argv[2]])' "${KEYS}" "$1"; }

BACKUP="/opt/three-ws/app.env.before-storage-$(date -u +%Y%m%dT%H%M%SZ)"
"${SSH[@]}" "sudo cp -p /opt/three-ws/app.env ${BACKUP}"
# Values travel over stdin, so they never appear in a command line or this output.
put() { "${SSH[@]}" "sudo bash /opt/three-ws/set-env.sh $1 --replace --no-restart"; }
printf '%s' "${NAME}" | put STORAGE_FALLBACK_BUCKET
printf 'https://%s.compat.objectstorage.%s.oraclecloud.com' "${NAMESPACE}" "${REGION}" | put STORAGE_FALLBACK_S3_ENDPOINT
printf '%s' "${REGION}" | put STORAGE_FALLBACK_S3_REGION
field id | put STORAGE_FALLBACK_S3_ACCESS_KEY_ID
field key | put STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY

log "checking the bucket from the server (a new policy can take a few minutes)"
if ! "${SSH[@]}" 'sudo docker run --rm --env-file /opt/three-ws/app.env -v "$(sudo readlink -f /opt/three-ws/current)":/app:ro -w /app node:24 node scripts/storage-fallback-check.mjs --wait 300'; then
  "${SSH[@]}" "sudo cp -p ${BACKUP} /opt/three-ws/app.env"
  die "the bucket check failed; app.env is back as it was and the live site was not touched"
fi
# The whole script runs as root: only root can read /opt/three-ws to find the live commit.
"${SSH[@]}" 'sudo bash -s' <<'REMOTE'
set -euo pipefail
commit="$(basename "$(readlink -f /opt/three-ws/current)")"
SKIP_TUNNEL=1 THREE_WS_COMMIT="${commit}" bash /opt/three-ws/up.sh </dev/null
REMOTE
log "done: models and uploads now save to ${NAME}"
