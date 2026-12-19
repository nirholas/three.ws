#!/usr/bin/env bash
# Build the xai-org/plugin-marketplace PR patch for three-ws-3d-toolkit.
# Run AFTER nirholas/three-ws-3d-toolkit is public, from this folder:
#   bash make-patch.sh            # pins the current HEAD of main
#   bash make-patch.sh <sha>      # pins a specific public commit
# Output: 0001-add-three-ws-3d-toolkit.patch next to this script. It appends one entry to
# .grok-plugin/marketplace.json, regenerates .grok-plugin/plugin-index.json, and runs both
# catalog CI checks (validate-catalog.py, generate-plugin-index.py --check).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_URL="https://github.com/nirholas/three-ws-3d-toolkit.git"
SHA="${1:-$(git ls-remote "${REPO_URL}" refs/heads/main | cut -f1)}"
[[ "${SHA}" =~ ^[0-9a-f]{40}$ ]] || { echo "need a 40-hex commit sha, got '${SHA}'" >&2; exit 1; }
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
git clone --quiet --depth 1 https://github.com/xai-org/plugin-marketplace.git "${WORK}/pm"
cd "${WORK}/pm"
python3 - "${SHA}" "${HERE}/entry.json" <<'PY'
# Append the entry as text in the catalog's own style (string arrays on one line), so the PR
# diff is only our entry; then check the result parses to exactly the catalog plus the entry.
import json, re, sys
sha, entry_path = sys.argv[1], sys.argv[2]
entry = json.load(open(entry_path))
entry["source"]["sha"] = sha
path = ".grok-plugin/marketplace.json"
text = open(path).read()
before = json.loads(text)
if any(p["name"] == entry["name"] for p in before["plugins"]):
    sys.exit(f"{entry['name']} is already in the catalog; edit its entry by hand")
block = json.dumps(entry, indent=2, ensure_ascii=False)
block = re.sub(r'\[\n\s*((?:"[^"\n]*",?\s*)+)\]', lambda m: "[" + ", ".join(json.dumps(x, ensure_ascii=False) for x in json.loads("[" + m.group(1).strip().rstrip(",") + "]")) + "]", block)
block = "\n".join("    " + line for line in block.splitlines())
tail = re.search(r"\}\s*\n  \]\s*\n\}\s*$", text)
if not tail:
    sys.exit("unexpected end of marketplace.json; append the entry by hand")
text = text[: tail.start() + 1] + ",\n" + block + "\n  ]\n}\n"
after = json.loads(text)
assert after["plugins"][:-1] == before["plugins"] and after["plugins"][-1] == entry and {k: v for k, v in after.items() if k != "plugins"} == {k: v for k, v in before.items() if k != "plugins"}
open(path, "w").write(text)
PY
python3 scripts/generate-plugin-index.py
python3 scripts/validate-catalog.py
python3 scripts/generate-plugin-index.py --check
git add -A
git -c user.name=nirholas -c user.email=22895867+nirholas@users.noreply.github.com commit --quiet -m "Add three-ws-3d-toolkit (three.ws 3D Toolkit)"
git format-patch -1 --stdout > "${HERE}/0001-add-three-ws-3d-toolkit.patch"
echo "wrote ${HERE}/0001-add-three-ws-3d-toolkit.patch (pinned ${SHA})"
