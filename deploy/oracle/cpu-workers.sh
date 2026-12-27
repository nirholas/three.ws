#!/usr/bin/env bash
#
# Run the CPU-only Forge editing workers on the server, next to the site:
#
#   remesh   Optimize (quad, low-poly, repair, every non-GLB format) and Game-Ready export
#   stylize  Stylize (voxel, low-poly, Voronoi, ... filters)
#   segment  Segment into parts
#   rembg    Background removal
#   text2motion  Animate from text (MoMask on CPU: workers/model-text2motion/Dockerfile.cpu)
#   texture-region  Magic Brush region retexture (workers/texture/Dockerfile.region): the
#            GLB surgery here, the SDXL inpaint on a free ZeroGPU Space with the
#            server's HF_TOKEN (read from app.env; it spends that account's quota)
#
# They were Cloud Run services until the Google Cloud billing account closed on
# 2026-12-10, which took the services and their GCS result bucket with it. None
# of them needs a GPU. Run ON the server as root:
#
#   sudo bash /opt/three-ws/cpu-workers.sh up [worker|all] [commit]   build, start, test, connect the site
#   sudo bash /opt/three-ws/cpu-workers.sh status [worker|all]        up, healthy, reachable by the site and the public?
#   sudo bash /opt/three-ws/cpu-workers.sh logs <worker> [lines]
#   sudo bash /opt/three-ws/cpu-workers.sh down <worker>              stop it (the API reports it offline within 30 s)
#
# Each worker keeps its results in ${ROOT}/forge-workers/<worker>/files and
# serves them itself at https://<worker>.three.ws/files/... (workers/<worker>/
# result_store.py): a hostname on the site's Cloudflare Tunnel, made once per
# worker from the operator machine:
#
#   for w in remesh stylize segment rembg text2motion texture-region; do
#     CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh $w.three.ws http://forge-$w:8080
#   done
#
# `up` refuses to connect the site to a worker whose public hostname does not
# answer, because the site would then hand visitors result links that 404.
#
# Each worker gets its own bearer key. `up` writes it with its URL into app.env
# as GCP_<WORKER>_KEY and GCP_<WORKER>_URL (api/_providers/gcp.js reads a
# worker's own key before the shared GCP_RECONSTRUCTION_KEY; the GCP_ prefix is
# historical). That restarts the site's container once per new worker.
#
# Workers download the model or photo they process (public https only, checked
# against private addresses inside the worker), so they keep internet access.
# They hold no secret but their own key.

set -euo pipefail
umask 077

ROOT="${ROOT:-/opt/three-ws}"
REPO="${THREE_WS_REPO:-https://github.com/nirholas/three.ws}"
BASE="${ROOT}/forge-workers"
NET="three-ws"
DOMAIN="${FORGE_WORKERS_DOMAIN:-three.ws}"
WORKERS=(remesh stylize segment rembg text2motion texture-region)

log() { printf '[cpu-workers] %s\n' "$*"; }
die() { printf '[cpu-workers] ERROR: %s\n' "$*" >&2; exit 1; }
running() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

# Per worker: memory cap, CPU cap, jobs at once, and extra env. One job at a
# time each: the server has 2 OCPUs and also runs the site. A job that waits is
# better than four that thrash.
memory_for() { case "$1" in remesh|text2motion) echo 4g ;; texture-region) echo 2g ;; *) echo 3g ;; esac; }
# The source directory and Dockerfile per worker: text2motion is the CPU image
# of the GPU worker's directory.
worker_dir() { case "$1" in text2motion) echo model-text2motion ;; texture-region) echo texture ;; *) echo "$1" ;; esac; }
dockerfile_for() { case "$1" in text2motion) echo Dockerfile.cpu ;; texture-region) echo Dockerfile.region ;; *) echo Dockerfile ;; esac; }
cpus_for() { echo "${FORGE_WORKER_CPUS:-1.5}"; }
upper() { tr '[:lower:]-' '[:upper:]_' <<<"$1"; }
container() { echo "forge-$1"; }
internal_url() { echo "http://$(container "$1"):8080"; }
public_base() { echo "https://$1.${DOMAIN}"; }
url_var() { echo "GCP_$(upper "$1")_URL"; }
key_var() { echo "GCP_$(upper "$1")_KEY"; }

valid_worker() {
  local w
  for w in "${WORKERS[@]}"; do [[ "$w" == "$1" ]] && return 0; done
  return 1
}

targets() {
  local arg="${1:-all}"
  if [[ "${arg}" == "all" ]]; then printf '%s\n' "${WORKERS[@]}"; return; fi
  valid_worker "${arg}" || die "unknown worker '${arg}' (one of: ${WORKERS[*]}, all)"
  echo "${arg}"
}

start() {
  local w="$1" image="$2" dir="${BASE}/$1" name extra=()
  name="$(container "${w}")"
  docker network inspect "${NET}" >/dev/null 2>&1 || docker network create "${NET}" >/dev/null
  install -d -m 0755 "${dir}/files"
  install -d -m 1777 "${dir}/work"
  case "${w}" in
    # rembg's ONNX models are baked into the image under /root/.rembg/models;
    # HOME stays /root so it finds them on the read-only root filesystem (with
    # HOME=/tmp it would try to download them again on every start).
    rembg) extra=(-e INFERENCE_BACKEND=onnxruntime) ;;
    # MoMask's text encoder (CLIP) is baked under /root/.cache/clip.
    text2motion) extra=() ;;
    # The inpaint runs on a ZeroGPU Space as the site's own Hugging Face account.
    # (Its HF_TOKEN reaches it through worker.env, never the command line.)
    texture-region) extra=(-e HOME=/tmp) ;;
    *) extra=(-e HOME=/tmp) ;;
  esac
  docker rm -f "${name}" >/dev/null 2>&1 || true
  # The root filesystem is read-only: numba (rembg's pymatting) and matplotlib
  # keep their caches under /tmp, the worker's own writable volume.
  docker run -d --name "${name}" --network "${NET}" --restart unless-stopped --init \
    --memory "$(memory_for "${w}")" --cpus "$(cpus_for "${w}")" --pids-limit 512 \
    --read-only -v "${dir}/work":/tmp -v "${dir}/files":/data \
    --cap-drop ALL --security-opt no-new-privileges \
    --log-opt max-size=20m --log-opt max-file=3 \
    --env-file "${dir}/worker.env" \
    -e FILES_DIR=/data -e PUBLIC_FILES_BASE="$(public_base "${w}")/files" \
    -e MAX_CONCURRENT="${FORGE_WORKER_CONCURRENT:-1}" -e TMPDIR=/tmp \
    -e NUMBA_CACHE_DIR=/tmp/numba-cache -e MPLCONFIGDIR=/tmp/matplotlib \
    "${extra[@]}" \
    "${image}" >/dev/null || die "${w}: docker run failed"
}

# Inside the container: /health answers, and a task poll with a wrong key is
# refused with 401 (so the key is really enforced). A wrong key, not a missing
# header: segment declares the header required, so a bare poll is a 422 there.
probe() {
  local name
  name="$(container "$1")"
  docker exec -i "${name}" python3 - <<'PY'
import sys, time, urllib.error, urllib.request
deadline = time.time() + 180
while True:
    try:
        if urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5).status == 200:
            break
    except OSError:
        pass
    if time.time() > deadline:
        sys.exit("the worker did not become ready in 180 s")
    time.sleep(2)
poll = urllib.request.Request(
    "http://127.0.0.1:8080/tasks/00000000-0000-4000-8000-000000000000",
    headers={"authorization": "Bearer not-the-key"},
)
try:
    urllib.request.urlopen(poll, timeout=5)
    sys.exit("a task poll with a wrong key answered 200")
except urllib.error.HTTPError as e:
    if e.code != 401:
        sys.exit("a task poll with a wrong key answered %d, not 401" % e.code)
print("health check passes, key enforced")
PY
}

# From the internet's side: the public hostname reaches this worker's /health.
public_ok() {
  curl -fsS -m 15 -o /dev/null "$(public_base "$1")/health"
}

connect_site() {
  local w="$1"
  running app || { log "${w}: the site's container is not running; it reaches $(internal_url "${w}") once it starts"; return 0; }
  docker exec app node -e "fetch('$(internal_url "${w}")/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    || die "${w}: the site cannot reach $(internal_url "${w}")"
  log "${w}: the site reaches the worker"
}

fetch_source() {
  local ref="$1" src="${BASE}/src"
  install -d -m 0700 "${BASE}"
  if [[ ! -d "${src}/.git" ]]; then
    git init -q "${src}"
    git -C "${src}" remote add origin "${REPO}"
    git -C "${src}" config remote.origin.promisor true
    git -C "${src}" config remote.origin.partialclonefilter blob:none
  fi
  local w dirs=()
  for w in "${WORKERS[@]}"; do dirs+=("/workers/$(worker_dir "${w}")/"); done
  git -C "${src}" sparse-checkout set --no-cone "${dirs[@]}"
  git -C "${src}" fetch -q --depth 1 --filter=blob:none origin "${ref}" || die "could not fetch ${ref}"
  git -C "${src}" checkout -q -f FETCH_HEAD
}

up_one() {
  local w="$1" commit="$2" src="${BASE}/src" dir="${BASE}/$1" name image old key
  name="$(container "${w}")"
  image="${name}:${commit:0:12}"
  install -d -m 0700 "${dir}"
  # Every image runs its worker's test suite while it builds (the Dockerfile's
  # build gate), so a broken worker stops here, before it replaces a good one.
  log "${w}: building ${image} (the build runs the worker's tests)"
  # Explicit checks throughout: up_one runs in a subshell on the left of ||, where set -e is off.
  docker build -q -t "${image}" -f "${src}/workers/$(worker_dir "${w}")/$(dockerfile_for "${w}")" "${src}/workers/$(worker_dir "${w}")" >/dev/null \
    || die "${w}: ${image} did not build (a test in its build gate failed?). Rerun without -q to see why: docker build -f $(dockerfile_for "${w}") ${src}/workers/$(worker_dir "${w}")"

  [[ -s "${dir}/worker.env" ]] || printf 'API_KEY=%s\n' "$(head -c 48 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')" > "${dir}/worker.env"
  if [[ "${w}" == texture-region ]]; then
    # The inpaint runs on a ZeroGPU Space as the site's Hugging Face account, so
    # the worker gets the site's HF_TOKEN, kept in its mode-600 env file.
    local tok
    tok="$(sed -n 's/^HF_TOKEN=//p' "${ROOT}/app.env" | tail -1)"
    [[ -n "${tok}" ]] || die "${w}: HF_TOKEN is not set in ${ROOT}/app.env; the Magic Brush inpaint needs a Hugging Face read token"
    { grep -v '^HF_TOKEN=' "${dir}/worker.env" || true; printf 'HF_TOKEN=%s\n' "${tok}"; } > "${dir}/worker.env.new"
    mv "${dir}/worker.env.new" "${dir}/worker.env"
  fi
  old="$(docker inspect -f '{{.Config.Image}}' "${name}" 2>/dev/null || true)"
  start "${w}" "${image}"
  if ! probe "${w}"; then
    docker logs --tail 40 "${name}" >&2 || true
    if [[ -n "${old}" && "${old}" != "${image}" ]]; then
      log "${w}: rolling back to ${old}"
      start "${w}" "${old}"
    fi
    die "${w}: ${image} did not pass its health check"
  fi

  if ! public_ok "${w}"; then
    die "${w}: $(public_base "${w}")/health does not reach the worker, so its results would not load for visitors. Route it once from the operator machine:
  CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh ${w}.${DOMAIN} $(internal_url "${w}")
then run this again. The worker keeps running; the site is not pointed at it yet."
  fi

  key="$(sed -n 's/^API_KEY=//p' "${dir}/worker.env")"
  if ! grep -qxF "$(key_var "${w}")=${key}" "${ROOT}/app.env" || ! grep -qxF "$(url_var "${w}")=$(internal_url "${w}")" "${ROOT}/app.env"; then
    log "${w}: pointing the site at the worker (restarts the site's container once)"
    printf '%s\n' "${key}" | bash "${ROOT}/set-env.sh" "$(key_var "${w}")" --replace --no-restart || die "${w}: could not write $(key_var "${w}")"
    printf '%s\n' "$(internal_url "${w}")" | bash "${ROOT}/set-env.sh" "$(url_var "${w}")" --replace || die "${w}: could not write $(url_var "${w}")"
  fi
  connect_site "${w}"
  log "${w}: started ${image}; results: $(du -sh "${dir}/files" | cut -f1) in ${dir}/files"
}

up() {
  local which="${1:-all}" ref="${2:-main}" commit w failed=()
  [[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing"
  [[ -f "${ROOT}/set-env.sh" ]] || die "${ROOT}/set-env.sh is missing: copy it from deploy/oracle"
  fetch_source "${ref}"
  commit="$(git -C "${BASE}/src" rev-parse HEAD)"
  log "workers from ${commit:0:12}"
  for w in $(targets "${which}"); do
    # One worker failing (a build gate, a missing route) must not stop the rest.
    ( up_one "${w}" "${commit}" ) || failed+=("${w}")
  done
  (( ${#failed[@]} == 0 )) || die "not connected: ${failed[*]} (see the messages above)"
  log "all requested workers are up and connected"
}

status() {
  local w bad=0
  for w in $(targets "${1:-all}"); do
    if ! running "$(container "${w}")"; then log "${w}: not running (cpu-workers.sh up ${w})"; bad=1; continue; fi
    if probe "${w}" >/dev/null; then log "${w}: healthy"; else log "${w}: UNHEALTHY"; bad=1; continue; fi
    if public_ok "${w}"; then log "${w}: public at $(public_base "${w}")"; else log "${w}: $(public_base "${w}") does not reach it"; bad=1; fi
    connect_site "${w}" || bad=1
  done
  return "${bad}"
}

[[ "$(id -u)" -eq 0 ]] || die "run as root"
command="${1:-}"
shift || true
case "${command}" in
  up) up "$@" ;;
  status) status "$@" ;;
  logs) valid_worker "${1:-}" || die "usage: cpu-workers.sh logs <worker> [lines]"; docker logs --tail "${2:-100}" "$(container "$1")" ;;
  down) valid_worker "${1:-}" || die "usage: cpu-workers.sh down <worker>"; docker rm -f "$(container "$1")" >/dev/null && log "$1: stopped" ;;
  *) die "usage: cpu-workers.sh up [worker|all] [commit] | status [worker|all] | logs <worker> [lines] | down <worker>" ;;
esac
