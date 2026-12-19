#!/usr/bin/env bash
# Dry run of the clean public release: builds the public tree for each repo (no ledgers, pending lists,
# drafts or pitches) and reports what still needs fixing. Pushes nothing.
set -u
W=${W:-/tmp/claude-1000/pubdry}; mkdir -p $W; cd $W
EXCL='^(LEDGER\.md|AGENT_LEDGER\.md|PENDING\.md|HANDOFF\.md)$|(^|/)drafts/|^listings/official-marketplace\.md$'
SENS='/home/[a-z]+/|\bowner action|LEDGER|PENDING|Claude Code session|subagent|xai-[A-Za-z0-9]{30,}|ghp_[A-Za-z0-9]{30,}|BEGIN [A-Z ]*PRIVATE KEY'
# Extra private patterns (personal names, handles, emails) live outside the repo, one regex per line.
PRIV=${PRIVATE_PATTERNS:-$HOME/.config/grok-release/private-patterns}
[ -r "$PRIV" ] && SENS="$SENS|$(grep -v '^$' "$PRIV" | paste -sd'|')"
for r in ${@:-prompt-to-3d-animation photo-to-printable-part three-ws-3d-toolkit three-ws-video-to-motion xchat-forge grok-bot-3d-studio}; do
  rm -rf $r; git clone -q --depth 1 https://github.com/nirholas/$r $r || continue
  cd $r; git ls-files | grep -E "$EXCL" | xargs -r git rm -rq; 
  echo "######## $r @ $(git rev-parse --short HEAD)  files=$(git ls-files | wc -l)"
  echo "-- sensitive/internal words left (file:count):"
  git grep -cIE "$SENS" -- . ':!*.min.js' ':!**/vendor/**' | sort -t: -k2 -rn | head -12
  echo "-- broken relative links in markdown:"
  for f in $(git ls-files '*.md'); do d=$(dirname $f); grep -oE '\]\(([^)#: ]+)(#[^)]*)?\)' $f | sed -E 's/^\]\(([^)#]+).*/\1/' | sort -u | while read l; do [ -e "$d/$l" ] || echo "   $f -> $l"; done; done | head -15
  cd $W
done
