#!/bin/bash
# Turn a fresh Mac into the three.ws iOS build machine, or prepare a Grok Build
# macOS cloud agent. Safe to rerun: every step checks before it acts.
#
# On a new Mac (first time, from Terminal, signed in as the build user):
#
#   curl -fsSL https://raw.githubusercontent.com/nirholas/three.ws/main/ios/scripts/mac-bootstrap.sh -o /tmp/mac-bootstrap.sh
#   bash /tmp/mac-bootstrap.sh --grok
#
# Once the repo is cloned, rerun it from there: bash ios/scripts/mac-bootstrap.sh
#
# Flags:
#   --grok         also install the Grok Build CLI (`grok`)
#   --skip-sim     stop after the structural check; no Simulator build
#   --stay-awake   keep the Mac from sleeping while on power (agent runs stop when it sleeps)
#   --cloud        Grok Build cloud agent mode: no Homebrew install, no App Store,
#                  no GitHub login, no clone. Used by ios/grok-build/environment.json.
#   --repo-dir D   where to clone (default ~/code/three.ws)
#
# Steps: macOS and disk check, Homebrew, Node 24 + git + gh, Xcode (App Store,
# the one manual step), Xcode license + first launch + iOS Simulator runtime,
# git identity, GitHub sign-in, clone, ios/ npm install + cap sync, the repo's
# structural check, a Simulator build with a screenshot, and optionally Grok Build.
#
# Never touches signing. Signing and TestFlight run through `npm run ios:release`
# with the Apple Developer team; see ios/docs/MAC-SETUP.md.
#
# Written for macOS's bash 3.2.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/nirholas/three.ws.git}"
REPO_DIR="${REPO_DIR:-$HOME/code/three.ws}"
GIT_NAME="${GIT_NAME:-nirholas}"
GIT_EMAIL="${GIT_EMAIL:-22895867+nirholas@users.noreply.github.com}"
GROK_INSTALL_URL="${GROK_INSTALL_URL:-https://x.ai/cli/install.sh}"
XCODE_APP_STORE="macappstore://apps.apple.com/app/xcode/id497799835"
MIN_FREE_GB=60

WITH_GROK=0
SKIP_SIM=0
STAY_AWAKE=0
CLOUD=0

while [ $# -gt 0 ]; do
	case "$1" in
		--grok) WITH_GROK=1 ;;
		--skip-sim) SKIP_SIM=1 ;;
		--stay-awake) STAY_AWAKE=1 ;;
		--cloud) CLOUD=1 ;;
		--repo-dir)
			[ $# -ge 2 ] || { echo "--repo-dir needs a path" >&2; exit 64; }
			REPO_DIR="$2"
			shift
			;;
		-h | --help)
			sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
			exit 0
			;;
		*) echo "unknown flag: $1 (try --help)" >&2; exit 64 ;;
	esac
	shift
done

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok() { printf '    ok: %s\n' "$*"; }
warn() { printf '    warning: %s\n' "$*" >&2; }
die() { printf '\nmac-bootstrap: %s\n' "$*" >&2; exit 1; }

# Installers write PATH changes to ~/.zprofile, which bash scripts never read,
# so every PATH this script relies on is also exported here.
add_profile_line() {
	local line="$1" profile="$HOME/.zprofile"
	[ "$CLOUD" = "1" ] && return
	touch "$profile"
	grep -qxF "$line" "$profile" || printf '%s\n' "$line" >>"$profile"
}

# When run from inside a checkout, use that checkout instead of cloning.
SELF_DIR=$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)
if [ -n "$SELF_DIR" ] && [ -f "$SELF_DIR/../capacitor.config.ts" ]; then
	REPO_DIR=$(cd "$SELF_DIR/../.." && pwd)
fi

# 1. The machine ---------------------------------------------------------------
step "Machine"
[ "$(uname -s)" = "Darwin" ] || die "this is for macOS (found $(uname -s))"
ok "macOS $(sw_vers -productVersion) on $(uname -m)"
[ "$(uname -m)" = "arm64" ] || warn "not Apple silicon; Xcode works, the Simulator is slower"
free_gb=$(df -g / | awk 'NR==2 {print $4}')
if [ "${free_gb:-0}" -lt "$MIN_FREE_GB" ]; then
	warn "${free_gb} GB free. Xcode plus one iOS runtime needs about ${MIN_FREE_GB} GB."
else
	ok "${free_gb} GB free"
fi
mem_gb=$(( $(sysctl -n hw.memsize) / 1073741824 ))
ok "${mem_gb} GB memory"
[ "$mem_gb" -le 8 ] && warn "8 GB: run one Simulator at a time and quit Xcode's editor while agents build from the command line"

# 2. Homebrew ------------------------------------------------------------------
step "Homebrew"
if [ -x /opt/homebrew/bin/brew ]; then
	BREW=/opt/homebrew/bin/brew
elif command -v brew >/dev/null; then
	BREW=$(command -v brew)
elif [ "$CLOUD" = "1" ]; then
	die "Homebrew missing on the cloud image"
else
	echo "    Installing Homebrew. It asks for this account's password and installs the"
	echo "    Xcode Command Line Tools on the way (several minutes)."
	/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
	BREW=/opt/homebrew/bin/brew
fi
eval "$("$BREW" shellenv)"
add_profile_line "eval \"\$($BREW shellenv)\""
ok "$(brew --version | head -1)"

# 3. Tools ---------------------------------------------------------------------
step "Node 24, git, gh"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1
for f in node@24 git gh; do
	if brew list --versions "$f" >/dev/null 2>&1; then
		ok "$f present"
	else
		brew install "$f"
	fi
done
NODE_BIN="$(brew --prefix node@24)/bin"
export PATH="$NODE_BIN:$PATH"
add_profile_line "export PATH=\"$NODE_BIN:\$PATH\""
ok "node $(node --version), npm $(npm --version)"

# 4. Xcode ---------------------------------------------------------------------
step "Xcode"
xcode_app=""
for candidate in /Applications/Xcode.app /Applications/Xcode-*.app /Applications/Xcode_*.app /Applications/Xcode-beta.app; do
	if [ -d "$candidate" ]; then
		xcode_app="$candidate"
		break
	fi
done
if [ -z "$xcode_app" ]; then
	[ "$CLOUD" = "1" ] && die "no Xcode on the cloud image"
	echo "    Xcode is not installed. It comes from the App Store and needs an Apple ID"
	echo "    (any Apple ID; it does not have to be the developer account)."
	echo "    Opening the App Store page now. Install it (about 15 GB, 20 to 60 minutes),"
	echo "    open it once, then run this script again."
	open "$XCODE_APP_STORE" || true
	exit 2
fi
if [ "$CLOUD" = "1" ]; then
	# Grok Build pins Xcode through environment.json; switching here is unsupported.
	ok "$(xcodebuild -version | head -1) (cloud image default)"
else
	current=$(xcode-select -p 2>/dev/null || true)
	if [ "$current" != "$xcode_app/Contents/Developer" ]; then
		echo "    Pointing the command line tools at $xcode_app (asks for the password)"
		sudo xcode-select -s "$xcode_app/Contents/Developer"
	fi
	if ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
		sudo xcodebuild -license accept
		sudo xcodebuild -runFirstLaunch
	fi
	ok "$(xcodebuild -version | head -1)"
fi
runtimes=$(xcrun simctl list runtimes available 2>/dev/null || true)
if grep -q '^iOS ' <<<"$runtimes"; then
	ok "$(grep '^iOS ' <<<"$runtimes" | tail -1 | cut -d'(' -f1)runtime installed"
else
	echo "    Downloading the iOS Simulator runtime (several GB, no Apple account needed)"
	xcodebuild -downloadPlatform iOS
fi

# 5. Git and GitHub ------------------------------------------------------------
step "Git identity"
if [ -z "$(git config --global user.email || true)" ]; then
	git config --global user.name "$GIT_NAME"
	git config --global user.email "$GIT_EMAIL"
fi
ok "$(git config --global user.name) <$(git config --global user.email)>"
[ "$(git config --global user.email)" = "$GIT_EMAIL" ] || warn "commits will not be authored as $GIT_EMAIL"

if [ "$CLOUD" != "1" ]; then
	step "GitHub"
	if gh auth status -h github.com >/dev/null 2>&1; then
		ok "gh signed in"
	elif [ -t 0 ]; then
		gh auth login -h github.com -p https -w
		gh auth setup-git
	else
		warn "not signed in to GitHub; run: gh auth login -h github.com -p https -w"
	fi

	step "Repository"
	if [ -d "$REPO_DIR/.git" ]; then
		ok "$REPO_DIR"
	else
		mkdir -p "$(dirname "$REPO_DIR")"
		# Blobless: the full tree is large and history is rarely needed on this machine.
		git clone --filter=blob:none "$REPO_URL" "$REPO_DIR"
	fi
	# CLAUDE.md names `threews` as the push target; a fresh clone only has origin.
	git -C "$REPO_DIR" remote get-url threews >/dev/null 2>&1 || git -C "$REPO_DIR" remote add threews "$REPO_URL"
fi
cd "$REPO_DIR"

# 6. The app -------------------------------------------------------------------
step "iOS dependencies and cap sync"
(cd ios && npm ci --no-audit --no-fund && npx cap sync ios)
test -f ios/native/App/App/capacitor.config.json || die "cap sync did not write capacitor.config.json"
ok "synced"

step "Structural check (scripts/check-ios-app.mjs)"
node scripts/check-ios-app.mjs
ok "passed"

if [ "$SKIP_SIM" != "1" ]; then
	step "Simulator build and first screenshot"
	SIM_HEADLESS="$CLOUD" bash ios/scripts/sim.sh shot / bootstrap
fi

# 7. Grok Build ----------------------------------------------------------------
if [ "$WITH_GROK" = "1" ]; then
	step "Grok Build CLI"
	export PATH="$HOME/.local/bin:$HOME/.grok/bin:$PATH"
	if command -v grok >/dev/null; then
		ok "grok present: $(grok --version 2>/dev/null || echo 'version unknown')"
	else
		echo "    Installing from $GROK_INSTALL_URL (override with GROK_INSTALL_URL=...)"
		curl -fsSL "$GROK_INSTALL_URL" | bash
		command -v grok >/dev/null || die "the installer ran but \`grok\` is not on PATH"
		ok "$(grok --version 2>/dev/null || echo installed)"
	fi
	# Written literally so the profile expands it at login.
	# shellcheck disable=SC2016
	add_profile_line 'export PATH="$HOME/.local/bin:$PATH"'
fi

# 8. Power ---------------------------------------------------------------------
if [ "$STAY_AWAKE" = "1" ] && [ "$CLOUD" != "1" ]; then
	step "Stay awake on power"
	sudo pmset -c sleep 0 displaysleep 15 disksleep 0
	ok "no system sleep while plugged in (the lid must stay open on a laptop)"
fi

step "Done"
cat <<EOF
    Repo:        $REPO_DIR
    Simulator:   bash ios/scripts/sim.sh run /create
    Demo video:  bash ios/scripts/sim.sh record 30 /create /discover
    Next steps:  ios/docs/MAC-SETUP.md
EOF
if [ "$WITH_GROK" = "1" ]; then
	echo "    Grok Build:  open a new Terminal tab, cd $REPO_DIR, run: grok   (signs in through the browser)"
fi
