#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# Prove the overlay applies to an untouched blueprint and that the face works
# there, from nothing:
#
#   integrations/nvidia/nemotron-voice-agent/scripts/verify.sh
#
# 1. Clones the blueprint at the tested tag into a fresh temporary directory
#    and installs its locked dependencies.
# 2. Applies the overlay with scripts/apply.py, then applies it a second time
#    to prove it is idempotent.
# 3. Checks that no blueprint file other than examples_registry.yaml changed,
#    and lints the added module with the blueprint's own ruff settings.
# 4. Runs the overlay tests (tests/) inside the blueprint's environment.
# 5. With NVIDIA_API_KEY set, starts the blueprint's server with the face
#    example selected and opens a session against it.
# 6. Removes the overlay with --remove and checks the tree is back to the tag.
#
# Environment: NVIDIA_API_KEY (optional, enables step 5), BLUEPRINT_REF
# (default v2.4.0), KEEP=1 to keep the temporary directory for inspection.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BLUEPRINT_REF="${BLUEPRINT_REF:-v2.4.0}"
REPO="https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent.git"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/nva-face-verify.XXXXXX")"
SERVER_PID=""

cleanup() {
	if [ -n "$SERVER_PID" ]; then
		kill "$SERVER_PID" 2>/dev/null || true
		wait "$SERVER_PID" 2>/dev/null || true
	fi
	if [ "${KEEP:-0}" = "1" ]; then
		echo "Kept $WORK"
	else
		rm -rf "$WORK"
	fi
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() {
	echo "verify.sh: FAIL: $*" >&2
	exit 1
}

for tool in git uv python3 curl; do
	command -v "$tool" >/dev/null 2>&1 || fail "$tool is required"
done

BP="$WORK/nemotron-voice-agent"
step "Clone $BLUEPRINT_REF into $BP"
git clone --quiet --depth 1 --branch "$BLUEPRINT_REF" "$REPO" "$BP" 2>/dev/null
cd "$BP"
echo "commit $(git rev-parse HEAD)"

step "Install the blueprint's locked dependencies"
uv sync --locked --quiet

step "Apply the overlay"
uv run --no-sync python "$HERE/apply.py" .
uv run --no-sync python "$HERE/apply.py" . >/dev/null
[ "$(grep -c '^    threews-face:$' examples_registry.yaml)" = "1" ] || fail "the registry entry is not there exactly once after two applies"

step "Only the registry changed among the blueprint's own files"
changed="$(git status --porcelain --untracked-files=no)"
[ "$changed" = " M examples_registry.yaml" ] || fail "unexpected tracked changes: $changed"
added="$(git status --porcelain --untracked-files=all | grep '^??' | sed 's/^?? //' | grep -v '__pycache__' || true)"
echo "$added"
echo "$added" | grep -qv '^src/nemotron_voice_agent/pipecat/examples/threews_face/' && fail "files added outside the overlay module"

step "Lint the added module with the blueprint's ruff settings"
uvx --quiet ruff check src/nemotron_voice_agent/pipecat/examples/threews_face
uvx --quiet ruff format --check src/nemotron_voice_agent/pipecat/examples/threews_face

step "Run the overlay tests"
uv pip install --quiet --python .venv/bin/python pytest-asyncio
.venv/bin/python -m pytest -q -p no:cacheprovider "$ROOT/tests"

if [ -n "${NVIDIA_API_KEY:-}" ]; then
	step "Start the blueprint with the face example and open a session"
	port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
	SERVICE_RECIPE=cloud EXAMPLE_SELECTION=threews-face PIPELINE_TLS=false \
		.venv/bin/nva-pipecat --host 127.0.0.1 --port "$port" >"$WORK/server.log" 2>&1 &
	SERVER_PID=$!
	for _ in $(seq 1 120); do
		curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break
		kill -0 "$SERVER_PID" 2>/dev/null || {
			tail -40 "$WORK/server.log" >&2
			fail "the server exited during startup"
		}
		sleep 1
	done
	curl -fsS "http://127.0.0.1:$port/health" >/dev/null || fail "the server never answered /health"
	start="$(curl -fsS -X POST -H 'content-type: application/json' \
		-d '{"pipeline_mode":"threews-face"}' "http://127.0.0.1:$port/api/start")"
	echo "$start"
	echo "$start" | grep -q '"webrtcUrl"' || fail "/api/start did not return a WebRTC URL"
	kill "$SERVER_PID" 2>/dev/null || true
	wait "$SERVER_PID" 2>/dev/null || true
	SERVER_PID=""
else
	step "Skipping the live session check (NVIDIA_API_KEY is not set)"
fi

step "Remove the overlay"
uv run --no-sync python "$HERE/apply.py" --remove .
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "the registry did not return to the tag after --remove"
[ ! -e src/nemotron_voice_agent/pipecat/examples/threews_face ] || fail "the overlay module is still there after --remove"

printf '\nverify.sh: PASS (blueprint %s)\n' "$BLUEPRINT_REF"
