# Pending owner steps

Steps only the owner can do (accounts, keys, money, public or legal actions). When one is done, tell
Claude **"done: TK-1"** plus anything it produced (numbers, links, SHAs). Claude then ticks it here and
updates every file it affects (README, LEDGER, demo). Exact commands are in LEDGER.md → Owner actions.
All repos at once: `integrations/grok/plans/PENDING.md` in nirholas/three.ws.

- [ ] **TK-1 Make public**: https://github.com/nirholas/three-ws-3d-toolkit/settings (or tell Claude)
  - Claude then: rerun the directory checks
- [ ] **TK-2 npm publish**: needs the `@three-ws` npm scope and your npm login: `npm ci && npm run build && npm publish --access public` (`@three-ws/3d-toolkit@0.1.0`)
  - Claude then: record the version; `.mcp.json` then works through `npx`
- [ ] **TK-3 Deploy remote mode on Oracle**: `sudo bash /opt/three-ws/3d-toolkit.sh up` plus the tunnel route (Claude can run it if you say so, after TK-1)
  - Claude then: record SHA + URL
- [ ] **TK-4 grok-build.directory**: https://grok-build.directory/plugins/new → Auto tab → `https://github.com/nirholas/three-ws-3d-toolkit` (text `listings/grok-build-directory.md`)
  - Claude then: record listing URL
- [ ] **TK-5 Cursor Marketplace**: https://cursor.com/marketplace/publish with `listings/cursor-marketplace.md`
  - Claude then: record listing URL
- [ ] **TK-6 xai-org/plugin-marketplace PR**: after TK-1/TK-2: `bash listings/xai-plugin-marketplace/make-patch.sh`, fork https://github.com/xai-org/plugin-marketplace/fork, `git am`, PR body `listings/xai-plugin-marketplace/PR.md`
  - Claude then: record PR URL
- [ ] **TK-7 grok-bot.directory**: nothing extra after TK-4; optional hosted listing after TK-3 with `listings/grok-bot-directory.md`
  - Claude then: record
- [ ] **TK-8 Re-record demo with a real agent**: Grok Build or Cursor, same flow as `listings/assets/demo.mp4`
  - Claude then: replace demo
- [ ] **TK-9 Grok Build end-to-end run**: `grok login` or the xAI key (now on the box), about $2 cap
  - Claude then: record result in LEDGER

- [ ] **TK-END** Delete this file before the repo goes public (Claude does it when told the repo is going public).
