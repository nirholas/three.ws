#!/bin/bash
# Build body.cpp and render it.
#   render.sh proof 24,100,200 [width]   PNG stills of the listed frames into out/proof/
#   render.sh film [width] [jobs]        silent MP4 of the whole timeline into out/
# Set PORTRAIT=1 for the separate 9:16 composition (width is then 1080 by default).
# Frames are independent, so the film renders as parallel slices that are
# concatenated in order before one encode.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
out=$root/out
mkdir -p "$out"
FRAMES=${FRAMES:-336}
bin=$out/.body
clang++ -std=c++20 -O3 -fno-math-errno -ffp-contract=fast "$here/body.cpp" -o "$bin"

mode=${1:-film}
if [ "$mode" = proof ]; then
  list=$2; W=${3:-1280}; H=$((W*9/16)); [ "${PORTRAIT:-}" = 1 ] && H=$((W*16/9))
  mkdir -p "$out/proof"
  for f in ${list//,/ }; do
    "$bin" x "$W" "$H" "$f" 1 | ffmpeg -hide_banner -loglevel error -y -f rawvideo -pix_fmt rgb24 -s "${W}x${H}" -i - -frames:v 1 "$out/proof/${PORTRAIT:+p}$(printf %03d "$f").png" &
  done
  wait
  echo "$out/proof"
  exit 0
fi

W=${2:-1920}; H=$((W*9/16)); J=${3:-4}; pic=picture
if [ "${PORTRAIT:-}" = 1 ]; then W=${2:-1080}; H=$((W*16/9)); pic=picture-portrait; fi
tmp=$(mktemp -d "$out/.slices.XXXX")
trap 'rm -rf "$tmp"' EXIT
per=$(( (FRAMES + J - 1) / J ))
for ((k=0; k<J; k++)); do
  first=$((k*per)); count=$per
  (( first + count > FRAMES )) && count=$((FRAMES-first))
  (( count > 0 )) && "$bin" x "$W" "$H" "$first" "$count" > "$tmp/$k.rgb" &
done
wait
for ((k=0; k<J; k++)); do [ -f "$tmp/$k.rgb" ] && cat "$tmp/$k.rgb"; done |
  ffmpeg -hide_banner -loglevel error -y -f rawvideo -pix_fmt rgb24 -s "${W}x${H}" -framerate 24 -i - \
    -c:v libx264 -preset slow -crf 16 -pix_fmt yuv420p -movflags +faststart "$out/$pic.mp4"
echo "$out/$pic.mp4"
