#!/usr/bin/env bash
# Records the app running and cuts the demo video, then puts it and the three screenshots in media/.
#
#   bash media/record-demo.sh ["a victory dance"]   live run: needs XAI_API_KEY in .env at the repo root or in the
#                                                    environment; films one clip, so it costs about $0.86 to $1.71
#   FIXTURE=1 bash media/record-demo.sh             against the mock API: no key, no cost, banner on the video
#   KEEP=/tmp/rec bash media/record-demo.sh          either mode, keeping the raw recording in /tmp/rec
#
# A live run writes media/demo.mp4; a fixture run writes media/demo-fixture.mp4. Both replace the screenshots
# and media/demo-marks.json. Needs Node.js 22.13+, ffmpeg with libx264 and drawtext, the DejaVu Sans font,
# npm install, and Chromium (npx playwright-core install chromium) in examples/prompt-to-3d-animation/typescript.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
app="$root/examples/prompt-to-3d-animation/typescript"
command -v ffmpeg >/dev/null || { echo "ffmpeg isn't on PATH" >&2; exit 1; }
[ -f /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf ] || { echo "Missing /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf (apt install fonts-dejavu-core)" >&2; exit 1; }
[ -d "$app/node_modules" ] || { echo "Run npm install in $app first" >&2; exit 1; }

# KEEP=<dir> keeps the raw recording there, so the cut can be redone with media/cut-demo.py without recording again.
if [ -n "${KEEP:-}" ]; then
  rec="$KEEP"
  mkdir -p "$rec"
else
  rec="$(mktemp -d)"
  trap 'rm -rf "$rec"' EXIT
fi
cd "$app"
if [ -n "${FIXTURE:-}" ]; then
  name=demo-fixture.mp4
  env -u XAI_API_KEY -u XAI_BASE_URL node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/record-demo.ts "$rec" "$@"
else
  name=demo.mp4
  if [ -z "${XAI_API_KEY:-}" ] && ! grep -q '^XAI_API_KEY=.' "$root/.env" 2>/dev/null; then
    echo "No XAI_API_KEY in the environment or in $root/.env. Set one, or run with FIXTURE=1." >&2
    exit 1
  fi
  env -u XAI_BASE_URL node --env-file-if-exists="$root/.env" --experimental-strip-types --no-warnings=ExperimentalWarning scripts/record-demo.ts "$rec" "$@"
  grep -q '"fixture": false' "$rec/marks.json" || { echo "The recording ran against the mock, not the API" >&2; exit 1; }
fi

python3 "$root/media/cut-demo.py" "$rec" "$root/media/$name"
cp "$rec"/screenshot-{1-start,2-capture,3-result}.png "$root/media/"
cp "$rec/marks.json" "$root/media/demo-marks.json"
echo "Wrote media/$name, the three screenshots, and media/demo-marks.json"
