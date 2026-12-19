#!/usr/bin/env bash
#
# Run the three.ws 3D Toolkit remote MCP server on the Oracle VM, next to the site,
# behind the site's Cloudflare Tunnel. Run ON the server as root:
#
#   sudo bash /opt/three-ws/3d-toolkit.sh up [commit]   build it from GitHub, start it, check it;
#                                                       back to the previous image if the checks fail
#   sudo bash /opt/three-ws/3d-toolkit.sh status        is it up and answering MCP?
#   sudo bash /opt/three-ws/3d-toolkit.sh logs [lines]
#   sudo bash /opt/three-ws/3d-toolkit.sh down          stop and remove the container
#   sudo bash /opt/three-ws/3d-toolkit.sh rules         re-apply the egress fence (the boot unit runs this)
#
# Then, once, from the operator machine (not the server), give it its hostname:
#   CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh 3d-toolkit.three.ws http://3d-toolkit:8080
# (tunnel-route.sh lives in nirholas/three.ws.)
#
# What the container is allowed to do: it holds no secrets and stores nothing. It
# downloads the https models users point it at (public addresses only, checked after
# DNS resolution inside the server) and renders them in headless Chromium. Root
# filesystem read-only, all capabilities dropped, non-root user, memory/CPU/PID caps,
# /tmp is a size-capped tmpfs that is wiped on restart.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${TOOLKIT_REPO:-https://github.com/nirholas/three-ws-3d-toolkit}"
DIR="${ROOT}/3d-toolkit"
SRC="${DIR}/src"
NAME="3d-toolkit"
NET="three-ws-3d"            # its own network: not the site's, so a compromised renderer cannot reach the app or its databases
TUNNEL="${TOOLKIT_TUNNEL_CONTAINER:-cloudflared}"   # the Cloudflare Tunnel container, joined to NET so it can reach the toolkit
IMAGE="three-ws-3d-toolkit"
PUBLIC_HOST="${TOOLKIT_PUBLIC_HOST:-3d-toolkit.three.ws}"

log() { printf '[3d-toolkit] %s\n' "$*"; }
die() { printf '[3d-toolkit] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

# Check out a branch name or a full commit hash into SRC. Docker copies host file modes into the
# image and the container runs as a non-root user, so git writes the tree with umask 022, not the
# script's 077.
checkout_source() {
  local ref="${1:-main}"
  install -d -m 0755 "${DIR}"
  (
    umask 022
    [[ -d "${SRC}/.git" ]] || git clone --quiet --no-checkout "${REPO}" "${SRC}"
    git -C "${SRC}" fetch --quiet origin
    local sha
    sha="$(git -C "${SRC}" rev-parse --verify --quiet "origin/${ref}^{commit}" \
      || git -C "${SRC}" rev-parse --verify --quiet "${ref}^{commit}")" \
      || die "${ref} is neither a branch nor a commit in ${REPO}"
    git -C "${SRC}" checkout --quiet --force --detach "${sha}"
    # git only tracks the executable bit, so files written 0600 by an older version of this
    # script stay 0600 across a checkout: make them readable too.
    chmod -R go+rX,go-w "${SRC}"
  )
}

build() {
  checkout_source "${1:-main}"
  local sha
  sha="$(git -C "${SRC}" rev-parse HEAD)"
  log "building ${IMAGE}:${sha:0:12}"
  docker build --pull -t "${IMAGE}:${sha:0:12}" -t "${IMAGE}:current" "${SRC}" >/dev/null
  printf '%s\n' "${sha}" > "${DIR}/deployed-commit"
}

# Chromium runs without its own sandbox inside Docker, so a renderer exploit would get the
# container's network access. Block new connections from the toolkit's network to private,
# link-local (cloud metadata) and CGNAT ranges; public addresses (the models users name) and the
# toolkit's own network (the tunnel) stay reachable. Rules live in DOCKER-USER and are re-applied
# on every start (idempotent). iptables rules do not survive a reboot, so `up` also installs
# a systemd unit that re-applies them every time Docker starts (see boot_unit).
egress_rules() {
  local subnet
  subnet="$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "${NET}")"
  [[ -n "${subnet}" ]] || die "could not read the subnet of ${NET}"
  command -v iptables >/dev/null || die "iptables is not installed: cannot fence the renderer's egress"
  iptables -N TOOLKIT-EGRESS 2>/dev/null || iptables -F TOOLKIT-EGRESS
  iptables -A TOOLKIT-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  iptables -A TOOLKIT-EGRESS -d "${subnet}" -j RETURN
  local r
  for r in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 127.0.0.0/8 0.0.0.0/8 224.0.0.0/4 240.0.0.0/4; do
    iptables -A TOOLKIT-EGRESS -d "${r}" -j DROP
  done
  iptables -C DOCKER-USER -s "${subnet}" -j TOOLKIT-EGRESS 2>/dev/null || iptables -I DOCKER-USER 1 -s "${subnet}" -j TOOLKIT-EGRESS
  # Traffic to the host's own addresses (bridge gateway, the VM's VCN address) goes through INPUT,
  # not DOCKER-USER: refuse new connections from the toolkit's bridge to the host. Name
  # resolution is unaffected (Docker's embedded DNS answers inside the container's namespace).
  local bridge="br-$(docker network inspect -f '{{.Id}}' "${NET}" | cut -c1-12)"
  iptables -C INPUT -i "${bridge}" -m conntrack --ctstate NEW -j DROP 2>/dev/null || iptables -I INPUT 1 -i "${bridge}" -m conntrack --ctstate NEW -j DROP
  log "egress from ${subnet} to private/metadata ranges and to the host itself is blocked (IPv4; the network is created without IPv6)"
}

# Re-apply the egress fence whenever Docker starts (boot, or a Docker restart): the container
# comes back on its own through --restart, but its iptables rules would not.
EGRESS_UNIT="three-ws-3d-toolkit-egress.service"
boot_unit() {
  command -v systemctl >/dev/null || { log "WARNING: no systemd: re-run '$0 rules' after every reboot"; return 0; }
  local self
  self="$(readlink -f "${BASH_SOURCE[0]}")"
  cat > "/etc/systemd/system/${EGRESS_UNIT}" <<UNIT
[Unit]
Description=three.ws 3D Toolkit egress fence (iptables rules for the ${NET} network)
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
Environment=ROOT=${ROOT}
ExecStart=/usr/bin/env bash ${self} rules

[Install]
WantedBy=multi-user.target docker.service
UNIT
  chmod 644 "/etc/systemd/system/${EGRESS_UNIT}"
  systemctl daemon-reload
  systemctl enable --quiet "${EGRESS_UNIT}"
  log "boot unit ${EGRESS_UNIT} re-applies the egress fence whenever Docker starts"
}

start() {
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create --ipv6=false "${NET}" >/dev/null
  egress_rules
  if running "${TUNNEL}"; then
    docker network connect "${NET}" "${TUNNEL}" 2>/dev/null || true
  else
    log "WARNING: tunnel container '${TUNNEL}' is not running; set TOOLKIT_TUNNEL_CONTAINER and connect it: docker network connect ${NET} <tunnel container>"
  fi
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  docker run -d --name "${NAME}" --network "${NET}" --restart unless-stopped --init \
    --memory "${TOOLKIT_MEMORY:-3g}" --cpus "${TOOLKIT_CPUS:-2}" --pids-limit 512 \
    --read-only --tmpfs /tmp:rw,nosuid,nodev,size=1g --shm-size 512m \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    -e THREE_WS_3D_TRUST_PROXY=1 \
    -e THREE_WS_3D_PUBLIC_HOSTS="${PUBLIC_HOST},${NAME}" \
    -e THREE_WS_3D_ALLOW_HOSTS="${TOOLKIT_ALLOW_HOSTS:-}" \
    "${IMAGE}:current" >/dev/null
}

# /health answers, the MCP endpoint initializes on protocol 2025-06-18 and lists tools,
# and file paths are refused (remote mode).
probe() {
  local wait="${TOOLKIT_PROBE_TIMEOUT:-90}" deadline
  deadline=$((SECONDS + wait))
  until docker exec "${NAME}" node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; do
    (( SECONDS < deadline )) || { log "the server did not become healthy in ${wait} s (see: $0 logs)"; return 1; }
    sleep 2
  done
  docker exec -i "${NAME}" node --input-type=module - <<'JS'
const url = 'http://127.0.0.1:8080/mcp';
const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const rpc = async (body) => (await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })).json();
const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } } });
if (init.result?.protocolVersion !== '2025-06-18') { console.error('initialize failed', JSON.stringify(init)); process.exit(1); }
const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
const names = (list.result?.tools ?? []).map((t) => t.name);
if (!names.includes('render_model') || names.includes('audit_models')) { console.error('unexpected tools', names); process.exit(1); }
const file = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'inspect_model', arguments: { model: 'etc/passwd' } } });
if (!file.result?.isError) { console.error('file paths must be refused in remote mode'); process.exit(1); }
console.log(`[3d-toolkit] MCP check passes: ${init.result.serverInfo.name} ${init.result.serverInfo.version}, ${names.length} tools`);
JS
}

# Keep `current`, the deployed image and the one before it (the rollback target); remove the rest.
prune_images() {
  local tag
  while read -r tag; do
    [[ -z "${tag}" || "${tag}" == current || "${tag}" == "$1" || "${tag}" == "${2:-}" ]] && continue
    docker rmi "${IMAGE}:${tag}" >/dev/null 2>&1 && log "removed old image ${IMAGE}:${tag}" || true
  done < <(docker images "${IMAGE}" --format '{{.Tag}}')
}

# Build and start <ref>. If the new container fails its checks, start the previous image again
# (when there is one) and exit non-zero either way; after a healthy start, prune old images.
deploy() {
  local prev new
  prev="$(cat "${DIR}/deployed-commit" 2>/dev/null || true)"
  build "${1:-main}"
  new="$(cat "${DIR}/deployed-commit")"
  start
  boot_unit
  if ! probe; then
    docker logs --tail 40 "${NAME}" >&2 || true
    if [[ -n "${prev}" && "${prev}" != "${new}" ]] && docker image inspect "${IMAGE}:${prev:0:12}" >/dev/null 2>&1; then
      log "rolling back to ${prev}"
      docker tag "${IMAGE}:${prev:0:12}" "${IMAGE}:current"
      printf '%s\n' "${prev}" > "${DIR}/deployed-commit"
      start
      probe || die "the previous release ${prev} is not healthy either"
    fi
    die "${new} did not pass its checks"
  fi
  prune_images "${new:0:12}" "${prev:0:12}"
}

main() {
  [[ "$(id -u)" == 0 ]] || die "run as root (sudo)"
  command -v docker >/dev/null || die "docker is not installed"
  case "${1:-}" in
    up)
      deploy "${2:-main}"
      docker exec "${NAME}" node -e "fetch('http://169.254.169.254/',{signal:AbortSignal.timeout(5000)}).then(()=>process.exit(1),()=>process.exit(0))" \
        && log "egress check: the metadata address is unreachable from the container" \
        || log "WARNING: the container reached 169.254.169.254; check the DOCKER-USER rules"
      log "up at commit $(cat "${DIR}/deployed-commit"). Public URL once the tunnel route exists: https://${PUBLIC_HOST}/mcp"
      ;;
    status)
      running "${NAME}" || die "not running"
      docker ps --filter "name=^${NAME}\$" --format '{{.Status}}  {{.Image}}'
      [[ -f "${DIR}/deployed-commit" ]] && log "commit $(cat "${DIR}/deployed-commit")"
      probe || die "not healthy"
      ;;
    logs)
      docker logs --tail "${2:-200}" "${NAME}"
      ;;
    rules)
      docker network inspect "${NET}" >/dev/null 2>&1 || die "network ${NET} does not exist: run '$0 up' first"
      egress_rules
      ;;
    down)
      docker rm -f "${NAME}" >/dev/null 2>&1 && log "stopped" || log "was not running"
      ;;
    *)
      die "usage: $0 up [commit] | status | logs [lines] | rules | down"
      ;;
  esac
}

# Run only when executed, so tests can source the functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
