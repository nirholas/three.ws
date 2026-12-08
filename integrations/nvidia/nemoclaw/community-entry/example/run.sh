#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# The worked example: ask the deployed agent for a low-poly treasure chest,
# then check its answer against the file it saved, and keep a redacted
# transcript. One run starts one model generation on the three.ws free lane.
#
#   nemoclaw apply nemoclaw.yaml --output json > apply.json
#   bash /path/to/integrations/nvidia/nemoclaw/example/run.sh [OUT_DIR]
#
# Run it from the deployment directory (the one with apply.json and the
# .nemoclaw state). Writes result.json, check.json and transcript.md to OUT_DIR
# (default: example-run-<UTC time>). Each invoke continues the runtime's one
# conversation; for a fresh one, `nemoclaw destroy` and apply again.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
STATE_DIR="${STATE_DIR:-.nemoclaw}"
SANDBOX=openclaw
OUT="${1:-example-run-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$OUT"
X() { nemoclaw osh --state-dir "$STATE_DIR" -- sandbox exec -n "$SANDBOX" --no-tty -- "$@"; }

agent="$(jq -er ".agents.$SANDBOX.agent" apply.json)"
runtime="$(jq -er ".agents.$SANDBOX.runtimeId" apply.json)"
X sh -c 'cat > /tmp/glbcheck.py' <"$HERE/../scripts/glbcheck.py"
X sh -c 'cat > /tmp/transcript.py' <"$HERE/../scripts/transcript.py"
X sh -c 'touch /tmp/run-start'

start=$(date +%s)
jq -Rs 'rtrimstr("\n")' "$HERE/prompt.txt" |
	X fabric-agent-ctl invoke --agent "$agent" --runtime-id "$runtime" --input - >"$OUT/result.json"
echo "invoke finished in $(($(date +%s) - start)) s: $(jq -c '{status: .result.status, error: .result.error.code}' "$OUT/result.json")"
jq -r '.result.output.response // empty' "$OUT/result.json" | tail -20

saved="$(X sh -c "find /sandbox/workspace -maxdepth 1 -name '*.glb' -newer /tmp/run-start -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2")"
if [ -n "$saved" ]; then
	X python3 /tmp/glbcheck.py "$saved" | tee "$OUT/check.json"
else
	echo "no new .glb in /sandbox/workspace" | tee "$OUT/check.json"
fi
session="$(jq -r '.result.session_ref.session_id // empty' "$OUT/result.json")"
X python3 /tmp/transcript.py $session >"$OUT/transcript.md"
echo "wrote $OUT/result.json, $OUT/check.json, $OUT/transcript.md"
