#!/usr/bin/env sh
# Runs photo-to-part from the copied skill, installing it into scripts/.venv on first use
# and again whenever the copied code has changed.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
VENV="${PHOTO_TO_PART_VENV:-$DIR/.venv}"
# What is installed is a copy, so remember which code it came from.
CODE="$(cat "$DIR/pyproject.toml" "$DIR"/src/photo_to_part/*.py | cksum)"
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
  printf '%s\n' "$CODE" > "$VENV/photo-to-part.installed"
elif [ "$(cat "$VENV/photo-to-part.installed" 2>/dev/null || true)" != "$CODE" ]; then
  echo "The skill's code has changed; updating $VENV..." >&2
  "$VENV/bin/python" -m pip install -q --upgrade --force-reinstall --no-deps "$DIR"
  "$VENV/bin/python" -m pip install -q "$DIR"
  printf '%s\n' "$CODE" > "$VENV/photo-to-part.installed"
fi
exec "$VENV/bin/photo-to-part" "$@"
