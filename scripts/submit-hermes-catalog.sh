#!/usr/bin/env bash
# Publishes the Hermes plugin mirror and opens the Hermes plugin-catalog PR.
# Owner-gated (public repo + external PR): run only with the owner's yes.
#
#   bash scripts/submit-hermes-catalog.sh
#
# Inputs, all in the repo:
#   dist/three-ws-hermes-plugin            the export (node scripts/export-plugin-repo.mjs
#                                          --src integrations/hermes/three-ws --out dist/three-ws-hermes-plugin)
#   marketing/growth/submissions/agent-registries/hermes-agent/three-ws.yaml   catalog entry (sha pinned)
#   marketing/growth/submissions/agent-registries/hermes-agent/pr-body.md      PR description
#
# Re-exporting after new monorepo commits changes the export SHA (the commit message names the
# monorepo HEAD), so the script refuses to run when the export and the entry disagree.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXPORT="$ROOT/dist/three-ws-hermes-plugin"
KIT="$ROOT/marketing/growth/submissions/agent-registries/hermes-agent"
MIRROR="nirholas/three-ws-hermes-plugin"
UPSTREAM="NousResearch/hermes-agent"
BRANCH="plugin-catalog-three-ws"

ENTRY_SHA="$(sed -n 's/^sha: *//p' "$KIT/three-ws.yaml")"
EXPORT_SHA="$(git -C "$EXPORT" rev-parse HEAD)"
if [ "$ENTRY_SHA" != "$EXPORT_SHA" ]; then
	echo "export HEAD $EXPORT_SHA does not match the entry sha $ENTRY_SHA; update three-ws.yaml or re-export" >&2
	exit 1
fi

# 1. Public mirror at the pinned commit.
if gh repo view "$MIRROR" >/dev/null 2>&1; then
	git -C "$EXPORT" push "https://github.com/$MIRROR.git" HEAD:main
else
	gh repo create "$MIRROR" --public \
		--description "three.ws plugin for Hermes Agent: free text-to-3D, rigged avatars and a CC0 asset catalog" \
		--homepage "https://three.ws" --source "$EXPORT" --remote mirror --push
fi
REMOTE_SHA="$(git ls-remote "https://github.com/$MIRROR.git" refs/heads/main | cut -f1)"
[ "$REMOTE_SHA" = "$ENTRY_SHA" ] || { echo "mirror main is $REMOTE_SHA, expected $ENTRY_SHA" >&2; exit 1; }
echo "mirror: https://github.com/$MIRROR at $REMOTE_SHA"

# 2. Catalog entry on a fork branch, then the PR.
ME="$(gh api user --jq .login)"
gh repo fork "$UPSTREAM" --clone=false >/dev/null 2>&1 || true
gh repo sync "$ME/hermes-agent" --source "$UPSTREAM" --branch main
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git clone --quiet --depth 1 --filter=blob:none --no-checkout "https://github.com/$ME/hermes-agent.git" "$WORK/hermes-agent"
cd "$WORK/hermes-agent"
git sparse-checkout set --no-cone /plugin-catalog/README.md
git checkout --quiet -b "$BRANCH"
mkdir -p plugin-catalog
cp "$KIT/three-ws.yaml" plugin-catalog/three-ws.yaml
git add plugin-catalog/three-ws.yaml
git commit --quiet -m "feat(plugin-catalog): add three-ws plugin"
git push --quiet --force-with-lease origin "$BRANCH"
gh pr create --repo "$UPSTREAM" --base main --head "$ME:$BRANCH" \
	--title "feat(plugin-catalog): add three-ws plugin" \
	--body-file "$KIT/pr-body.md"
