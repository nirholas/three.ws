# src/hub

The Hub (`/hub`): one tabbed workspace over every three.ws surface. A domain
rail, the tool list for the chosen domain, a stage of tabs that frame the real
pages, and the assistant docked beside them. Guide: [docs/hub.md](../../docs/hub.md).

| File | Role |
| --- | --- |
| `domains.js` | Pure. The nine domains and their groups, `classify` (pinned path, then menu section, then fallback), `buildCatalog` over `NAV_GROUPS`, `groupsFor`, `searchCatalog`, `extraPages` (product pages from `/features.json` the menu does not list) |
| `tabs.js` | Pure. Tab state: `openTab`, `activateTab`, `closeTab`, `updateTab`, `liveTabIds` (which frames stay loaded), `serialize` / `restore`, `isFramablePath`, `hashPath` for `#/path` deep links |
| `assist.js` | Pure. `assistantApps`: the destinations the docked assistant is told about, sized to the chat API's 2000 character prompt cap |
| `gallery.js` | Pure. `wallTiles`: turns the public gallery feed into the tiles of Home's wall, dropping anything without a UUID id, a prompt and a safe preview URL; `shorten` for titles |
| `main.js` | The shell: renders rail, list, tabs and Home (prompt, wall of real creations, domain index); owns the iframes; search combobox; the Home prompt; auth and credit chips; mounts the assistant from `../desktop/assistant` |
| `hub.css` | Layout and components, all from `/tokens.css`; bottom bar, sheet and full-screen assistant under 900px |

The page is `pages/hub.html`. The menu comes from `/nav-data.js` at runtime, so
the Hub cannot drift from the site navigation. Frames are named `tws-os:hub-<id>`
so `public/nav.js` drops the framed page's own header and footer.

The page opts out of two site-wide scripts: it is in `EMBED_FILES` of the
`view-transitions` plugin in `vite.config.js`, and it carries
`<meta name="atlas" content="off">`. Both would take navigation away from the
shell. Keep them off.

Design rules (neutral ground, real output as the only decoration, the accent
for the primary action only, the domain hue for state only):
[docs/research/3d-product-design-notes-2026-12.md](../../docs/research/3d-product-design-notes-2026-12.md).

Tests: `tests/hub.test.js` (`npx vitest run tests/hub.test.js`).
