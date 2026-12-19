# Pending owner steps: three.ws iOS app (IOS)

The build Mac (a MacBook Neo), Grok Build agents on it and on Grok Build's cloud Macs, and the
road to the App Store. Full instructions for every step: [ios/docs/MAC-SETUP.md](../../../../ios/docs/MAC-SETUP.md).
When one is done, tell Claude **"done: IOS-n"** plus what it produced.

- [ ] **IOS-1 Apple Developer Program as an organization** (three.ws LLC; D-U-N-S first, $99/yr). Long pole: start now
  - Claude then: record the Team ID here; unblocks IOS-6 to IOS-8
- [ ] **IOS-2 Fresh Mac set up**: erase, one admin account `threews` with no family iCloud, macOS updated, FileVault + firewall on
  - Claude then: none
- [ ] **IOS-3 Bootstrap**: `bash /tmp/mac-bootstrap.sh --grok --stay-awake` (Xcode from the App Store in between)
  - Claude then: read the output; if the first Simulator build failed, the errors become the first agent task
- [ ] **IOS-4 Grok Build signed in on the Mac**: `cd ~/code/three.ws && grok`
  - Claude then: none
- [ ] **IOS-5 Grok Build macOS cloud environment** from `ios/grok-build/environment.json`, all network access allowed
  - Claude then: move the file to `.cursor/environment.json` if the dashboard needs that path
- [ ] **IOS-6 App Store Connect**: app record, 3 bundle IDs, App Group, listing, privacy answers, reviewer account (SUBMISSION.md step 2)
  - Claude then: none
- [ ] **IOS-7 Team ID + APNs key to production** (send Team ID, Key ID, .p8)
  - Claude then: add to the Oracle app.env with your OK, redeploy, verify the app association and `nativePush.ios: true`
- [ ] **IOS-8 First TestFlight upload** from the Mac: App Store Connect API key, `.env.local`, `npm run ios:release`
  - Claude then: record the build number
- [ ] **IOS-9 Real-device pass, screenshots, submit for review**
  - Claude then: record the review outcome; answer reviewer questions from REVIEW-RISK.md
