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
ALL=(prompt-to-3d-animation photo-to-printable-part three-ws-3d-toolkit three-ws-video-to-motion xchat-forge grok-bot-3d-studio x-playground-xchat xai-sdk-work)
# Partial copies: only our own work from repos built on someone else's code.
PARTIAL=(x-playground-xchat xai-sdk-work)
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
  case "$repo" in
    x-playground-xchat)
      # X's playground has no license, so copy only our commits (as patches) and our docs.
      git -C "$src" fetch -q --unshallow origin 2>/dev/null || true
      git -C "$src" fetch -q origin +refs/heads/xchat-pr:refs/remotes/origin/xchat-pr
      # Upstream base = newest commit on the branch that is not ours.
      base="$(git -C "$src" log --format='%H %ae' origin/xchat-pr | awk '$2 !~ /nirholas/ {print $1; exit}')"
      mkdir -p "$dest/patches"
      git -C "$src" format-patch -q -o "$dest/patches" "$base..origin/xchat-pr"
      sha="$(git -C "$src" rev-parse origin/xchat-pr)"
      git -C "$src" archive --format=tar origin/xchat-pr docs/xchat.md docs/xchat-ci.md scripts/xchat/e2e | tar -x -C "$dest"
      git -C "$src" archive --format=tar HEAD pr/PR_BODY.md pr/skeleton-e2e.cast | tar -x -C "$dest" ;;
    xai-sdk-work)
      git -C "$src" archive --format=tar HEAD contributions FINDINGS.md MATRIX.md | tar -x -C "$dest" ;;
    *)
      ex=()
      for e in "${EXCLUDES[@]}"; do ex+=(--exclude="$e"); done
      git -C "$src" archive --format=tar HEAD | tar -x -C "$dest" "${ex[@]}" ;;
  esac
  cat > "$dest/MIRROR.md" <<EOF
# Copy of $OWNER/$repo

This folder is a copy of https://github.com/$OWNER/$repo at \`$sha\`.
Change the code there, then run \`bash scripts/sync-grok-mirrors.sh $repo\` here.
Edits made only in this folder are overwritten by the next sync.
EOF
  echo "$repo -> integrations/grok/$repo @ ${sha:0:7}"
done
