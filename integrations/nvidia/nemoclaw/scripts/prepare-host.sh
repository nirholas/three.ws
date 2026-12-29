#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# Prepare an Ubuntu 22.04+ AMD64 host to run the three.ws NemoClaw example:
# Docker Engine, jq and uuidgen, the NemoClaw v0.1.0 release bundle (verified
# against the pinned SHA-256), and the two pinned release agent images.
#
# Run as root (it installs packages), or pass it as a GCE startup script
# (scripts/gce-test-host.sh does). Safe to run twice: each step checks first.
#
#   sudo bash scripts/prepare-host.sh [--user NAME]
#
# --user NAME adds NAME to the docker group and installs the bundle under
# that user's home. Without it, the bundle goes under /opt/nemoclaw.
set -euo pipefail

TAG=v0.1.0
PLATFORM=linux_amd64
ARCHIVE="nemoclaw-$TAG-$PLATFORM.tar.gz"
ARCHIVE_SHA256=1b41881eb5faba613d21df8558a047c3855b1081b9110a422fe5842ea6691890
RELEASE="https://github.com/NVIDIA/NemoClaw/releases/download/$TAG"
OPENCLAW_IMAGE='ghcr.io/nvidia/nemoclaw/v1/openclaw@sha256:7f075e75b59e49120cc3fbb4cefbb8c6b4d70bf2d71f8693bbce4006119b4b6a'
HERMES_IMAGE='ghcr.io/nvidia/nemoclaw/v1/hermes@sha256:afc4eef5866e2d717fd9a2e7d2d28368b8adde107770af030f9863140a1a2359'

TARGET_USER=""
if [ "${1:-}" = "--user" ]; then TARGET_USER="${2:?--user needs a name}"; fi

log() { printf '[prepare-host] %s\n' "$*"; }

if [ "$(uname -m)" != x86_64 ]; then
	log "this script installs the linux_amd64 bundle; uname -m reports $(uname -m)"
	exit 1
fi

if ! command -v docker >/dev/null || ! command -v jq >/dev/null || ! command -v uuidgen >/dev/null; then
	log "installing docker.io, jq, uuid-runtime"
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -q
	apt-get install -y -q docker.io jq uuid-runtime curl ca-certificates
	systemctl enable --now docker
fi
docker --host unix:///var/run/docker.sock version --format 'docker server {{.Server.Version}}'

if [ -n "$TARGET_USER" ]; then
	usermod -aG docker "$TARGET_USER"
	INSTALL_ROOT="$(getent passwd "$TARGET_USER" | cut -d: -f6)/.local/opt/nemoclaw"
else
	INSTALL_ROOT=/opt/nemoclaw
fi
INSTALL="$INSTALL_ROOT/$TAG"

if [ ! -x "$INSTALL/dist/$PLATFORM/bin/nemoclaw" ]; then
	log "downloading $ARCHIVE"
	work=$(mktemp -d)
	curl -fsSL "$RELEASE/$ARCHIVE" -o "$work/$ARCHIVE"
	printf '%s  %s\n' "$ARCHIVE_SHA256" "$work/$ARCHIVE" | sha256sum --check --quiet
	log "checksum OK ($ARCHIVE_SHA256)"
	mkdir -p "$INSTALL"
	tar -xzf "$work/$ARCHIVE" -C "$INSTALL"
	rm -rf "$work"
	[ -n "$TARGET_USER" ] && chown -R "$TARGET_USER:" "$INSTALL_ROOT"
fi
"$INSTALL/dist/$PLATFORM/bin/nemoclaw" --version

for image in "$OPENCLAW_IMAGE" "$HERMES_IMAGE"; do
	if ! docker image inspect "$image" >/dev/null 2>&1; then
		log "pulling $image"
		docker pull -q "$image"
	fi
done

log "ready: export PATH=\"$INSTALL/dist/$PLATFORM/bin:\$PATH\""
