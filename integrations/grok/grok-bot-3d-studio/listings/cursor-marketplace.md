# Cursor Marketplace

Form: https://cursor.com/marketplace/publish (signed-in Cursor account). It is a publisher application ("Become a plugin publisher"): it takes the publisher's details and a public GitHub repository, and the marketplace reads the plugin's name, description, logo and parts from `.cursor-plugin/plugin.json`. Plugins are reviewed by the Grok Build team before listing, and every update is reviewed again (docs: https://docs.grok.com/build/agents-window/reference/plugins.md, "Submitting a plugin", and https://docs.grok.com/build/agents-window/help/security-and-privacy/marketplace-security.md). Publisher Terms: https://cursor.com/marketplace-publisher-terms.

**Before submitting:** the reviewer's first try will be "make a 3D model of X". Re-measure the lanes with a free account's key (`node scripts/studio-lane-health.mjs` in three.ws) and submit only once text to 3D and photo to 3D answer with a model. If auto-rigging or the sketch engine is still not configured then, drop "rigging" and "a sketch" from the description below.

| Requirement (docs submission checklist) | This repo |
|---|---|
| `.cursor-plugin/plugin.json` with a unique kebab-case `name` | `three-ws-3d-studio` (no plugin of that name on cursor.com/marketplace on 2026-12-19) |
| Clear description | yes (manifest `description`, 259 characters) |
| Valid skill frontmatter (`name`, `description`) | 4 skills, each with both; all four parse as YAML |
| Logo committed, relative path | `assets/logo.png` (512x512 PNG on a dark plate, same file as `https://three.ws/brand/three-ws-app-icon-512.png`) |
| README documenting usage and configuration | `README.md` |
| Every `${VAR}` declared | none used: the server signs in with OAuth |
| Relative paths only | yes |
| Open source | Apache-2.0 |
| Tested locally | `cursor/plugin-template`'s `scripts/validate-template.mjs` passes (run with a one-entry `marketplace.json` pointing at the repo root; warnings only for no `hooks/hooks.json` and no `mcp.json`, since the manifest names `./.mcp.json`), plus `scripts/directory-check.mjs` |

Fields of the form (all seven, as the page renders them on 2026-12-19; none has a character limit in the form):

| Field | Value |
|---|---|
| Organization name | three.ws |
| Organization handle (kebab-case) | `three-ws` |
| Contact email | the owner's own |
| Logotype URL (required; 1:1 SVG or PNG with background plate) | `https://three.ws/brand/three-ws-app-icon-512.png` |
| Description | the block below (259 characters, the manifest `description`) |
| GitHub repository | `https://github.com/nirholas/three-ws-3d-studio` |
| Website URL | `https://three.ws/docs/grok-bot-3d-studio` |

```text
3D production for teams: turn text, product photos or a sketch into a 3D model, then edit it in plain words, restyle it, make game-ready LODs, rig and animate characters, export a printable STL, and get posters, turntable videos and AR links back in the chat.
```

The form has no name, category or screenshot fields. The screenshots in `listings/screenshots/` (five 1920x1080 PNGs of a simulated thread) are for the README and for a reviewer who asks.
