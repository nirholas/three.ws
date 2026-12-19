# Cursor Marketplace (owner action)

Form: https://cursor.com/marketplace/publish (signed-in Cursor account), taking a public Git repository. Reviewed by the Grok Build team, and again on every update. Publisher Terms: https://cursor.com/marketplace-publisher-terms.

| Requirement | This repo |
|---|---|
| `.cursor-plugin/plugin.json` with a unique kebab-case `name` | `three-ws-3d-studio` |
| Clear description | yes (manifest `description`) |
| Valid skill frontmatter (`name`, `description`) | 4 skills, each with both |
| Logo committed, relative path | `assets/logo.png` (512x512 PNG) |
| README documenting usage and configuration | `README.md` |
| Every `${VAR}` declared | none used: the server signs in with OAuth |
| Relative paths only | yes |
| Open source | MIT, public once the owner flips the repo |
| Tested locally | `scripts/directory-check.mjs` and the three.ws test suite |

Text for the form:

- Repository: `https://github.com/nirholas/grok-bot-3d-studio`
- Name: three.ws 3D Studio
- Short description: `Make 3D from your agent: text, photos or a sketch to a model, then edits, AR, turntables, posters, game-ready LODs, rigging and printable STL.`
- Category: Design (or Media if Design is not offered)
- Screenshots: `listings/screenshots/01-thread.png` to `05-printable.png`
