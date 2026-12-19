# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: XCF-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **XCF-1 Provision bot account**: `python scripts/provision_bot.py` with the X app bearer token from https://developer.x.com; values into the mode-600 env file (docs/DEPLOY.md §1)
  - Claude then: record bot handle in LEDGER
- [ ] **XCF-2 xAI key + daily cap**: https://console.x.ai; set `XAI_API_KEY` and `DAILY_SPEND_CAP_USD`
  - Claude then: —
- [ ] **XCF-3 Pick 3D backend**: `fal` with a key from https://fal.ai/dashboard/keys (recommended), or `threews` (needs migration `20261218120000_forge_creations_acting_for.sql`, a bot account in `FORGE_SERVICE_ACCOUNT_IDS`, `THREEWS_API_KEY`)
  - Claude then: record choice in LEDGER
- [ ] **XCF-4 Live style eval**: `python eval/run_eval.py --mode live --budget 15`
  - Claude then: results into LEDGER phase 6 + README
- [ ] **XCF-5 Check attachments on X apps**: confirm iPhone, Android and web open the `.glb` and `.stl` the bot sends
  - Claude then: record per platform
- [ ] **XCF-6 Deploy**: Oracle via docs/DEPLOY.md (Claude can run it with your OK)
  - Claude then: record deployed SHA
- [ ] **XCF-7 Re-record demo live**: with live keys
  - Claude then: replace demo
- [ ] **XCF-8 Make public + launch post**: https://github.com/nirholas/xchat-forge/settings; post the launch from the bot account
  - Claude then: record post URL

- [ ] **XCF-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
