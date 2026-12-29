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
- **Your shortcuts.** Home lists the tools you pinned and the last six you opened. These are shared with [`/everything`](https://three.ws/everything): a tool pinned there is pinned here.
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

**The menu is the single source of truth.** The Hub reads the same menu as the site header and the desktop launcher, and regroups those destinations by intent. A page added to the menu shows up in the Hub too.

**Tabs frame real pages.** Each tab is a same-origin `<iframe>`, and a page opened this way hides its own navigation and footer. When a framed page navigates, the tab follows its new address and title. If it navigates to a shell (`/` or `/hub`), the tab reloads its last tool once and closes with a notice if it happens again.

**The assistant is the desktop's.** The Hub uses the same assistant pane as the [web desktop](desktop.md) and passes its own list of destinations.

**Home shows real work.** The wall reads `GET /api/forge-gallery?scope=community&limit=24` and keeps the first nine creations that have a valid id, a prompt and a usable preview image. A preview that fails to load is dropped and the next creation takes its place. While the feed loads the wall is a skeleton in its final shape; if the feed fails there is a retry; if the gallery is empty the wall says how to make the first model; if the gallery is switched off the section is hidden.

**Nothing is stored on a server.** Tabs live in `localStorage` under `tws-hub:v1`; pins and recents under `tws:fav` and `tws:recent`.
