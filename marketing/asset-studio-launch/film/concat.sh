#!/bin/sh
# Joins the shots in film order into asset-studio.mp4.
OUT=${1:-out}; FF=${FFMPEG:-ffmpeg}
: > $OUT/list.txt; for s in A B C D E F G; do echo "file '$s.mp4'" >> $OUT/list.txt; done
$FF -y -loglevel error -f concat -safe 0 -i $OUT/list.txt -c copy -movflags +faststart $OUT/asset-studio.mp4 && ls -la $OUT/asset-studio.mp4
