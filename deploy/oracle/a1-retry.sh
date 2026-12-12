#!/usr/bin/env bash
#
# Keep requesting an Oracle Cloud Ampere A1 (Always Free) instance until the
# region has capacity. Popular regions answer "Out of host capacity" for hours or
# days; this retries until one launch succeeds, then prints the instance id.
# Runs on your own machine with the OCI CLI configured (~/.oci/config).
#
#   OCI_SUBNET=<subnet ocid> SSH_PUBKEY=~/.ssh/id_ed25519.pub bash deploy/oracle/a1-retry.sh
#
# Required:
#   OCI_SUBNET       subnet the instance joins (a public subnet for ssh access)
#   SSH_PUBKEY       public key file installed for the `ubuntu` user
# Optional:
#   OCI_COMPARTMENT  compartment ocid (default: the tenancy in ~/.oci/config)
#   OCI_AD           availability domain (default: the region's first)
#   OCI_IMAGE        image ocid (default: newest Canonical Ubuntu 24.04 for A1)
#   OCPUS / MEM_GB   size (default 1 / 6; the free allowance is 4 / 24 in total)
#   NAME             display name (default three-ws)
#   BOOT_GB          boot volume size (default 100; 200 GB is free in total)
#   INTERVAL         seconds between attempts (default 180)
#   MAX_TRIES        attempts before giving up (default 2000)
#
# Only one retry loop per account: Oracle rate-limits launch calls per tenancy,
# and a second loop just doubles the "Too many requests" answers. On a rate
# limit this loop waits twice as long before the next attempt.

set -uo pipefail

OCI="${OCI_CLI:-oci}"
command -v "${OCI}" >/dev/null || { echo "[a1-retry] OCI CLI not found (set OCI_CLI)" >&2; exit 1; }
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True SUPPRESS_LABEL_WARNING=True

: "${OCI_SUBNET:?set OCI_SUBNET to the subnet ocid}"
: "${SSH_PUBKEY:?set SSH_PUBKEY to your public key file}"
[[ -f "${SSH_PUBKEY}" ]] || { echo "[a1-retry] ${SSH_PUBKEY} not found" >&2; exit 1; }

COMPARTMENT="${OCI_COMPARTMENT:-$(sed -n 's/^tenancy=//p' ~/.oci/config | head -n 1)}"
AD="${OCI_AD:-$("${OCI}" iam availability-domain list -c "${COMPARTMENT}" --query 'data[0].name' --raw-output)}"
IMAGE="${OCI_IMAGE:-$("${OCI}" compute image list -c "${COMPARTMENT}" --operating-system 'Canonical Ubuntu' \
  --operating-system-version 24.04 --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC \
  --limit 1 --query 'data[0].id' --raw-output 2>/dev/null)}"
OCPUS="${OCPUS:-1}"
MEM_GB="${MEM_GB:-6}"
NAME="${NAME:-three-ws}"
BOOT_GB="${BOOT_GB:-100}"
INTERVAL="${INTERVAL:-180}"
MAX_TRIES="${MAX_TRIES:-2000}"

echo "[a1-retry] ${NAME}: A1 ${OCPUS} OCPU / ${MEM_GB} GB in ${AD}, every ${INTERVAL}s"
for i in $(seq 1 "${MAX_TRIES}"); do
  out="$("${OCI}" compute instance launch -c "${COMPARTMENT}" --availability-domain "${AD}" \
    --shape VM.Standard.A1.Flex --shape-config "{\"ocpus\":${OCPUS},\"memoryInGBs\":${MEM_GB}}" \
    --image-id "${IMAGE}" --subnet-id "${OCI_SUBNET}" --assign-public-ip true --display-name "${NAME}" \
    --boot-volume-size-in-gbs "${BOOT_GB}" --ssh-authorized-keys-file "${SSH_PUBKEY}" \
    --query 'data.id' --raw-output 2>&1)"
  if [[ "${out}" == ocid1.instance.* ]]; then
    echo "$(date -u +%FT%TZ) try ${i}: LAUNCHED ${out}"
    exit 0
  fi
  msg="$(printf '%s' "${out}" | grep -oE '"message": "[^"]+"' | head -n 1)"
  echo "$(date -u +%FT%TZ) try ${i}: ${msg:-$(printf '%s' "${out}" | tail -n 1)}"
  wait="${INTERVAL}"
  [[ "${msg}" == *"Too many requests"* ]] && wait=$((INTERVAL * 2))
  sleep "${wait}"
done
echo "[a1-retry] gave up after ${MAX_TRIES} tries" >&2
exit 1
