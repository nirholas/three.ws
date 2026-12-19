# The iOS build Mac and Grok Build agents

How a fresh MacBook Neo becomes the machine that builds, tests and ships the three.ws iOS app,
and how Grok Build agents (on that Mac and on Grok Build's cloud Macs) do the development.
Owner steps carry IDs (IOS-1 and up). Tell Claude **"done: IOS-n"** with what the step produced,
and Claude ticks it in [`../../integrations/grok/plans/pending/ios-app.md`](../../integrations/grok/plans/pending/ios-app.md).

## Where each kind of work runs

| Work | Runs on | Why there |
|---|---|---|
| Feature work and fixes, several at once, each a PR with a Simulator video | Grok Build cloud Macs | Parallel, no local hardware, Xcode and Simulator preinstalled, no Apple account needed |
| Interactive work with an agent, debugging with Safari's Web Inspector | The MacBook, `grok` in Terminal | Fast loop, you can watch it |
| Signing, archiving, TestFlight upload | The MacBook | Needs the Apple Developer team and its key; cloud agents never hold them |
| Testing on a real iPhone, App Store screenshots | The MacBook plus a cable | Push, camera, share sheet and universal links need a device |
| The web half (`src/native-bridge.js`, the site), server config, docs | Anywhere (Claude in Cloud Shell) | It ships with a site deploy, not the app |

## The machine

MacBook Neo, top configuration: A18 Pro, **8 GB memory** (no larger option exists), 512 GB SSD.
Enough for this app, which is a thin native shell around a WebView, with two habits:

- One Simulator at a time. `xcrun simctl shutdown all` when done.
- Agents build from the command line (`ios/scripts/sim.sh`), not with the Xcode editor open.

Disk: macOS plus Xcode plus one iOS runtime is about 60 GB, so 512 GB leaves plenty.

## Phase 0: accounts (start today; these gate everything after phase 4)

- [ ] **IOS-1 Apple Developer Program, as an organization.** For three.ws LLC (Texas). Look up
  or request the company's D-U-N-S number first at
  https://developer.apple.com/enroll/duns-lookup/ (a new number can take a week or more; this
  is the long pole). Then enroll at https://developer.apple.com/programs/enroll/ ($99 a year).
  It must be an organization, not an individual: Apple only allows wallet features from
  organization accounts. Reply with the **Team ID** (10 characters).
- [ ] **A Grok plan that includes Cloud Agents**, for the cloud Macs. The local `grok` CLI
  signs in with your Grok account through the browser.
- [ ] **An Apple ID for the Mac's App Store**, to download Xcode. Any Apple ID works; it does
  not have to be the developer account, and it should not be a family member's.

## Phase 1: first boot (IOS-2)

- [ ] **IOS-2 Set up the Mac clean.**
  1. If anyone in the family ever used it: System Settings, General, Transfer or Reset, Erase
     All Content and Settings. Back up anything of theirs first.
  2. In Setup Assistant, create one **administrator** account just for this, e.g. full name
     `three.ws build`, account name `threews`. Do not sign this account into a family iCloud.
     Skip Apple ID sign-in here if you like; the App Store asks for one when you get Xcode.
  3. Keep FileVault on. System Settings, Network, Firewall: on.
  4. System Settings, General, Software Update: install everything, so macOS is current
     (Xcode 27 needs a current macOS 26).
  5. Leave it plugged in with the lid open while agents work. The script below can stop sleep
     on power (`--stay-awake`); a sleeping Mac stops every agent run.

Agents on this Mac can run any command this account can. Keeping it a separate account, with no
family data, passwords or iCloud, is what makes that safe.

## Phase 2: one script (IOS-3)

- [ ] **IOS-3 Run the bootstrap.** Open Terminal and paste:

  ```bash
  curl -fsSL https://raw.githubusercontent.com/nirholas/three.ws/main/ios/scripts/mac-bootstrap.sh -o /tmp/mac-bootstrap.sh
  bash /tmp/mac-bootstrap.sh --grok --stay-awake
  ```

  [`../scripts/mac-bootstrap.sh`](../scripts/mac-bootstrap.sh) installs Homebrew (asks for the
  password once), Node 24, git and gh, then stops and opens the App Store page for **Xcode**,
  the one thing a script cannot install. Install Xcode (about 15 GB, 20 to 60 minutes), open it
  once, then run the same `bash /tmp/mac-bootstrap.sh --grok --stay-awake` again. The second run
  accepts the Xcode license, downloads the iOS Simulator runtime, sets the git identity to
  `nirholas` (noreply email), signs in to GitHub through the browser, clones the repo to
  `~/code/three.ws`, installs the app's dependencies, runs `cap sync` and the structural check,
  builds the app for the Simulator, takes a screenshot, and installs Grok Build.

  Done when it prints `==> Done` and
  `~/code/three.ws/ios/native/App/build/media/bootstrap.png` shows three.ws in an iPhone frame.

  **The app has never been compiled on a Mac before this step.** If the Simulator build fails,
  the script prints the compiler errors. That is the first job for an agent (phase 3), not a
  setup problem. Reply "done: IOS-3" with the last 30 lines of output either way.

## Phase 3: Grok Build on the Mac (IOS-4)

- [ ] **IOS-4 Sign in to Grok Build.** New Terminal tab:

  ```bash
  cd ~/code/three.ws && grok
  ```

  It opens the browser to sign in. Keep its approval prompts on for `git push` and anything
  that runs `ios:release`.

First prompts, paste one at a time:

1. **First build.** "Read ios/AGENTS.md and CLAUDE.md. Run `bash ios/scripts/sim.sh build`.
   This project has never been compiled on a Mac: fix every compile error and warning, keeping
   to the Do not list in ios/AGENTS.md. Then `bash ios/scripts/sim.sh shot /create create` and
   show me the screenshot. Commit with explicit paths; do not push."
2. **Simulator pass.** "Go through the Verification checklist in ios/docs/SUBMISSION.md in the
   Simulator. For each row: pass, fail with a fix, or needs a real device. Record a 30 second
   video with `sim.sh record`."
3. **Widget.** "Add the three.ws widget to the Simulator home screen in all three sizes and
   screenshot each. Fix anything that does not render."

## Phase 4: Grok Build cloud Macs (IOS-5)

- [ ] **IOS-5 Create the macOS cloud environment.**
  1. https://grok.com/dashboard/cloud-agents, **New environment**, repository
     `nirholas/three.ws`, name `three.ws iOS`.
  2. **environment.json location**: `ios/grok-build/environment.json`. If the field only
     offers `.cursor/environment.json`, tell Claude and it will move the file there.
  3. The file sets **Platform** to macOS and pins Xcode 27.2. Its install step runs
     `mac-bootstrap.sh --cloud`, which installs dependencies, syncs, checks and builds once so
     every agent starts warm.
  4. Network access: **Allow all network access** at user, environment and team level. The
     macOS beta refuses to start otherwise.
  5. Save. The first Build takes a while (full Xcode build); follow it under **Builds**.

Then start agents from the Agents window: pick the environment, **Run on: Cloud**, macOS. Each
one opens a PR with a Simulator video. Two current beta limits: commits are not signed (pushes
fail if a branch rule requires signed commits), and a machine runs at most 7 days.

## Phase 5: shipping (after IOS-1 produces a Team ID)

- [ ] **IOS-6 App Store Connect.** Steps 2.1 to 2.5 in [`SUBMISSION.md`](SUBMISSION.md): the
  app record (`ws.three.app`), the three bundle IDs with their capabilities, the App Group
  `group.ws.three.app`, the listing, the privacy answers, a reviewer account.
- [ ] **IOS-7 Production config.** Create an APNs key (Developer portal, Keys, Apple Push
  Notifications service), then give Claude the Team ID, the APNs Key ID, and the `.p8` file.
  Claude adds `APPLE_TEAM_ID`, `APNS_KEY_ID` and `APNS_AUTH_KEY` to production with your OK
  ([`SUBMISSION.md`](SUBMISSION.md) step 3) and verifies the app association and
  `nativePush.ios: true`.
- [ ] **IOS-8 First TestFlight build, from the MacBook.** Create an App Store Connect API key
  (Users and Access, Integrations, App Store Connect API, role App Manager). Download the `.p8`
  to `~/.config/three-ws/` on the Mac (`chmod 600`), then in `~/code/three.ws/.env.local`:

  ```bash
  APPLE_TEAM_ID=<team id>
  ASC_KEY_ID=<key id>
  ASC_ISSUER_ID=<issuer id>
  ASC_KEY_PATH=/Users/threews/.config/three-ws/AuthKey_<key id>.p8
  ```

  Then `npm run ios:release`. This is the step that sends a build to Apple; you run it, or tell
  the agent to in so many words.
- [ ] **IOS-9 Real device and submission.** Install the TestFlight build on an iPhone, run the
  rows the Simulator could not (push, camera, share sheet from Photos, universal links), capture
  the listing screenshots per [`ASSETS.md`](ASSETS.md), and submit for review. Budget one round
  of reviewer questions about the crypto surfaces; the answers are in
  [`REVIEW-RISK.md`](REVIEW-RISK.md).

## Files

| File | What it is |
|---|---|
| [`../scripts/mac-bootstrap.sh`](../scripts/mac-bootstrap.sh) | Fresh Mac to working build machine; `--cloud` for Grok Build agents |
| [`../scripts/sim.sh`](../scripts/sim.sh) | Simulator build, run, screenshot, video, log |
| [`../grok-build/environment.json`](../grok-build/environment.json) | Grok Build macOS cloud environment |
| [`../AGENTS.md`](../AGENTS.md) | Rules for any agent working in `ios/` |
| [`SUBMISSION.md`](SUBMISSION.md) | Apple account, signing, TestFlight, review |
