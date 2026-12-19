#!/usr/bin/env bash
# Reproduces the feasibility gate (LEDGER.md, "Phase 1"): downloads the clips listed in clips.tsv from
# Wikimedia Commons, cuts each to its first 8 seconds as H.264 MP4 (the shape and the longest length of a
# Grok Imagine clip), runs the recipe's own capture code on them in headless Chromium, prints the table,
# and renders a contact sheet per clip.
#
#   feasibility/run.sh <work dir>
#
# Needs ffmpeg, curl, python3, and `npm install` plus `npx playwright-core install chromium` in the
# example's typescript/ folder. CPU only, it takes 1 to 3 hours on a 4-core machine.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../examples/prompt-to-3d-animation/typescript"
work="${1:?usage: run.sh <work dir>}"
mkdir -p "$work/src" "$work/mp4" "$work/captures" "$work/sheets"

tail -n +2 "$here/clips.tsv" | while IFS=$'\t' read -r name _ _ _ _ url; do
  [[ "$url" == https://* ]] || continue
  if [[ ! -s "$work/src/$name.webm" ]]; then
    # Commons sometimes answers 429; a clip that can't be fetched is skipped, not fatal.
    curl -sfL -A "clip-license-check/0.1 (research script)" -o "$work/src/$name.webm" "$url" || { echo "skipped $name: download failed" >&2; rm -f "$work/src/$name.webm"; continue; }
    sleep 3
  fi
  [[ -s "$work/mp4/$name.mp4" ]] || ffmpeg -nostdin -loglevel error -y -t 8 -i "$work/src/$name.webm" -an \
    -vf "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'" \
    -c:v libx264 -preset fast -crf 20 -pix_fmt yuv420p -movflags +faststart "$work/mp4/$name.mp4"
done

cd "$app"
node --experimental-strip-types --no-warnings scripts/feasibility-capture.ts "$work/mp4" "$work/captures" | grep -v INFO
node --experimental-strip-types --no-warnings scripts/feasibility-analyze.ts "$work/captures" "$work/summary.json"
node --experimental-strip-types --no-warnings scripts/contact-sheet.ts "$work/mp4" "$work/captures" "$work/sheets" | grep -v INFO
