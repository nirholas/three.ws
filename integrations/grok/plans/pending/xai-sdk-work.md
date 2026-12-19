# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: SDK-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [x] **SDK-1 Commit-signing key** (done 2026-12-19: 5 branches signed + Verified): add a Signing Key at https://github.com/settings/ssh/new (or let Claude generate one here and you paste the public key)
  - Claude then: Claude re-signs the 5 branches and re-runs CI
- [ ] **SDK-2 Python PRs, one at a time**: open from https://github.com/nirholas/xai-sdk-python-work to https://github.com/xai-org/xai-sdk-python in order py-03, py-02, py-01, py-05, py-04; text in `contributions/py-0N-*/PR.md`
  - Claude then: record each PR URL and state
- [ ] **SDK-3 TypeScript issues**: https://github.com/xai-org/xai-sdk-ts/issues/new with ts-01, ts-02, ts-03 drafts
  - Claude then: record issue URLs
- [ ] **SDK-4 Python issue**: py-issue-01 (telemetry server.address) at https://github.com/xai-org/xai-sdk-python/issues/new
  - Claude then: record issue URL

- [ ] **SDK-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
