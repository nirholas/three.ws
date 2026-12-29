## What this changes

## How I tested it

- [ ] `.cursor-plugin/plugin.json` and `.grok-plugin/plugin.json` are still identical
- [ ] `npx tsx scripts/directory-check.mjs` (if the manifests, `.mcp.json` or skills changed)
- [ ] `node scripts/live-bot-run.mjs --only ...` on the starters a skill or template change affects, or a note that it wasn't run
- [ ] No keys or unredacted presigned URLs in the diff
