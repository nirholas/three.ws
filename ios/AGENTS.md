# ios/: rules for coding agents (Grok Build, Claude, Codex)

The repo rules in [`../CLAUDE.md`](../CLAUDE.md) apply here in full: explicit-path staging, the
commit message format, `npm run check:rules -- --paths <files>` before each commit, the em-dash
ban, and the commit gate on crypto projects other than $THREE. This file adds what is specific
to the iOS app. Read [`README.md`](README.md) before changing anything in this directory.

## What you are working on

A Capacitor 8 app (`ws.three.app`) whose WKWebView loads the live site at `https://three.ws`,
plus the native layer around it: share extension, push, quick actions, deep links, the
GlanceWidget (sources in [`../apple/`](../apple/README.md)) and a dormant CarPlay scene.

There are two halves, and they ship differently:

| Half | Files | Ships with |
|---|---|---|
| Native | `native/App/**`, `../apple/**` | an App Store build (owner uploads) |
| Web | `src/native-bridge.js`, `../src/**` | a site deploy (owner approves) |

A bug you see in the Simulator is usually in the web half. Check that first.

## Commands

All of these run on a Mac with Xcode (the build machine, or a Grok Build macOS cloud agent).

```bash
bash ios/scripts/mac-bootstrap.sh --cloud --skip-sim   # deps + cap sync + structural check
node scripts/check-ios-app.mjs                          # structural check (also runs on Linux)
bash ios/scripts/sim.sh build                           # compile for the Simulator, no Apple account
bash ios/scripts/sim.sh run /create                     # install, launch, open a page
bash ios/scripts/sim.sh shot /discover discover          # screenshot to native/App/build/media/
bash ios/scripts/sim.sh record 30 /create /irl          # video for a PR
bash ios/scripts/sim.sh log                             # the app's system log
APPLE_TEAM_ID=XXXXXXXXXX npm run ios:release:dry        # print what a release would run
```

To debug the web half inside the app: Safari on the same Mac, Develop menu, Simulator, then the
three.ws page. Capacitor makes the WebView inspectable in Debug builds, which is what `sim.sh` builds.

The machine is a MacBook Neo with 8 GB of memory. Boot one Simulator at a time, build from the
command line rather than the Xcode editor, and shut a Simulator down when you finish
(`xcrun simctl shutdown all`).

## Definition of done for a native change

1. `node scripts/check-ios-app.mjs` passes.
2. `bash ios/scripts/sim.sh build` passes with no new warnings in `native/App/build/sim-build.log`.
3. You ran the change in the Simulator and attached a screenshot or video from
   `native/App/build/media/` to the PR (never commit them).
4. If the change touches a row of the checklist in [`docs/SUBMISSION.md`](docs/SUBMISSION.md)
   ("Verification checklist before submitting"), you exercised that row and said so.

What the Simulator cannot prove, say plainly in the PR: push delivery, the share sheet from
another app on a real device, universal links (need the live association), CarPlay, camera
capture.

## Do not

- **Sign, archive or upload.** `npm run ios:release` sends a build to Apple. Only the owner runs
  it. Do not set `DEVELOPMENT_TEAM`, provisioning profiles or signing style in `project.pbxproj`.
- **Turn on CarPlay.** `App-CarPlay.entitlements` stays out of the default build until Apple
  grants the entitlement ([`docs/CARPLAY.md`](docs/CARPLAY.md)).
- **Move payments into the app.** Anything that spends money opens Safari. The policy and its
  reasons are in [`docs/REVIEW-RISK.md`](docs/REVIEW-RISK.md); read it before touching any
  purchase, launch, trade or wallet surface.
- **Bake the site into the app** (`server.url` stays `https://three.ws`). README.md explains why.
- **Add CocoaPods.** Plugins resolve through Swift Package Manager (`native/App/CapApp-SPM`).
- **Commit generated files**: `native/App/App/capacitor.config.json`, `config.xml`,
  `native/App/App/public/`, anything under `native/App/build/`, `.ipa`, `.p8`, `.mobileprovision`.
- **Raise the deployment target** (iOS 16 for the app, 17 for the widget) without the owner.
- **Deploy the site** to ship a web-half fix. Commit it; the owner deploys.

## Git

Grok Build cloud agents: work on a branch and open a pull request with the Simulator video in the
description. Commits are authored as `nirholas <22895867+nirholas@users.noreply.github.com>`;
`mac-bootstrap.sh` sets this, so do not change the git identity.

On the build Mac: commit with explicit paths, push only when the owner says so (CLAUDE.md gate 2).
