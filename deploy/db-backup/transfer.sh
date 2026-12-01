#!/usr/bin/env bash
# Cloud Storage legs of the daily database backup (deploy/db-backup/README.md).
# Runs in the Google Cloud SDK image as three-ws-build@.
#   transfer.sh upload    push /workspace/out/neondb.tar, time it, drop the local copy
#   transfer.sh download  pull the same object back (the restore test reads only this copy)
#   transfer.sh publish   store report.json beside the archive, then fail the build
#                         when the restore test did not pass
#   transfer.sh latest    print the newest run's report.json URL
# The bucket has a locked 30 day retention policy, so an object name can never be
# rewritten inside the window: every write goes under the run's own date/time
# prefix, and "latest" is found by listing, never by a fixed-name pointer.
set -euo pipefail

BUCKET="${BACKUP_BUCKET:-three-ws-db-backups}"
OUT="${BACKUP_OUT:-/workspace/out}"

case "${1:-}" in
upload)
	object="gs://$BUCKET/neondb/$(date -u +%Y-%m-%d)/$(date -u +%H%M%SZ)/neondb.tar"
	t0=$(date +%s)
	gcloud storage cp --quiet "$OUT/neondb.tar" "$object"
	t1=$(date +%s)
	echo "$object" > "$OUT/object"
	echo $((t1 - t0)) > "$OUT/upload_seconds"
	rm -f "$OUT/neondb.tar"
	echo "uploaded $object in $((t1 - t0))s"
	;;
download)
	object=$(cat "$OUT/object")
	mkdir -p "$OUT/restore"
	t0=$(date +%s)
	gcloud storage cp --quiet "$object" "$OUT/restore/neondb.tar"
	t1=$(date +%s)
	echo $((t1 - t0)) > "$OUT/download_seconds"
	echo "downloaded $object in $((t1 - t0))s"
	;;
publish)
	object=$(cat "$OUT/object")
	gcloud storage cp --quiet "$OUT/report.json" "${object%/neondb.tar}/report.json"
	if ! grep -q '"ok":true' "$OUT/report.json"; then
		echo "backup restore test FAILED, see ${object%/neondb.tar}/report.json"
		exit 1
	fi
	echo "backup verified: ${object%/neondb.tar}/report.json"
	;;
latest)
	# Run prefixes are zero-padded YYYY-MM-DD/HHMMSSZ, so name order is time order.
	gcloud storage ls "gs://$BUCKET/neondb/*/*/report.json" | sort | tail -n 1
	;;
*)
	echo "usage: transfer.sh upload|download|publish|latest" >&2
	exit 2
	;;
esac
