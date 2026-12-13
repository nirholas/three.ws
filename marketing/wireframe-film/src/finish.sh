#!/bin/bash
# Lay the brand type over the rendered picture and mux the score.
#   finish.sh [landscape|portrait]
# Inputs:  out/picture[-portrait].mp4 (render.sh), out/sound.wav (sound.py),
#          public/brand/three-ws-mark.png (the shipped cube mark),
#          assets/SpaceGrotesk-Bold.ttf, assets/JetBrainsMono-Medium.ttf
# Output:  out/give-your-ai-a-body-wireframe-{16x9,9x16}.mp4 and a poster PNG.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
a=$root/assets
mark=$(cd "$root/../.." && pwd)/public/brand/three-ws-mark.png
fmt=${1:-landscape}
T=11.30   # title cue, mirrors TITLE in sound.py
ease="pow(2,-10*max(0,t-$T)/0.55)"
if [ "$fmt" = portrait ]; then
  pic=$root/out/picture-portrait.mp4; name=give-your-ai-a-body-wireframe-9x16
  M=72; markY=200; markH=48; mono=30; head=104; headX=72; headY=1290; subY=1290
else
  pic=$root/out/picture.mp4; name=give-your-ai-a-body-wireframe-16x9
  M=96; markY=58; markH=42; mono=26; head=112; headX=110; headY=410; subY=410
fi
markW=$((markH*898/1024))
ffmpeg -hide_banner -loglevel error -y -i "$pic" -i "$root/out/sound.wav" -loop 1 -i "$mark" -filter_complex "
[2:v]scale=${markW}:${markH},format=rgba[mark];
[0:v][mark]overlay=${M}:${markY}:shortest=1[v1];
[v1]drawtext=fontfile=$a/JetBrainsMono-Medium.ttf:text='three.ws':fontsize=${mono}:fontcolor=0xcfcfd6:x=${M}+${markW}+16:y=${markY}+(${markH}-th)/2[v2];
[v2]drawtext=fontfile=$a/SpaceGrotesk-Bold.ttf:text='Give your AI':fontsize=${head}:fontcolor=white:x=${headX}:y='${headY}+40*${ease}':alpha='if(lt(t,$T),0,1-${ease})'[v3];
[v3]drawtext=fontfile=$a/SpaceGrotesk-Bold.ttf:text='a body.':fontsize=${head}:fontcolor=0xff9a56:x=${headX}:y='${headY}+${head}*1.02+40*${ease}':alpha='if(lt(t,$T),0,1-${ease})'[v4];
[v4]drawtext=fontfile=$a/JetBrainsMono-Medium.ttf:text='three.ws':fontsize=$((mono+8)):fontcolor=0x9a9aa3:x=${headX}+4:y='${subY}+${head}*2.22':alpha='if(lt(t,$T+0.45),0,1-pow(2,-10*max(0,t-$T-0.45)/0.55))'[v]
" -map "[v]" -map 1:a -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest -movflags +faststart "$root/out/$name.mp4"
ffmpeg -hide_banner -loglevel error -y -ss 13.2 -i "$root/out/$name.mp4" -frames:v 1 "$root/out/$name-poster.png"
echo "$root/out/$name.mp4"
