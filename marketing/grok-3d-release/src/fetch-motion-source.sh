#!/usr/bin/env bash
# Rebuild assets/motion/source-skate.webm, the clip the film plays in shot 3.
# It is Mixkit stock video #34388 ("Boy skating in a park on a sunny day"), under the Mixkit Stock Video
# Free License (commercial use, no attribution needed). Mixkit's User Terms bar making items available on a
# stock basis, so the raw clip is kept out of this public repository.
# This is the same window (8.0 s to 16.4 s) that was uploaded to motion.three.ws for capture.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -A 'Mozilla/5.0' -o "$tmp/src.mp4" https://assets.mixkit.co/videos/34388/34388-1080.mp4
ffmpeg -loglevel error -y -ss 8.0 -to 16.4 -i "$tmp/src.mp4" -an -vf scale=1280:720 \
	-c:v libx264 -crf 18 -pix_fmt yuv420p "$tmp/push.mp4"
ffmpeg -loglevel error -y -i "$tmp/push.mp4" -c:v libvpx-vp9 -b:v 0 -crf 32 -row-mt 1 -an \
	"$here/assets/motion/source-skate.webm"
echo "wrote $here/assets/motion/source-skate.webm"
