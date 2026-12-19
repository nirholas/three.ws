# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: P3A-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **P3A-1 xAI key: live run**: Put `XAI_API_KEY` in `.env`, then `npm run test:live` ($15 cap), then again with `LIVE_COMPARE=1`. Key: https://console.x.ai
  - Claude then: paste `test-results/live-spend.json` into LEDGER, keep the better of text-/image-to-video as default
- [ ] **P3A-2 Replace estimates**: comes from P3A-1 (at least 5 live runs)
  - Claude then: live min/median/max cost and time in README; Imagine clips added to the Phase 1 feasibility table
- [ ] **P3A-3 Re-record demo live**: `scripts/record-demo.ts` + `media/cut-demo.py` with the key set (or have Claude run it once a key is on the machine)
  - Claude then: replace `media/demo-fixture.mp4`, drop the fixture banner
- [x] **P3A-4 Security review**: run `/security-review` in a Claude Code session started inside a checkout of this repo (done 2026-12-19: no HIGH/MEDIUM findings at 58c8a8a; recorded in the repo's LEDGER and SECURITY-REVIEW.md, commit 300e4fb)
  - Claude then: record result in LEDGER
- [ ] **P3A-5 Eric's answer**: wait for Eric Zakariasson on https://github.com/nirholas/three.ws/pull/883; when he says yes and the demo is real, post `drafts/pr-883-comment.md` there
  - Claude then: note the reply in LEDGER
- [ ] **P3A-6 Open the cookbook PR**: fork https://github.com/xai-org/xai-cookbook/fork, body `drafts/xai-cookbook-pr.md` (after P3A-5)
  - Claude then: record PR URL; delete `drafts/`
- [ ] **P3A-7 Optional: cursor/cookbook PR**: https://github.com/cursor/cookbook/fork with `drafts/cursor-cookbook-pr.md`, only after P3A-6 is settled
  - Claude then: record PR URL
- [ ] **P3A-8 Optional: make public**: https://github.com/nirholas/prompt-to-3d-animation/settings (or tell Claude)
  - Claude then: README badges/links

- [ ] **P3A-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
