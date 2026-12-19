#!/usr/bin/env bash
#
# Copied unchanged from nirholas/three.ws deploy/oracle/tunnel-route.sh (same owner).
#
# Give a container on the server its own public hostname on the site's Cloudflare
# Tunnel: add an ingress rule (hostname -> service) to the tunnel's remote config
# and a proxied CNAME for the hostname. Run on the operator machine, not the server:
#
#   CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh mp.three.ws http://multiplayer:2567
#   CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh --remove mp.three.ws
#
# The token needs Account > Cloudflare Tunnel: Edit and Zone > DNS: Edit for the
# hostname's zone. TUNNEL_NAME defaults to three-ws-origin. Running it again with
# the same arguments changes nothing. New rules go before the final catch-all,
# and the existing rules keep their order.

set -euo pipefail

TUNNEL_NAME="${TUNNEL_NAME:-three-ws-origin}"
API="https://api.cloudflare.com/client/v4"

die() { printf '[tunnel-route] ERROR: %s\n' "$*" >&2; exit 1; }
log() { printf '[tunnel-route] %s\n' "$*"; }

REMOVE=0
if [[ "${1:-}" == "--remove" ]]; then REMOVE=1; shift; fi
HOST="${1:-}"
SERVICE="${2:-}"
[[ -n "${CF_API_TOKEN:-}" && -n "${CF_ACCOUNT_ID:-}" ]] || die "set CF_API_TOKEN and CF_ACCOUNT_ID"
[[ "${HOST}" =~ ^[a-z0-9.-]+\.[a-z]+$ ]] || die "usage: tunnel-route.sh [--remove] HOSTNAME [SERVICE]"
(( REMOVE )) || [[ "${SERVICE}" =~ ^https?://[a-z0-9.-]+(:[0-9]+)?$ ]] || die "SERVICE must look like http://name:port"
command -v python3 >/dev/null || die "python3 is required"

cf() { curl -fsS -H "Authorization: Bearer ${CF_API_TOKEN}" -H 'content-type: application/json' "$@"; }

tunnel_id="$(cf "${API}/accounts/${CF_ACCOUNT_ID}/cfd_tunnel?name=${TUNNEL_NAME}&is_deleted=false" \
  | python3 -c 'import sys, json; r = json.load(sys.stdin)["result"]; print(r[0]["id"] if r else "")')"
[[ -n "${tunnel_id}" ]] || die "no tunnel named ${TUNNEL_NAME}"

# --- ingress rule -----------------------------------------------------------------
current="$(cf "${API}/accounts/${CF_ACCOUNT_ID}/cfd_tunnel/${tunnel_id}/configurations")"
next="$(printf '%s' "${current}" | python3 -c '
import json, sys
host, service, remove = sys.argv[1], sys.argv[2], sys.argv[3] == "1"
config = json.load(sys.stdin)["result"]["config"] or {}
ingress = config.get("ingress") or [{"service": "http_status:404"}]
rules = [r for r in ingress if r.get("hostname")]
catch_all = [r for r in ingress if not r.get("hostname")] or [{"service": "http_status:404"}]
mine = [r for r in rules if r["hostname"] == host]
if remove:
    if not mine:
        print(""); sys.exit()
    rules = [r for r in rules if r["hostname"] != host]
else:
    if mine and mine[0].get("service") == service:
        print(""); sys.exit()
    if mine:
        mine[0]["service"] = service
    else:
        rules.append({"hostname": host, "service": service, "originRequest": {}})
config["ingress"] = rules + catch_all[-1:]
print(json.dumps({"config": config}))
' "${HOST}" "${SERVICE}" "${REMOVE}")"
if [[ -z "${next}" ]]; then
  log "tunnel ${TUNNEL_NAME}: ${HOST} already $( (( REMOVE )) && echo absent || echo "routes to ${SERVICE}")"
else
  cf -X PUT --data "${next}" "${API}/accounts/${CF_ACCOUNT_ID}/cfd_tunnel/${tunnel_id}/configurations" >/dev/null
  log "tunnel ${TUNNEL_NAME}: ${HOST} $( (( REMOVE )) && echo removed || echo "-> ${SERVICE}")"
fi

# --- DNS --------------------------------------------------------------------------
zone=""
candidate="${HOST}"
while [[ "${candidate}" == *.* ]]; do
  zone="$(cf "${API}/zones?name=${candidate}" | python3 -c 'import sys, json; r = json.load(sys.stdin)["result"]; print(r[0]["id"] if r else "")')"
  [[ -n "${zone}" ]] && break
  candidate="${candidate#*.}"
done
[[ -n "${zone}" ]] || die "this token cannot see a zone for ${HOST}"

record="$(cf "${API}/zones/${zone}/dns_records?name=${HOST}" \
  | python3 -c 'import sys, json; r = json.load(sys.stdin)["result"]; print((r[0]["id"] + " " + r[0]["type"] + " " + r[0]["content"]) if r else "")')"
target="${tunnel_id}.cfargotunnel.com"
if (( REMOVE )); then
  if [[ -n "${record}" && "${record}" == *" CNAME ${target}" ]]; then
    cf -X DELETE "${API}/zones/${zone}/dns_records/${record%% *}" >/dev/null
    log "DNS: removed ${HOST}"
  fi
  exit 0
fi
if [[ -z "${record}" ]]; then
  cf -X POST --data "{\"type\":\"CNAME\",\"name\":\"${HOST}\",\"content\":\"${target}\",\"proxied\":true,\"comment\":\"${TUNNEL_NAME}\"}" \
    "${API}/zones/${zone}/dns_records" >/dev/null
  log "DNS: ${HOST} CNAME -> the tunnel (proxied)"
elif [[ "${record}" == *" CNAME ${target}" ]]; then
  log "DNS: ${HOST} already points at the tunnel"
else
  die "DNS: ${HOST} already exists and points elsewhere (${record#* }); not touching it"
fi
