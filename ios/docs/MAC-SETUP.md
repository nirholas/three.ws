# Building and shipping the iOS app on Grok Build cloud Macs

The three.ws iOS app is built, tested and shipped to TestFlight by Grok Build's macOS cloud
agents. No Mac is owned or needed. Each agent gets its own Apple silicon virtual machine
(macOS 26 Tahoe, Xcode 27.2 and 26.6, the iOS Simulator), works on a branch, and opens a pull
request with Simulator screenshots or a video. A release agent that the owner starts archives,
signs and uploads the build. Grok Build's own reference:
[macOS cloud agents](https://docs.grok.com/build/agents-window/cloud-agent/macos).

Owner steps carry IDs (IOS-1 and up). Tell Claude **"done: IOS-n"** with what the step produced.

## Where each kind of work runs

| Work | Runs on |
|---|---|
| Feature work, fixes, Simulator passes, several at once, each a PR with a screenshot or video | Grok Build cloud agents |
| Archive, sign, TestFlight upload | One Grok Build cloud agent per release, started by the owner, holding the App Store Connect key for that run only |
| Push, camera, share sheet from Photos, universal links | The owner's iPhone, through TestFlight |
| The web half (`src/native-bridge.js`, the site), server config, docs | Anywhere; it ships with a site deploy, not the app |

What a cloud Mac does not do: Docker or nested virtualization, Safari's Web Inspector against a
physical iPhone (use the Simulator over the agent's remote desktop instead), or signed git commits
(pushes to a branch that requires them fail). A machine runs at most 7 days, and an agent that
sleeps keeps its files but loses its running processes.

## Phase 0: accounts (start today)

- [ ] **IOS-1 Apple Developer Program, as an organization.** For three.ws LLC (Texas). Look up
  or request the company's D-U-N-S number first at
  https://developer.apple.com/enroll/duns-lookup/ (a new number can take a week or more; this
  is the long pole). Then enroll at https://developer.apple.com/programs/enroll/ ($99 a year).
  It must be an organization, not an individual: Apple only allows wallet features from
  organization accounts. Reply with the **Team ID** (10 characters). Phases 1 and 2 do not wait
  for it; only shipping does.
- [ ] **IOS-2 A Grok plan that includes Cloud Agents** (Premium or above). macOS machines cost
  nothing extra during the beta; model usage counts as usual, and the first cloud agent asks for
  a spend limit.
- [ ] **IOS-3 Connect GitHub.** https://grok.com/dashboard/integrations, **Connect** next to
  GitHub, **Selected repositories**, `nirholas/three.ws`. It needs Grok Build admin and GitHub
  admin on the repository. On GitHub the app is still listed as **Cursor**; that is expected.

## Phase 1: the environment (IOS-4)

- [ ] **IOS-4 Create the macOS environment.**
  1. https://grok.com/dashboard/cloud-agents, **New environment**, repository
     `nirholas/three.ws`, name `three.ws iOS`.
  2. **environment.json location**: `ios/grok-build/environment.json`
     ([the file](../grok-build/environment.json)). If the field will not take that path, pick
     **None**, set **Platform** to **macOS** and Xcode to **27.2**, and paste the file's
     `baseInstall` and `install` lines into the matching fields. Do not commit a
     `.cursor/environment.json` at the repository root instead: Grok Build falls back to that
     file for any agent on the repository with no saved environment, so every such agent would
     start on macOS.
  3. Network: the default works. If you switch to an allowlist, include
     `cloud-agent-artifacts.s3.us-east-1.amazonaws.com`, where agents upload screenshots and
     videos, or PRs arrive without them.
  4. In the Cloud Agents settings, turn on **Post artifacts to GitHub**, so each PR shows its
     Simulator screenshots and video inline. Those links are unguessable but open without
     signing in; captures of the public site are fine to expose.
  5. Save, and follow the first Build under **Builds**.

  What the Build runs: Node 24, `npm ci` and `cap sync` in `ios/`, the structural check
  (`scripts/check-ios-app.mjs`), then a Simulator compile so agents start warm. **The app has
  never been compiled on a Mac**, so that compile is expected to fail at first. It prints a
  warning and the Build still succeeds; fixing the compile is the first agent's job, not a setup
  problem. Once that fix is merged, the next Build compiles and every later agent starts warm.

  Done when the Build is green. Reply "done: IOS-4" with its last 30 log lines.

## Phase 2: the first agents (IOS-5)

Start agents in the Agents Window: pick the **three.ws iOS** environment (the OS selector locks to
macOS), **Run on: Cloud**, then the prompt. Use the Agents Window rather than `grok cloud send`,
whose environment choice the docs do not specify.

- [ ] **IOS-5 First compile.** Prompt:

  > Read ios/AGENTS.md and CLAUDE.md. Run `bash ios/scripts/sim.sh build`. This project has never
  > been compiled on a Mac: fix every compile error and warning, keeping to the Do not list in
  > ios/AGENTS.md. Then run `bash ios/scripts/sim.sh shot /create create` and
  > `bash ios/scripts/sim.sh record 30 /create /discover /irl`, and open a pull request with the
  > screenshot and the video attached.

  Merge it, then start these two side by side:

  > **Simulator pass.** Read ios/AGENTS.md. Go through the Verification checklist in
  > ios/docs/SUBMISSION.md in the Simulator. For each row: pass, fail with a fix, or needs a real
  > device. Open a pull request with the fixes, the table of results and a 30 second video.

  > **Widget.** Read ios/AGENTS.md. Add the three.ws widget to the Simulator home screen in all
  > three sizes and screenshot each. Fix anything that does not render, and open a pull request
  > with the screenshots.

## Phase 3: shipping (after IOS-1 produces a Team ID)

- [ ] **IOS-6 App Store Connect.** Steps 2.1 to 2.5 in [`SUBMISSION.md`](SUBMISSION.md): the
  app record (`ws.three.app`), the three bundle IDs with their capabilities, the App Group
  `group.ws.three.app`, the listing, the privacy answers, a reviewer account.
- [ ] **IOS-7 Production config.** Create an APNs key (Developer portal, Keys, Apple Push
  Notifications service), then give Claude the Team ID, the APNs Key ID, and the `.p8` file.
  Claude adds `APPLE_TEAM_ID`, `APNS_KEY_ID` and `APNS_AUTH_KEY` to production with your OK
  ([`SUBMISSION.md`](SUBMISSION.md) step 3) and verifies the app association and
  `nativePush.ios: true`.
- [ ] **IOS-8 First TestFlight build, from a Grok Build release agent.**
  1. Create an App Store Connect API key: Users and Access, Integrations, App Store Connect API,
     role **App Manager**. Download the `.p8` (Apple shows it once) and note the Key ID and the
     Issuer ID. The release signs with automatic signing through this key, so the machine needs
     no certificate or Xcode account of its own. If the archive fails with a permission error on
     the distribution certificate, make the key again with the **Admin** role.
  2. At https://grok.com/dashboard/cloud-agents/secrets add four **personal** secrets:
     `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, and `ASC_KEY_P8` holding the whole text of
     the `.p8` (if the field takes one line, write the newlines as `\n`;
     [`release.mjs`](../scripts/release.mjs) accepts both).
  3. Start a new agent on **three.ws iOS** (secrets reach only agents started after they exist):

     > This is a release run. Follow "Release run" in ios/AGENTS.md: release main to TestFlight
     > and report the build number.

  4. When it reports, delete the `ASC_KEY_P8` secret. The release agent keeps its copy for the
     rest of its run; feature agents started later never see a key that can upload for the whole
     account. Add it back for the next release. Revoke the key in App Store Connect at any time.

  App Store Connect emails when the build has processed (5 to 30 minutes); it then appears under
  TestFlight.
- [ ] **IOS-9 Real device and submission.** Install the TestFlight build on an iPhone, run the
  rows the Simulator could not (push, camera, share sheet from Photos, universal links), capture
  the listing screenshots per [`ASSETS.md`](ASSETS.md), and submit for review. Budget one round
  of reviewer questions about the crypto surfaces; the answers are in
  [`REVIEW-RISK.md`](REVIEW-RISK.md).

## Recording it

The point of doing this on Grok is to show it. Screen-record as you go: the Agents Window with
several macOS agents running at once, a PR with its Simulator video, the release agent's upload
output, and the TestFlight build opening on the iPhone.

## Any other Mac

[`../scripts/mac-bootstrap.sh`](../scripts/mac-bootstrap.sh) still turns a fresh Mac into a build
machine (Homebrew, Node 24, Xcode checks, the Simulator runtime, GitHub sign-in, clone, sync, a
first Simulator build; `--grok` adds the Grok Build CLI):

```bash
curl -fsSL https://raw.githubusercontent.com/nirholas/three.ws/main/ios/scripts/mac-bootstrap.sh -o /tmp/mac-bootstrap.sh
bash /tmp/mac-bootstrap.sh --grok
```

Releasing from such a Mac uses `ASC_KEY_PATH` in the repo-root `.env.local` instead of
`ASC_KEY_P8` ([`SUBMISSION.md`](SUBMISSION.md), "Every upload").

## Files

| File | What it is |
|---|---|
| [`../grok-build/environment.json`](../grok-build/environment.json) | The Grok Build macOS cloud environment |
| [`../AGENTS.md`](../AGENTS.md) | Rules for any agent working in `ios/`, including the release run |
| [`../scripts/sim.sh`](../scripts/sim.sh) | Simulator build, run, screenshot, video, log |
| [`../scripts/release.mjs`](../scripts/release.mjs) | Archive, sign, upload to TestFlight (`npm run ios:release`) |
| [`../scripts/mac-bootstrap.sh`](../scripts/mac-bootstrap.sh) | Environment install (`--cloud`), or a fresh Mac to a build machine |
| [`SUBMISSION.md`](SUBMISSION.md) | Apple account, signing, TestFlight, review |
