#!/usr/bin/env bash
#
# tls-policy.sh: attach a TLS 1.2+ / AEAD-only SSL policy to the three.ws HTTPS
# load balancer, then prove it from the outside.
#
# Why: with no SSL policy attached, Google's global LB serves its COMPATIBLE
# default, which still completes TLS 1.0 and 1.1 handshakes and TLS 1.2 with
# SHA-1 CBC suites (measured 2026-12-03 on both 136.68.246.178 and
# 136.82.11.20). The NSA advisory "Immediate Actions to Push Toward
# Post-Quantum" (Dec 2026, section 2) and RFC 8996 call for removing them.
# RESTRICTED keeps only ECDHE with AES-GCM or ChaCha20-Poly1305 on TLS 1.2 and
# every TLS 1.3 suite. The policy also sets post-quantum key exchange to
# ENABLED. Google's DEFAULT value tracks Google's rollout and DEFERRED turns it
# off; ENABLED pins hybrid X25519MLKEM768 on regardless (NSA PP-26-4956
# action 2; set live 2026-12-10). Clients cut off: those from before about 2014
# (Android 4.3, IE 10).
#
# Idempotent: creates or updates the policy, attaches it, then polls
# `npm run check:tls` against the LB's own IP until the edge passes (policy
# changes reach every Google Front End in a few minutes).
#
# Usage:
#   ./scripts/gcp/tls-policy.sh                                  # the live LB in aerial-vehicle-466722-p5
#   ACCOUNT=<admin> PROJECT_ID=<other project> ./scripts/gcp/tls-policy.sh
#
# Env:
#   PROJECT_ID   default aerial-vehicle-466722-p5
#   ACCOUNT      gcloud account that administers PROJECT_ID (optional)
#   POLICY       default three-ws-tls
#   PROXY        default three-ws-https-proxy
#   RULE         HTTPS forwarding rule whose IP is verified, default three-ws-https
#   PROFILE      default RESTRICTED
#   MIN_TLS      default 1.2
#   PQ_KEX       post-quantum key exchange: ENABLED (default), DEFAULT or DEFERRED
#   VERIFY_MINUTES  how long to wait for the edge to pass, default 10
#
# Rollback (back to Google's default COMPATIBLE behaviour):
#   gcloud compute target-https-proxies update three-ws-https-proxy --clear-ssl-policy --global --project <P>
#
# Runbook: docs/ops/gcp-production.md ("TLS policy").

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-aerial-vehicle-466722-p5}"
POLICY="${POLICY:-three-ws-tls}"
PROXY="${PROXY:-three-ws-https-proxy}"
RULE="${RULE:-three-ws-https}"
PROFILE="${PROFILE:-RESTRICTED}"
MIN_TLS="${MIN_TLS:-1.2}"
PQ_KEX="${PQ_KEX:-ENABLED}"
VERIFY_MINUTES="${VERIFY_MINUTES:-10}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

G=(--project "$PROJECT_ID" --quiet)
[[ -n "${ACCOUNT:-}" ]] && G+=(--account "$ACCOUNT")

echo "== project $PROJECT_ID: policy $POLICY ($PROFILE, TLS >= $MIN_TLS, post-quantum $PQ_KEX) on proxy $PROXY"

if gcloud compute ssl-policies describe "$POLICY" --global "${G[@]}" >/dev/null 2>&1; then
	gcloud compute ssl-policies update "$POLICY" --global --profile "$PROFILE" --min-tls-version "$MIN_TLS" \
		--post-quantum-key-exchange "$PQ_KEX" "${G[@]}"
	echo "   updated ssl-policy $POLICY"
else
	gcloud compute ssl-policies create "$POLICY" --global --profile "$PROFILE" --min-tls-version "$MIN_TLS" \
		--post-quantum-key-exchange "$PQ_KEX" --description "three.ws edge: TLS 1.2+, AEAD only (scripts/gcp/tls-policy.sh)" "${G[@]}"
	echo "   created ssl-policy $POLICY"
fi

current="$(gcloud compute target-https-proxies describe "$PROXY" --global --format='value(sslPolicy.basename())' "${G[@]}")"
if [[ "$current" == "$POLICY" ]]; then
	echo "   $PROXY already uses $POLICY"
else
	gcloud compute target-https-proxies update "$PROXY" --global --ssl-policy "$POLICY" --global-ssl-policy "${G[@]}"
	echo "   attached $POLICY to $PROXY (was: ${current:-none})"
fi

ip="$(gcloud compute forwarding-rules describe "$RULE" --global --format='value(IPAddress)' "${G[@]}")"
echo "== verifying the edge at $ip (up to ${VERIFY_MINUTES}m while the policy propagates)"
deadline=$(( $(date +%s) + VERIFY_MINUTES * 60 ))
out="$(mktemp)"
trap 'rm -f "$out"' EXIT
while true; do
	if node "$ROOT/scripts/check-tls-posture.mjs" three.ws www.three.ws --connect "$ip" >"$out" 2>&1; then
		cat "$out"
		echo "== PASS: $PROJECT_ID edge refuses TLS 1.0/1.1 and CBC, and negotiates X25519MLKEM768"
		exit 0
	fi
	if (( $(date +%s) >= deadline )); then
		cat "$out"
		echo "== still failing after ${VERIFY_MINUTES}m; re-run npm run check:tls -- three.ws --connect $ip before acting" >&2
		exit 1
	fi
	sleep 30
done
