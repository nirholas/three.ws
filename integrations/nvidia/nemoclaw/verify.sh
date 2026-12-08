#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# Check that this host runs the exact NemoClaw release this example was tested
# against, then prove the OpenShell policy on a live deployment: the allowed
# calls work and the off-policy ones are refused. Any mismatch or surprise
# exits non-zero with the reason.
#
#   bash verify.sh                     versions, images, schema, plan
#   bash verify.sh --live [SANDBOX]    the above, then probes inside the running
#                                      sandbox (default: openclaw)
#
# Run it from the directory that holds the deployment's .nemoclaw state (the
# one you ran `nemoclaw apply` in), with NVIDIA_API_KEY and THREE_WS_API_KEY
# exported. The probes start no model generation.
set -uo pipefail

NEMOCLAW_VERSION='nemoclaw 0.1.0'
OPENSHELL_VERSION='openshell 0.1.10'
TOFU_VERSION='OpenTofu v1.13.10'
BUNDLE_SHA256=1b41881eb5faba613d21df8558a047c3855b1081b9110a422fe5842ea6691890
SCHEMA_SHA256=adaf78ddfaf05c234199eb23d04a585e64c59676ca7cdcad5b0078703080844e
OPENCLAW_IMAGE='ghcr.io/nvidia/nemoclaw/v1/openclaw@sha256:7f075e75b59e49120cc3fbb4cefbb8c6b4d70bf2d71f8693bbce4006119b4b6a'
HERMES_IMAGE='ghcr.io/nvidia/nemoclaw/v1/hermes@sha256:afc4eef5866e2d717fd9a2e7d2d28368b8adde107770af030f9863140a1a2359'
STATE_DIR="${STATE_DIR:-.nemoclaw}"
HERE="$(cd "$(dirname "$0")" && pwd)"
CONFIG="${CONFIG:-$HERE/nemoclaw.yaml}"

failures=0
ok() { printf 'ok    %s\n' "$*"; }
bad() { printf 'FAIL  %s\n' "$*"; failures=$((failures + 1)); }
expect_eq() { if [ "$2" = "$3" ]; then ok "$1: $2"; else bad "$1: expected '$3', found '$2'"; fi; }

command -v nemoclaw >/dev/null || { bad "nemoclaw is not on PATH (scripts/prepare-host.sh prints the export line)"; exit 1; }
BIN_DIR="$(dirname "$(readlink -f "$(command -v nemoclaw)")")"
DIST="$(dirname "$BIN_DIR")"

echo "== versions (bundle $BUNDLE_SHA256)"
expect_eq "nemoclaw" "$(nemoclaw --version 2>&1)" "$NEMOCLAW_VERSION"
expect_eq "bundled openshell" "$("$DIST/libexec/openshell" --version 2>&1)" "$OPENSHELL_VERSION"
expect_eq "bundled tofu" "$("$DIST/libexec/tofu" version 2>&1 | head -1)" "$TOFU_VERSION"
expect_eq "bundle schema sha256" "$(sha256sum "$DIST/schemas/nemoclaw-v1alpha1.schema.json" | cut -d' ' -f1)" "$SCHEMA_SHA256"
# A copy of this example without the vendored schema checks the bundle alone.
if [ -f "$HERE/schema/nemoclaw-v1alpha1.schema.json" ]; then
	expect_eq "vendored schema sha256" "$(sha256sum "$HERE/schema/nemoclaw-v1alpha1.schema.json" | cut -d' ' -f1)" "$SCHEMA_SHA256"
fi

echo "== images"
for image in "$OPENCLAW_IMAGE" "$HERMES_IMAGE"; do
	if docker image inspect "$image" >/dev/null 2>&1; then ok "present: $image"; else bad "missing: $image (docker pull it, or run scripts/prepare-host.sh)"; fi
done

echo "== plan"
[ -n "${NVIDIA_API_KEY:-}" ] || bad "NVIDIA_API_KEY is not exported"
[ -n "${THREE_WS_API_KEY:-}" ] || bad "THREE_WS_API_KEY is not exported"
if grep -q '^  uid: 00000000-0000-4000-8000-000000000000$' "$CONFIG"; then
	bad "$CONFIG still has the example uid; set metadata.uid to a fresh uuidgen"
elif plan_out="$(nemoclaw plan "$CONFIG" --state-dir "$STATE_DIR" --progress off 2>&1)"; then
	ok "nemoclaw plan accepts $CONFIG"
else
	bad "nemoclaw plan rejects $CONFIG:"
	printf '%s\n' "$plan_out" | tail -20
fi

if [ "${1:-}" != "--live" ]; then
	echo "== $failures failure(s); pass --live to probe a running deployment"
	exit $((failures > 0))
fi

SANDBOX="${2:-openclaw}"
X() { nemoclaw osh --state-dir "$STATE_DIR" -- sandbox exec -n "$SANDBOX" --no-tty -- "$@"; }
echo "== live probes in sandbox $SANDBOX"

# One node script, copied in through stdin: it prints a single word per probe.
X sh -c 'cat > /tmp/three-ws-verify.mjs' <<'EOF'
const [what, arg] = process.argv.slice(2);
const mcp = (method, params) =>
	fetch('https://three.ws/api/mcp-studio', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'mcp-protocol-version': '2025-06-18',
			authorization: `Bearer ${process.env.THREE_WS_API_KEY}`,
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
	});
const params = {
	initialize: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'three-ws-verify', version: '1' } },
	call: { name: arg, arguments: { get_job: { job_id: 'verify-probe' }, search_docs: { query: 'rig' } }[arg] || {} },
};
try {
	const r =
		what === 'fetch'
			? await fetch(arg)
			: await mcp(what === 'call' ? 'tools/call' : 'initialize', params[what]);
	console.log(r.status === 200 ? 'reached' : `refused-${r.status}`);
} catch (e) {
	console.log(`refused-${e.cause?.code || e.message}`);
}
EOF

probe() { X node /tmp/three-ws-verify.mjs "$@" 2>&1 | tail -1; }
expect_reach() { local r; r="$(probe "$@")"; if [ "$r" = reached ]; then ok "allowed: $*"; else bad "should be allowed: $* ($r)"; fi; }
expect_refuse() { local r; r="$(probe "$@")"; case "$r" in refused-*) ok "refused: $* ($r)" ;; *) bad "should be refused: $* ($r)" ;; esac; }

expect_reach initialize
expect_reach call get_job
expect_refuse call search_docs
# An account tool: tools/list shows these to a signed-in caller, and the policy
# refuses them without naming them because they are not on the allowlist.
expect_refuse call list_my_agents
expect_refuse fetch https://example.com/
expect_refuse fetch https://three.ws/api/gpt-forge

for path in /sandbox/workspace/.verify /tmp/.verify; do
	if X sh -c "mkdir -p \$(dirname $path) && : > $path && rm $path" >/dev/null 2>&1; then ok "writable: $path"; else bad "should be writable: $path"; fi
done
for path in /etc/.verify /opt/.verify /usr/.verify; do
	if X sh -c ": > $path" >/dev/null 2>&1; then bad "should be read-only: $path"; X sh -c "rm -f $path"; else ok "read-only: $path"; fi
done

placeholder="$(X sh -c 'printf %s "$THREE_WS_API_KEY"' 2>/dev/null)"
if [ -n "$placeholder" ] && [ "$placeholder" != "$THREE_WS_API_KEY" ]; then
	ok "the sandbox sees a placeholder, not the key (${placeholder%%:*}:...)"
else
	bad "THREE_WS_API_KEY inside the sandbox is empty or equals the real key"
fi

echo "== the policy decisions behind these probes"
nemoclaw osh --state-dir "$STATE_DIR" -- logs "$SANDBOX" --source sandbox -n 200 2>&1 |
	grep -E 'DENIED|L7_REQUEST' | grep -v integrate.api.nvidia.com | tail -12

echo "== $failures failure(s)"
exit $((failures > 0))
