# The Hub: one workspace for everything

three.ws does four things that usually live on four different sites: it generates 3D, it runs AI agents, it launches and trades tokens on Solana, and it tracks markets, DeFi and your wallet. The Hub at [`/hub`](https://three.ws/hub) puts all of it in one window so you never have to leave to do the next thing.

It is a view over the tools that already exist, not a copy of them. Every tab is the real page.

## What you get

- **A domain rail.** Nine domains down the left edge: 3D, Agents, Trade, Markets, DeFi, Wallet, Play, Explore and Build. Home sits above them.
- **A tool list.** Pick a domain and its tools appear beside the rail, grouped by what you want to do ("Generate and edit", "Copy and automate", "Yields and protocols"). Each row has a pin.
- **Tabs.** Clicking a tool opens it in a tab on the stage. The page loads without its own header and footer, so it fills the tab. Up to 12 tabs stay open; the 4 you used last stay loaded and the rest reload when you return to them.
- **Search.** `Ctrl K` (`Cmd K` on a Mac) searches every menu destination at once, then every product page on the site once the page index has loaded. Two extra rows always sit under the results: hand the text to the assistant, or send it to Forge as a 3D prompt.
- **A docked assistant.** The Assistant button opens a chat pane beside your work. It streams from `/api/chat`, works signed out, and can open a tool for you in a new tab.
- **One prompt on Home.** Type what you want. Enter asks the assistant, "Make it in 3D" opens Forge with the prompt filled in, and "Search tools" moves the text into search.
- **Made on three.ws.** Under the prompt, a wall of nine real models from the public Forge gallery, newest first. Click one to open its model page in a tab. "Use this prompt" on a tile puts that model's prompt in the box so you can edit it and make your own version.
- **Everything in the Hub.** An index of the nine domains with the first tools of each, so the whole platform is one scroll from the prompt.
- **Your shortcuts.** Home lists the tools you pinned and the last six you opened. These are shared with [`/everything`](everything.md): a tool pinned there is pinned here.
- **New on three.ws.** Product pages added in the last 45 days, newest first.

Your open tabs and whether the assistant is open are restored the next time you visit. `/hub` always opens on Home, with your tabs still in the strip; reloading on a tab, or opening a `/hub#/path` link, lands on that tab.

## Links you can share

The address bar tracks the active tab after a `#`, so a link opens the Hub with that tool already in a tab:

```
https://three.ws/hub#/forge
https://three.ws/hub#/markets
https://three.ws/hub#/forge?prompt=a%20brass%20telescope
```

Only same-site paths are accepted. The Hub will not frame itself or the desktop.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl K` / `Cmd K` | Focus search |
| `Up` / `Down`, `Enter` | Move through and open a search result |
| `Escape` | Close search results, or the tool list on a phone |
| `Left` / `Right`, `Home` / `End` on the tab bar | Switch tab |
| `Delete` on a tab | Close it |
| Middle click on a tab | Close it |
| `Ctrl` or `Cmd` click on any tool | Open it as a normal page in a new browser tab |

## On a phone

Under 900px the rail becomes a bar along the bottom, the tool list slides up as a sheet when you pick a domain, and the assistant opens full screen.

## Hub, desktop or classic site

All three show the same tools. The [web desktop](desktop.md) frames tools in movable windows. The Hub is the tabbed workspace. The homepage at `/` is one page at a time. The Hub's rail has a Desktop link, the desktop's Start menu has a Hub button, and the site header links to the Hub from every page.

## How it works

| Piece | Where | What it decides |
| --- | --- | --- |
| Domains | [`src/hub/domains.js`](../src/hub/domains.js) | Which domain and group each menu destination belongs to, and search ranking |
| Tabs | [`src/hub/tabs.js`](../src/hub/tabs.js) | Which tabs exist, which is active, which frames stay loaded, what is saved and what a deep link may open |
| Assistant list | [`src/hub/assist.js`](../src/hub/assist.js) | Which tools the assistant is told about |
| Wall | [`src/hub/gallery.js`](../src/hub/gallery.js) | Which gallery creations become tiles, and what a tile may link to and show |
| Shell | [`src/hub/main.js`](../src/hub/main.js), [`src/hub/hub.css`](../src/hub/hub.css), [`pages/hub.html`](../pages/hub.html) | Rendering, frames, search, the prompt, the dock |

**The menu is the single source of truth.** The Hub reads `NAV_GROUPS` from `/nav-data.js` at runtime, the same module the site header and the desktop launcher read. `domains.js` regroups those destinations by intent: a menu section maps to a domain group, and a pinned path overrides its section when one page belongs somewhere more specific. Add a page to the menu and it shows up in the Hub with no other change. Add a whole new menu section and `tests/hub.test.js` fails until the section is given a domain, so nothing lands in a leftover bucket by accident.

**Tabs frame real pages.** Each tab is a same-origin `<iframe>` named `tws-os:hub-<id>`. That name prefix is the signal [`public/nav.js`](../public/nav.js) already uses for the desktop's windows: a page that sees it hides its own navigation and footer. When a framed page navigates, the tab follows its new address and title. If it navigates to a shell (`/` or `/hub`), the tab reloads its last tool once and closes with a notice if it happens again.

**The assistant is the desktop's.** The Hub mounts the pane from [`src/desktop/assistant`](../src/desktop/assistant/README.md) into its dock and passes its own list of destinations. The chat API caps the system prompt at 2000 characters, so the list holds every domain's start page first, then more tools per domain in rounds until the budget is used.

**Home shows real work.** The wall reads `GET /api/forge-gallery?scope=community&limit=24` and keeps the first nine creations that have a valid id, a prompt and a usable preview image. A prompt and a preview URL are written by whoever made the model, so `gallery.js` treats both as untrusted: the id must be a UUID because it becomes the `/m/<id>` path, the image must be `https` or a same-site path, and the text is escaped when it is painted. A preview that fails to load is dropped and the next creation takes its place. While the feed loads the wall is a skeleton in its final shape; if the feed fails there is a retry; if the gallery is empty the wall says how to make the first model; if the gallery is switched off the section is hidden.

**The Hub owns its own navigation.** Two site-wide scripts are left out of this page on purpose. The view-transition link interceptor would replace the whole workspace with the tool that was clicked instead of opening it in a tab (`hub.html` is in `EMBED_FILES` in `vite.config.js`), and the site command palette would take `Ctrl K` from the Hub's own search (`<meta name="atlas" content="off">`). `tests/hub.test.js` pins both.

**Nothing is stored on a server.** Tabs live in `localStorage` under `tws-hub:v1`; pins and recents under `tws:fav` and `tws:recent`. The signed-in chips come from `/api/auth/me` and `/api/credits`.

## Design rules

The Hub follows the ten rules in [research/3d-product-design-notes-2026-12.md](research/3d-product-design-notes-2026-12.md), written after studying the leading 3D products. The ones that shape this page:

- The ground is neutral. Real creations are the only decoration: no gradient washes, no tinted glows.
- The prompt is the hero and sits in the first screen.
- The filled accent button is for the primary action only. A domain's hue reports state (where you are, what is selected or pinned, where focus is) and never decorates.
- Every gallery tile has a second action besides opening it.
- Anything that holds a render or the prompt has a 20px or larger radius; controls use 10 to 14px.
- Sentence case everywhere, and no uppercase label above a heading.

## Adding a destination

1. Add the page to the menu in [`public/nav-data.js`](../public/nav-data.js).
2. If its menu section already maps to the right domain, you are done.
3. To place it somewhere else, add its path to a group's `paths` list in `src/hub/domains.js`.
4. Run `npx vitest run tests/hub.test.js`.

## Tests

`tests/hub.test.js` runs the domain model against the real menu (every destination placed, no empty group, no dead pin), search ranking, the tab rules (dedupe, the 12-tab cap, close order, loaded-frame budget, storage round trip, hostile stored data, deep links) the assistant list (fits the prompt cap, only ids the reply parser accepts), the wall (feed to tiles, repeats and unsafe ids, previews and prompts dropped, odd payloads survived) and the two navigation exclusions.
