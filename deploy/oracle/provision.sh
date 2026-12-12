#!/usr/bin/env bash
#
# Prepare a fresh Ubuntu server (Oracle Cloud or any other) to run three.ws
# with Docker behind a Cloudflare Tunnel. Run ON the server as root; safe to run
# again, every step checks before it changes anything.
#
#   ssh -i <key> ubuntu@<server> 'sudo bash -s' < deploy/oracle/provision.sh
#
# Environment:
#   SWAP_GB    swap file size when the server has none (default 8). The build
#              needs far more memory than the running site.
#   ROOT       install directory (default /opt/three-ws)
#
# No inbound web ports are opened: the Cloudflare Tunnel dials out, so the
# server only needs outbound internet plus ssh.

set -euo pipefail

SWAP_GB="${SWAP_GB:-8}"
ROOT="${ROOT:-/opt/three-ws}"

log() { printf '[provision] %s\n' "$*"; }

[[ "$(id -u)" -eq 0 ]] || { echo "[provision] run as root" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[[ "${ID}" == "ubuntu" ]] || { echo "[provision] Ubuntu only (found ${PRETTY_NAME})" >&2; exit 1; }
log "host: ${PRETTY_NAME}, $(uname -m), $(nproc) CPUs, $(free -g | awk '/^Mem:/ {print $2}') GB RAM"

# Docker Engine with compose and buildx, from Docker's own apt repository.
if docker compose version >/dev/null 2>&1; then
  log "docker already installed: $(docker --version)"
else
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q >/dev/null
  apt-get install -qy ca-certificates curl gnupg git >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q >/dev/null
  apt-get install -qy docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  log "installed $(docker --version)"
fi

# Container log rotation, so logs cannot fill the disk.
if [[ ! -f /etc/docker/daemon.json ]]; then
  printf '{\n  "log-driver": "local",\n  "log-opts": { "max-size": "20m", "max-file": "5" }\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
  log "docker log rotation set"
fi
# Docker starts on boot, and containers with --restart unless-stopped come back with it.
systemctl enable --now docker >/dev/null 2>&1

if [[ "$(swapon --noheadings | wc -l)" -eq 0 && "${SWAP_GB}" -gt 0 ]]; then
  fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-swap.conf
  sysctl -q -p /etc/sysctl.d/90-swap.conf
  log "added a ${SWAP_GB} GB swap file"
else
  log "swap: $(swapon --noheadings --show=NAME,SIZE | tr '\n' ' ')"
fi

install -d -m 0700 "${ROOT}" "${ROOT}/releases"
log "ready: put app.env and tunnel.env in ${ROOT} (mode 600), then run deploy/oracle/up.sh there"
