#!/usr/bin/env bash
# Opens the pull request that lists three.ws in the Monid connector directory.
# Owner action: it forks monid-ai/monid to the signed-in gh account and opens a public PR.
# Needs gh (signed in), git and Deno 2. Steps and context: SUBMITTING.md.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/../.." && pwd)"
branch="add-threews-connector"
work="${XDG_CACHE_HOME:-$HOME/.cache}/three-ws/monid-fork"
deno_bin="$(command -v deno || echo "$HOME/.deno/bin/deno")"
[[ -x "$deno_bin" ]] || { echo "Deno 2 is required: curl -fsSL https://deno.land/install.sh | sh"; exit 1; }

echo "1/5 running the local connector check"
node "$repo_root/scripts/check-integrations.mjs" monid

user="$(gh api user --jq .login)"
echo "2/5 forking monid-ai/monid to $user"
gh repo fork monid-ai/monid --clone=false >/dev/null 2>&1 || true
rm -rf "$work"
gh repo clone "$user/monid" "$work" -- --depth 1 -q
cd "$work"
git remote add upstream https://github.com/monid-ai/monid.git 2>/dev/null || true
git fetch -q --depth 1 upstream main
git checkout -q -B "$branch" upstream/main

echo "3/5 adding connectors/threews and running Monid's checks"
rm -rf connectors/threews
cp -R "$here/connectors/threews" connectors/threews
node "$here/ids-lock.mjs" connectors/ids.lock.json
"$deno_bin" fmt --check connectors/threews connectors/ids.lock.json
"$deno_bin" lint connectors/threews
"$deno_bin" task check
"$deno_bin" test --allow-read --allow-env --allow-write connectors/threews/

git add connectors/threews connectors/ids.lock.json
git commit -q -m "feat(connectors): add threews connector (3 endpoints)"
git --no-pager show --stat HEAD

read -r -p "4/5 push $branch to $user/monid and open the PR against monid-ai/monid? [y/N] " answer
[[ "$answer" == "y" || "$answer" == "Y" ]] || { echo "stopped before pushing; the branch is in $work"; exit 0; }
git push -q origin "$branch"

echo "5/5 opening the pull request"
gh pr create --repo monid-ai/monid --head "$user:$branch" --base main \
	--title "feat(connectors): add threews connector (3 endpoints)" --body-file "$here/PR_BODY.md"
