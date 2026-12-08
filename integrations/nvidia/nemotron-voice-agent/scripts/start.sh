#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# One command: NVIDIA's Nemotron Voice Agent blueprint with a three.ws face.
#
#   NVIDIA_API_KEY=nvapi-... integrations/nvidia/nemotron-voice-agent/scripts/start.sh [blueprint-dir]
#
# - Clones the blueprint at the tested tag into blueprint-dir when it is not
#   there yet (default: ./nemotron-voice-agent).
# - Installs its locked dependencies with uv, applies the overlay
#   (scripts/apply.py) and installs pipecat-threews into its .venv.
# - Starts the blueprint's own server, nva-pipecat, on hosted NVIDIA endpoints
#   (SERVICE_RECIPE=cloud: no GPU needed) with the threews-face example
#   selected, over plain HTTP on 127.0.0.1.
# - Serves the face page and prints its URL. Ctrl-C stops both.
#
# Environment: NVIDIA_API_KEY (or put it in the blueprint's .env),
# PORT (default 7860), WEB_PORT (default 8765), BLUEPRINT_REF (default v2.4.0).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WEB="$(cd "$HERE/../web" && pwd)"
BLUEPRINT="${1:-$PWD/nemotron-voice-agent}"
PORT="${PORT:-7860}"
WEB_PORT="${WEB_PORT:-8765}"
BLUEPRINT_REF="${BLUEPRINT_REF:-v2.4.0}"
REPO="https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent.git"

need() {
	command -v "$1" >/dev/null 2>&1 || {
		echo "start.sh: $1 is required. $2" >&2
		exit 1
	}
}
need git "Install git."
need uv "Install uv: https://docs.astral.sh/uv/getting-started/installation/"
need python3 "Install Python 3."

if [ ! -f "$BLUEPRINT/examples_registry.yaml" ]; then
	echo "Cloning the blueprint ($BLUEPRINT_REF) into $BLUEPRINT"
	git clone --quiet --depth 1 --branch "$BLUEPRINT_REF" "$REPO" "$BLUEPRINT"
fi

cd "$BLUEPRINT"
if [ -z "${NVIDIA_API_KEY:-}" ] && ! grep -qs '^NVIDIA_API_KEY=..*' .env; then
	echo "start.sh: set NVIDIA_API_KEY (a key from build.nvidia.com) or add it to $BLUEPRINT/.env" >&2
	exit 1
fi

echo "Installing the blueprint's locked dependencies"
uv sync --locked --quiet
uv run --no-sync python "$HERE/apply.py" .

python3 -m http.server "$WEB_PORT" --bind 127.0.0.1 --directory "$WEB" >/dev/null 2>&1 &
WEB_PID=$!
trap 'kill "$WEB_PID" 2>/dev/null || true' EXIT INT TERM

cat <<EOF

  Face page:   http://127.0.0.1:$WEB_PORT/?server=http://127.0.0.1:$PORT
  Blueprint:   http://127.0.0.1:$PORT (threews-face example)

  Open the face page, press "Connect and talk" and allow the microphone.
  Pick another avatar with ?avatar=<GLB URL> or ?agent=<three.ws agent id>.

EOF

SERVICE_RECIPE=cloud EXAMPLE_SELECTION=threews-face PIPELINE_TLS=false \
	uv run --no-sync nva-pipecat --host 127.0.0.1 --port "$PORT"
