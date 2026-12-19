# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: V2M-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **V2M-1 Deploy to Oracle**: `motion.sh up <sha>` on the three-ws-amd VM after `sudo docker ps` (Claude can run it if you say so; needs V2M-3 or a deploy key first)
  - Claude then: record deployed SHA in LEDGER/RUNBOOK
- [ ] **V2M-2 Cloudflare route motion.three.ws**: https://dash.cloudflare.com, or give Claude a token for `deploy/oracle/tunnel-route.sh`; no bot challenge on `/mcp`
  - Claude then: run `tests/e2e/inspect-public.mjs https://motion.three.ws/mcp`, record result
- [ ] **V2M-3 Make public**: https://github.com/nirholas/three-ws-video-to-motion/settings (or tell Claude)
  - Claude then: —
- [ ] **V2M-4 grok-bot.directory app**: https://grok-bot.directory → Submit an app → MCP server `https://motion.three.ws/mcp`, text `listings/grok-bot-app.md`
  - Claude then: record listing URL
- [ ] **V2M-5 Mocap Studio bot**: create in Grok Bot from `listings/grok-bot-bot-template.md`, share as public template, submit link to grok-bot.directory
  - Claude then: record template + listing URLs
- [ ] **V2M-6 grok-build.directory**: https://grok-build.directory/plugins/new with `listings/grok-build-directory.md`
  - Claude then: record listing URL
- [ ] **V2M-7 Cursor Marketplace**: https://cursor.com/marketplace/publish with `listings/cursor-marketplace.md` (after V2M-3)
  - Claude then: record listing URL
- [ ] **V2M-8 Optional: real demo in Grok Bot**: record Imagine clip → capture → loop → retarget once live
  - Claude then: replace `listings/images/demo.mp4`
- [ ] **V2M-9 Optional: own Docker network**: security review H1 (Claude can do it with deploy OK)
  - Claude then: close H1 in SECURITY-REVIEW
- [ ] **V2M-10 Optional: Actions CI**: https://github.com/settings/billing
  - Claude then: confirm CI green

- [ ] **V2M-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
