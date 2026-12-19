#!/usr/bin/env sh
# Runs photo-to-part from the copied skill, installing it into scripts/.venv on first use.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
VENV="${PHOTO_TO_PART_VENV:-$DIR/.venv}"
if [ ! -x "$VENV/bin/photo-to-part" ]; then
  PY="${PYTHON:-python3}"
  if ! "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 12))'; then
    echo "photo-to-part needs Python 3.12 or newer; set PYTHON to one." >&2
    exit 1
  fi
  echo "Installing photo-to-part into $VENV (first run only)..." >&2
  "$PY" -m venv "$VENV"
  "$VENV/bin/python" -m pip install -q --upgrade pip
  "$VENV/bin/python" -m pip install -q "$DIR"
fi
exec "$VENV/bin/photo-to-part" "$@"
