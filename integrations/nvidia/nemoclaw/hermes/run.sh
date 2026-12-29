#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# Deploy the three.ws Hermes skills in NemoClaw's Hermes Agent harness under
# the least-privilege policy:
#   1. copy nemoclaw-hermes.yaml into the working directory with a fresh uid
#      (kept on the next run, so a re-apply updates the same deployment),
#   2. create the read-only skills volume from integrations/hermes/three-ws/skills
#      with the two labels OpenShell's Docker driver requires before a sandbox
#      may mount it (the workspace label is "nc-" plus the first 16 hex digits
#      of sha256(metadata.uid), the OpenShell workspace NemoClaw creates),
#   3. nemoclaw apply, writing apply.json.
#
#   cd <an empty working directory>
#   bash /path/to/integrations/nvidia/nemoclaw/hermes/run.sh [SKILLS_DIR]
#
# SKILLS_DIR defaults to integrations/hermes/three-ws/skills in this checkout.
# Needs docker, jq, uuidgen and nemoclaw on PATH, and NVIDIA_API_KEY and
# THREE_WS_API_KEY exported.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SKILLS="$(cd "${1:-$HERE/../../../hermes/three-ws/skills}" && pwd)"
VOLUME=three-ws-hermes-skills
CONFIG=nemoclaw-hermes.yaml
IMAGE='ghcr.io/nvidia/nemoclaw/v1/hermes@sha256:afc4eef5866e2d717fd9a2e7d2d28368b8adde107770af030f9863140a1a2359'

: "${NVIDIA_API_KEY:?export NVIDIA_API_KEY}"
: "${THREE_WS_API_KEY:?export THREE_WS_API_KEY}"
for skill in "$SKILLS"/*/; do [ -r "$skill/SKILL.md" ] || { echo "no SKILL.md in $skill" >&2; exit 1; }; done

if [ ! -f "$CONFIG" ]; then
	sed "s/^  uid: 00000000-0000-4000-8000-000000000000$/  uid: $(uuidgen)/" "$HERE/nemoclaw-hermes.yaml" >"$CONFIG"
fi
uid="$(sed -n 's/^  uid: //p' "$CONFIG")"
workspace="nc-$(printf %s "$uid" | sha256sum | cut -c1-16)"
echo "deployment uid $uid, OpenShell workspace $workspace"

if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
	labelled="$(docker volume inspect -f '{{index .Labels "openshell.ai/sandbox-attachable-workspace"}}' "$VOLUME")"
	if [ "$labelled" != "$workspace" ]; then
		echo "volume $VOLUME is labelled for workspace '$labelled', not $workspace; remove it (docker volume rm $VOLUME) and rerun" >&2
		exit 1
	fi
else
	docker volume create \
		--label openshell.ai/sandbox-attachable=true \
		--label "openshell.ai/sandbox-attachable-workspace=$workspace" \
		"$VOLUME" >/dev/null
fi
# Refresh the skills: a root helper copies them in and hands them to the
# image's user (10001), with the network off.
docker run --rm --network none --user 0 --entrypoint sh \
	-v "$VOLUME:/dst" -v "$SKILLS:/src:ro" "$IMAGE" \
	-c 'rm -rf /dst/* && cp -R /src/. /dst/ && chown -R 10001:10001 /dst && chmod -R a-w /dst && ls /dst'

# apply.json carries the agent name and runtime id that fabric-agent-ctl
# invoke needs; progress goes to the terminal.
nemoclaw apply "$CONFIG" --output json --progress plain >apply.json
echo "applied; agent $(jq -r '.agents.hermes.agent' apply.json), runtime $(jq -r '.agents.hermes.runtimeId' apply.json)"
