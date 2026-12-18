#!/usr/bin/env bash
# One scheduled pass over every externally hosted three.ws distribution:
#   1. nirholas/three-ws-agent  merged with Hermes Agent upstream, overlay refreshed, verified
#   2. nirholas/three-ws-gemini mirrored from integrations/gemini/three-ws and tagged
#
# Nothing schedules this any more: the daily Cloud Build job ended when the Google Cloud
# project closed on 2026-12-10. Run it by hand with PUSH=1 and a GITHUB_TOKEN that can
# push to both repos; without PUSH=1 it is a dry run.

set -euo pipefail
export GIT_TERMINAL_PROMPT=0

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export THREE_WS_DIR="${THREE_WS_DIR:-$(cd "$HERE/../.." && pwd)}"
WORK_ROOT="${WORK_ROOT:-$(mktemp -d)}"

WORK_DIR="$WORK_ROOT/hermes" bash "$HERE/sync-hermes.sh"
WORK_DIR="$WORK_ROOT/gemini" bash "$HERE/publish-extension.sh" \
	"$THREE_WS_DIR/integrations/gemini/three-ws" \
	"${GEMINI_REPO_URL:-https://github.com/nirholas/three-ws-gemini.git}" \
	gemini-extension.json
