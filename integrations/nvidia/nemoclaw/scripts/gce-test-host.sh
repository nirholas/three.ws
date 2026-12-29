#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
#
# A throwaway Google Compute Engine host for the NemoClaw example, for anyone
# without an Ubuntu 22.04+ AMD64 machine at hand. The VM runs prepare-host.sh
# at boot, has no service account (it needs no Google Cloud API), and Compute
# Engine deletes it when --max-run-duration runs out, even if you forget.
#
#   PROJECT=my-project bash scripts/gce-test-host.sh create
#   PROJECT=my-project bash scripts/gce-test-host.sh ready     # waits for prepare-host.sh
#   PROJECT=my-project bash scripts/gce-test-host.sh ssh
#   PROJECT=my-project bash scripts/gce-test-host.sh delete
#
# Optional: ZONE (us-central1-a), NAME (nemoclaw-test), MACHINE (e2-standard-4),
# HOURS (4).
set -euo pipefail

: "${PROJECT:?set PROJECT to your Google Cloud project id}"
ZONE="${ZONE:-us-central1-a}"
NAME="${NAME:-nemoclaw-test}"
MACHINE="${MACHINE:-e2-standard-4}"
HOURS="${HOURS:-4}"
HERE="$(cd "$(dirname "$0")" && pwd)"

case "${1:-}" in
create)
	gcloud compute instances create "$NAME" \
		--project "$PROJECT" --zone "$ZONE" \
		--machine-type "$MACHINE" \
		--image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
		--boot-disk-size 60GB --boot-disk-type pd-balanced \
		--no-service-account --no-scopes \
		--max-run-duration "${HOURS}h" --instance-termination-action DELETE \
		--metadata-from-file startup-script="$HERE/prepare-host.sh"
	;;
ready)
	for _ in $(seq 1 60); do
		if gcloud compute instances get-serial-port-output "$NAME" --project "$PROJECT" --zone "$ZONE" 2>/dev/null |
			grep -q '\[prepare-host\] ready'; then
			echo "prepare-host.sh finished on $NAME"
			exit 0
		fi
		sleep 15
	done
	echo "prepare-host.sh has not finished after 15 minutes; read the serial log:" >&2
	echo "  gcloud compute instances get-serial-port-output $NAME --project $PROJECT --zone $ZONE" >&2
	exit 1
	;;
ssh)
	shift
	exec gcloud compute ssh "$NAME" --project "$PROJECT" --zone "$ZONE" "$@"
	;;
delete)
	gcloud compute instances delete "$NAME" --project "$PROJECT" --zone "$ZONE" --quiet
	;;
*)
	echo "usage: PROJECT=... $0 create|ready|ssh|delete" >&2
	exit 2
	;;
esac
