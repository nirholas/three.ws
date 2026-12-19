#!/usr/bin/env bash
# Copy the Grok / X builds into integrations/grok/<repo>/.
#
# Each build lives in its own repo, which stays the source of truth: grok-build.directory,
# grok-bot.directory and the Cursor Marketplace read a plugin from its own repo root, and the
# cookbook recipes go upstream from there. This script refreshes the copies kept here.
#
# Usage: bash scripts/sync-grok-mirrors.sh [repo ...]   (default: all of them)
# Needs read access to each source repo (some are still private: run it as the owner).
# Working notes (LEDGER, PENDING, PR/pitch drafts) never get copied.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST_BASE="$ROOT/integrations/grok"
OWNER="nirholas"
ALL=(prompt-to-3d-animation photo-to-printable-part three-ws-3d-toolkit three-ws-video-to-motion xchat-forge grok-bot-3d-studio)
EXCLUDES=(
  LEDGER.md AGENT_LEDGER.md PENDING.md HANDOFF.md
  drafts docs/drafts
  listings/official-marketplace.md
)

repos=("$@")
[ ${#repos[@]} -eq 0 ] && repos=("${ALL[@]}")

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for repo in "${repos[@]}"; do
  case " ${ALL[*]} " in *" $repo "*) ;; *) echo "unknown repo: $repo" >&2; exit 1 ;; esac
  src="$tmp/$repo"
  git clone -q --depth 1 "https://github.com/$OWNER/$repo" "$src"
  sha="$(git -C "$src" rev-parse HEAD)"
  dest="$DEST_BASE/$repo"
  rm -rf "$dest"
  mkdir -p "$dest"
  ex=()
  for e in "${EXCLUDES[@]}"; do ex+=(--exclude="$e"); done
  git -C "$src" archive --format=tar HEAD | tar -x -C "$dest" "${ex[@]}"
  cat > "$dest/MIRROR.md" <<EOF
# Copy of $OWNER/$repo

This folder is a copy of https://github.com/$OWNER/$repo at \`$sha\`.
Change the code there, then run \`bash scripts/sync-grok-mirrors.sh $repo\` here.
Edits made only in this folder are overwritten by the next sync.
EOF
  echo "$repo -> integrations/grok/$repo @ ${sha:0:7}"
done
