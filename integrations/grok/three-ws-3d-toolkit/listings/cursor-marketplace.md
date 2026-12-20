# Cursor Marketplace: publisher application

Form: https://cursor.com/marketplace/publish (sign in first). It is a curated publisher application; approval is not guaranteed. Questions: marketplace-publishing@cursor.com. Submitting means agreeing to the Publisher Terms (https://cursor.com/marketplace-publisher-terms); read them before submitting.

Prerequisites (both met): the repo is public; `@three-ws/3d-toolkit@0.1.1` is on npm.

Form rules, read from the publish page's own script on 2026-12-19. Required: organization name, organization handle (kebab-case, periods allowed: `^[a-z0-9]+([.-][a-z0-9]+)*$`), contact email, Logotype URL (http or https; hint: "1:1 SVG or PNG with background plate") and GitHub repository (`https://github.com/<org>/<repo>`). Description and website URL are optional. The page sets no length limit on any field. The description below is 577 characters.

| # | Field | Answer |
|---|---|---|
| 1 | Organization name | three.ws |
| 2 | Organization handle | `three-ws` |
| 3 | Contact email | the publisher's contact address (filled in at submission; not stored in this repo) |
| 4 | Logotype URL | `https://raw.githubusercontent.com/nirholas/three-ws-3d-toolkit/main/assets/logo.png` (512×512 PNG with a dark background plate; SVG alternative: `.../assets/logo.svg`) |
| 5 | Description | Gives the Cursor agent eyes and hands for web 3D. Render any GLB, glTF, OBJ, STL or PLY to images the agent can look at; inspect scene graphs, triangle counts, textures and GPU memory; validate with the Khronos glTF validator; optimize with glTF-Transform and a before/after render that proves nothing visible changed; write framed three.js, React Three Fiber or model-viewer code; and find out why a three.js canvas is blank by screenshotting the running dev server and running over 25 checks. One MCP server, four skills, five commands. Works offline, no account. Apache-2.0. |
| 6 | GitHub repository | `https://github.com/nirholas/three-ws-3d-toolkit` |
| 7 | Owner | (read-only; filled by Cursor from the signed-in account) |
| 8 | Website URL | `https://three.ws` |

Validation run locally on the repo (see `docs/BUILD-NOTES.md`, "Manifest validation"; re-run 2026-12-19 at `b633d2d` on a marketplace wrapper around the plugin): `cursor/plugin-template` `validate-template.mjs` passed; `cursor/plugins` `validate-plugins.mjs` (ajv + official schemas) passed; `.cursor-plugin/plugin.json` validated in the test suite against the vendored official schema.
