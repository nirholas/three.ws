# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: STU-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **STU-1 Photo-sweep cron**: `sudo bash deploy/oracle/privacy-crons.sh --install` on the Oracle host (Claude can run it if you say so)
  - Claude then: record in LEDGER
- [ ] **STU-2 Re-measure lanes**: with a free three.ws account key: `node scripts/studio-lane-health.mjs` and the live suite in three.ws
  - Claude then: record results
- [ ] **STU-3 Create the three bots**: in Grok Bot from `bots/3d-studio.md`, `bots/product-3d-and-ar.md`, `bots/game-asset-artist.md`; share each as a public template
  - Claude then: record template links
- [ ] **STU-4 Make public**: https://github.com/nirholas/grok-bot-3d-studio/settings (or tell Claude), then rerun `scripts/directory-check.mjs`
  - Claude then: record parseGitHubPlugin result
- [ ] **STU-5 grok-bot.directory**: https://grok-bot.directory: the app (Repository option) + the three template links, text `listings/grok-bot-directory.md`
  - Claude then: record listing URLs
- [ ] **STU-6 grok-build.directory + Cursor**: https://grok-build.directory/plugins/new and https://cursor.com/marketplace/publish with `listings/`
  - Claude then: record listing URLs
- [ ] **STU-7 Official marketplace pitch**: after STU-1..4 and working generation: plugin form + `listings/official-marketplace.md` (tick tested-in-app only after your own run)
  - Claude then: record submission
- [ ] **STU-8 Re-record demo in Grok Bot**: create, edit, AR link, turntable, rigged game-ready version
  - Claude then: replace `demo/three-ws-3d-studio-demo.mp4`
- [ ] **STU-9 Security review**: `/security-review` inside a three.ws checkout on the lane's commits
  - Claude then: record result

- [ ] **STU-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
