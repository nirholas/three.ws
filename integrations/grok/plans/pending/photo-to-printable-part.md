# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: PTP-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **PTP-1 xAI key: live eval**: `make eval-live MAX_USD=10`. Key: https://console.x.ai
  - Claude then: paste `eval/results-live.md` into README Test set + LEDGER; replace estimated cost/time per part
- [ ] **PTP-2 Re-record demo live**: `make demo REPLAY= DEMO_OUT=output/demo` (under $1)
  - Claude then: new demo + `docs/report.png`, drop replay labels
- [ ] **PTP-3 License sign-off**: approve certifi (MPL-2.0) and OpenCascade (LGPL-2.1 with OCCT exception), see LEDGER D20
  - Claude then: mark D20 approved
- [ ] **PTP-4 Optional: print a part**: print the m8-washer or nema17-plate STL from the eval, photo next to the original
  - Claude then: add photo to README
- [ ] **PTP-5 cursor/cookbook PR**: https://github.com/cursor/cookbook/fork, text `docs/drafts/cursor-cookbook-pr.md` (fill LIVE_LINE from PTP-1)
  - Claude then: record PR URL
- [ ] **PTP-6 xai-cookbook**: on hold: share the live demo in https://github.com/nirholas/three.ws/pull/883 only after Eric answers; then `docs/drafts/xai-cookbook-pr.md`
  - Claude then: record outcome
- [ ] **PTP-7 Make public**: delete `docs/drafts/` first (Claude can), then https://github.com/nirholas/photo-to-printable-part/settings
  - Claude then: —
- [ ] **PTP-8 Actions CI**: unlock billing at https://github.com/settings/billing
  - Claude then: confirm CI green, add badge

- [ ] **PTP-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
