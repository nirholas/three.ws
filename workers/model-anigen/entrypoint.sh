#!/bin/sh
# Check the checkpoints, then serve from the folder that holds ckpts/: AniGen
# opens every checkpoint relative to the current directory.
set -eu

WEIGHTS_DIR="${WEIGHTS_DIR:-/weights}"
APP_DIR="${APP_DIR:-/app}"

python3 "$APP_DIR/download_weights.py" --check "$WEIGHTS_DIR"

cd "$WEIGHTS_DIR"
exec uvicorn main:app --app-dir "$APP_DIR" --host 0.0.0.0 --port "${PORT:-8080}" --workers 1 --no-server-header
