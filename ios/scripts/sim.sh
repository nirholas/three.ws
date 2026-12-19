#!/bin/bash
# Build the three.ws iOS app for the Simulator, run it, and capture what it shows.
#
#   ios/scripts/sim.sh build                      compile for the Simulator (no Apple account)
#   ios/scripts/sim.sh run [path]                 build if needed, install, launch, open a page
#   ios/scripts/sim.sh shot [path] [name]         run, then save a screenshot
#   ios/scripts/sim.sh record <seconds> [path..]  run, record video, visit each path in turn
#   ios/scripts/sim.sh log                        stream the app's system log (Ctrl-C to stop)
#   ios/scripts/sim.sh device                     print the Simulator this script would use
#
# Pages are three.ws paths (/create, /discover, /irl). They are opened through
# the app's own threews:// scheme, the same route a wallet redirect takes, so
# the WebView navigates inside the app instead of handing off to Safari.
#
# Screenshots and videos land in ios/native/App/build/media (gitignored). Attach
# them to the PR that changed what they show.
#
# Environment:
#   SIM_DEVICE    Simulator name to use, e.g. "iPhone 17". Default: the first
#                 iPhone on the newest installed iOS runtime.
#   SIM_UDID      exact Simulator UDID; overrides SIM_DEVICE.
#   SIM_SETTLE    seconds to let a page render after opening it (default 8; the
#                 WebView loads the live site, so this is network time).
#   SIM_UNSIGNED  1 to build with CODE_SIGNING_ALLOWED=NO. The default signs to
#                 run locally ("-"), which keeps the entitlements (App Group,
#                 keychain group) so the share extension and widget hand-offs
#                 behave as they do on a phone.
#   SIM_HEADLESS  1 to skip opening the Simulator window.
#
# Written for the bash 3.2 that macOS ships, so it runs unchanged on a fresh
# Mac and on Grok Build's macOS cloud agents.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/.." && pwd)
PROJECT_DIR="$IOS/native/App"
BUILD_ROOT="$PROJECT_DIR/build"
DERIVED="$BUILD_ROOT/sim"
OUT="${SIM_OUT:-$BUILD_ROOT/media}"
LOG="$BUILD_ROOT/sim-build.log"
APP="$DERIVED/Build/Products/Debug-iphonesimulator/App.app"
BUNDLE_ID="ws.three.app"
SETTLE="${SIM_SETTLE:-8}"

die() { printf 'sim.sh: %s\n' "$*" >&2; exit 1; }
note() { printf '==> %s\n' "$*"; }

[ "$(uname -s)" = "Darwin" ] || die "needs macOS with Xcode (this is $(uname -s))"
command -v xcodebuild >/dev/null || die "xcodebuild not found; install Xcode, then run ios/scripts/mac-bootstrap.sh"
command -v node >/dev/null || die "node not found; run ios/scripts/mac-bootstrap.sh"

# The Simulator to use, as a UDID. Reads simctl's JSON with node because macOS
# has no jq by default and bash 3.2 cannot parse it.
pick_device() {
	if [ -n "${SIM_UDID:-}" ]; then
		printf '%s\n' "$SIM_UDID"
		return
	fi
	# shellcheck disable=SC2016
	xcrun simctl list devices available -j | SIM_DEVICE="${SIM_DEVICE:-}" node -e '
		let raw = "";
		process.stdin.on("data", (c) => (raw += c)).on("end", () => {
			const { devices } = JSON.parse(raw);
			const want = process.env.SIM_DEVICE;
			const runtimes = Object.keys(devices)
				.filter((k) => /SimRuntime\.iOS-/.test(k))
				.map((k) => ({ k, v: k.split("iOS-")[1].split("-").map(Number) }))
				.sort((a, b) => b.v[0] - a.v[0] || (b.v[1] || 0) - (a.v[1] || 0));
			for (const { k } of runtimes) {
				for (const d of devices[k]) {
					if (!d.isAvailable) continue;
					if (want ? d.name === want : d.name.startsWith("iPhone")) {
						console.log(d.udid);
						return;
					}
				}
			}
			console.error(want
				? `no available Simulator named "${want}" (xcrun simctl list devices available)`
				: "no iPhone Simulator installed; run: xcodebuild -downloadPlatform iOS");
			process.exit(1);
		});
	'
}

# cap sync writes the gitignored capacitor.config.json, config.xml and shell
# bundle the App target copies. A build without them launches to a blank screen.
ensure_synced() {
	if [ -f "$PROJECT_DIR/App/capacitor.config.json" ] && [ -d "$IOS/node_modules/@capacitor/ios" ]; then
		return
	fi
	note "cap sync (first run in this checkout)"
	(cd "$IOS" && { [ -d node_modules/@capacitor/ios ] || npm ci --no-audit --no-fund; } && npx cap sync ios)
}

build() {
	ensure_synced
	mkdir -p "$BUILD_ROOT"
	local sign
	if [ "${SIM_UNSIGNED:-0}" = "1" ]; then
		sign="CODE_SIGNING_ALLOWED=NO"
	else
		sign="CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER="
	fi
	note "xcodebuild (Debug, iOS Simulator); full log: $LOG"
	# $sign is split on purpose: it is a list of build settings.
	# shellcheck disable=SC2086
	if ! xcodebuild \
		-project "$PROJECT_DIR/App.xcodeproj" \
		-scheme App \
		-configuration Debug \
		-destination "generic/platform=iOS Simulator" \
		-derivedDataPath "$DERIVED" \
		$sign \
		build >"$LOG" 2>&1; then
		grep -E "error:|fatal error|Undefined symbol" "$LOG" | sort -u | head -40 >&2 || true
		printf '\nLast lines of %s:\n' "$LOG" >&2
		tail -25 "$LOG" >&2
		die "build failed"
	fi
	[ -d "$APP" ] || die "build reported success but $APP is missing"
	note "built $APP"
}

boot() {
	UDID=$(pick_device)
	note "Simulator $UDID"
	xcrun simctl bootstatus "$UDID" -b >/dev/null
	if [ "${SIM_HEADLESS:-0}" != "1" ]; then
		open -a Simulator --args -CurrentDeviceUDID "$UDID" || true
	fi
}

launch() {
	[ -d "$APP" ] || build
	boot
	xcrun simctl install "$UDID" "$APP"
	xcrun simctl launch --terminate-running-process "$UDID" "$BUNDLE_ID" >/dev/null
	note "launched $BUNDLE_ID"
}

# /create?x=1 -> threews://create?x=1, which native-bridge.js routes to
# https://three.ws/create?x=1 inside the app's WebView.
open_path() {
	local path="${1:-/}"
	path="${path#/}"
	if [ -n "$path" ]; then
		xcrun simctl openurl "$UDID" "threews://$path"
		note "opened /$path"
	fi
	sleep "$SETTLE"
}

stamp() { date -u +%Y%m%d-%H%M%S; }

cmd="${1:-run}"
[ $# -gt 0 ] && shift

case "$cmd" in
	build)
		build
		;;
	run)
		launch
		open_path "${1:-/}"
		;;
	shot)
		launch
		open_path "${1:-/}"
		mkdir -p "$OUT"
		file="$OUT/${2:-shot-$(stamp)}.png"
		xcrun simctl io "$UDID" screenshot "$file" >/dev/null
		note "screenshot $file"
		;;
	record)
		seconds="${1:-}"
		case "$seconds" in '' | *[!0-9]*) die "usage: sim.sh record <seconds> [path ...]" ;; esac
		shift
		launch
		sleep "$SETTLE"
		mkdir -p "$OUT"
		file="$OUT/demo-$(stamp).mp4"
		xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$file" &
		rec=$!
		sleep 2
		started=$(date +%s)
		if [ $# -gt 0 ]; then
			each=$(( (seconds - 2) / $# ))
			[ "$each" -lt "$SETTLE" ] && each="$SETTLE"
			for p in "$@"; do
				SETTLE="$each" open_path "$p"
			done
		fi
		left=$(( seconds - ($(date +%s) - started) ))
		[ "$left" -gt 0 ] && sleep "$left"
		kill -INT "$rec"
		wait "$rec" || true
		note "video $file"
		;;
	log)
		UDID=$(pick_device)
		xcrun simctl spawn "$UDID" log stream --style compact --predicate 'process == "App" OR subsystem BEGINSWITH "ws.three"'
		;;
	device)
		pick_device
		;;
	-h | --help | help)
		sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
		;;
	*)
		die "unknown command '$cmd' (try: sim.sh help)"
		;;
esac
