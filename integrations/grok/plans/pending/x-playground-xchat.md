# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: XPG-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **XPG-1 Sign X's CLA**: the CLA check runs on PRs to xdevplatform repos; text: https://github.com/xdevplatform/xchat-agent-skeleton/blob/main/CLA.md
  - Claude then: —
- [ ] **XPG-2 Fork + push**: https://github.com/xdevplatform/playground/fork, then `git push <fork> xchat-pr:xchat-simulation` (Claude can do this)
  - Claude then: record fork URL
- [ ] **XPG-3 Open the PR**: against xdevplatform/playground `main`, body `pr/PR_BODY.md`, attach `pr/skeleton-e2e.cast` (or a GIF via `agg`)
  - Claude then: record PR URL, track review
- [ ] **XPG-4 Optional: two skeleton PRs**: https://github.com/xdevplatform/xchat-agent-skeleton/fork, `git am` the patches in `scripts/xchat/e2e/` (base-URL override; inbound photo fix)
  - Claude then: record PR URLs
- [ ] **XPG-5 Optional: announce**: after the PR is open, no endorsement wording
  - Claude then: —

- [ ] **XPG-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
