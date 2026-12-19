#!/bin/bash
# Renders both parts in parallel on the VM; shots land in ~/film/out.
cd ~/film
export BUNDLE=~/film/studio.js
(node render.mjs --part world --out out > world.log 2>&1; echo EXIT $? >> world.log) &
(node render.mjs --part design --out out > design.log 2>&1; echo EXIT $? >> design.log) &
wait
FFMPEG=$(node -e "console.log(require('ffmpeg-static'))") sh concat.sh out
echo RENDER-DONE
