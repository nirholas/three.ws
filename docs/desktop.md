# three.ws Desktop

> The homepage `/` is the landing page, and the [model archive](front-page.md)
> is at `/archive`. This desktop lives at `/desktop`, with its campus at `/desktop?world=1` and the
> [Field](field.md) map at `/desktop?view=field`. Old desktop links on `/`
> (`?view`, `?world`, `?go`, `?boot`, `?app`, `?source=pwa`, `#world`,
> `#app=`) are forwarded here with their query and hash intact.

`/desktop` is a web desktop with a 3D campus in front of it. The page boots like a
computer, locks with a greeting, and then the visitor walks to their desk as
their avatar and sits down; the desktop opens on the monitor. Every window
frames a real three.ws page, so nothing is mocked and every existing surface
works unchanged. The homepage at `/` is the landing page; the desktop's classic view sends visitors there.

## Arriving

1. **Boot.** A live log of real checks, each line timed as it settles: Graphics
   (the GPU name, from WebGL), Site catalog (the page count from
   `public/nav-data.js`), Account (`/api/auth/me`, skipped when signed out),
   Fonts, Avatar (the default body and the clip manifest), the $THREE feed
   (`/api/three-token/stats`), the Gem ledger (`/api/world/gems`) and the
   Desktop itself. A check that fails is marked and the lock screen says which
   one is offline; nothing is faked and there is no timed progress bar. The
   checks run concurrently, so the boot takes as long as the slowest request.
2. **Lock screen.** A greeting for the hour (with your name once you set one in
   Settings or sign in), the $THREE price and 24h change, your gem balance and
   your account, and two ways in: **Walk in** (the campus) or **Desktop**. The
   first gesture also unlocks the startup chime, a short synthesised chord
   (Settings, Arrival, Startup chime turns it off).
3. **The campus.** You spawn at the gate facing your workstation, and the
   first thing you meet is a real agent: the most talked-to public agent on the
   platform stands beside the gate path, turns to you as you walk in, waves and
   says hello through its own brain (`POST /api/chat` with its id, so its
   published persona answers). Walk up to the desk and the prompt says Sit
   down; hold E and the camera settles into the chair while the desktop fades
   in on the monitor. The taskbar's World button (also in the Start menu footer
   and the desktop right-click menu) stands you back up where you were.

Controls: WASD or the arrow keys to walk, Shift to run, drag to orbit, wheel to
zoom, C cycles the camera (Follow, Cinematic, and the rest of the shared camera
modes), E interacts, Esc puts the phone down. On a phone the campus shows a
touch stick and an on-screen interact button. The strip along the bottom lists
every place; tap one to teleport to its doorstep.

## The campus

| Place | What it is | What E does |
| --- | --- | --- |
| Your workstation | The home office: desk, monitor, phone, VR headset | Sit down opens the desktop on the monitor. Step round to the phone to pick up Pocket (the handheld agent console, framed as `/pocket?chrome=off`). Step round to the headset to enter the world in WebXR when the browser offers an immersive session; the button is hidden otherwise. |
| three.ws Exchange | The trading floor, with a ticker board scrolling $THREE and the top market coins | Opens Trenches (live Solana launches, runners and smart money) |
| Launchpad | The launch tower | Opens the pump.fun Launchpad |
| The Mine | A quarry with five glowing veins | Hold E at a vein for four seconds to dig. The server rolls the gem (quartz, amethyst, sapphire, emerald, ruby, diamond, rarest last) and enforces the cadence; the gem panel in the HUD keeps the running balance and points. |
| The Forge | Text to 3D | Opens Forge |
| Gallery | Every public avatar | Opens Gallery |
| Agent Plaza | The agent directory | Opens Discover |
| Marketplace | Agent skills | Opens Marketplace |

The ticker board reads `/api/three-token/stats` and `/api/coin/markets` and
refreshes every minute; when a feed is down the board says so instead of
showing stale numbers. Places, keep-out radii, the veins and the desk-object
trigger distances live in `src/desktop/world/places.js`, which is pure data
and unit tested, so a place can never point at an app the desktop does not
have.

Walking into a place opens its app as a window and sits you at the desk; the
World button brings you back to that place's doorstep, not the gate. Your
avatar is the same default body and clip library the rest of the site uses
(`/avatars/default.glb`, `/animations/manifest.json`).

### The grounds

The campus is a real place in daylight, not a dark floor with props on it.
The sky is a physical sky model lit by one sun (soft shadows that follow you),
the horizon is a ring of hills in haze, and a walled gate with lamps and a
welcome sign opens onto a concrete path that crosses a lawn to a paved plaza
round the office; paths lead from the plaza to every other door. Every
building is a room you walk into through an open door: the office (brick,
gabled roof, windows on three sides, a real desk with monitor, keyboard,
mouse, phone and headset), the exchange (marble columns, a porch, a ticker
board outside and a second one over the dais inside), the forge (brick, a
furnace that glows and flickers, an anvil and a workbench), the gallery
(skylight, seven framed pictures that hang the real avatars of the agents on
the campus) and the mine (a hillside cave with timbered portal, rails and a
cart around the five veins). The launchpad is a concrete pad with the rocket,
its gantry and a crew cabin; the plaza is a pergola with a fountain; the
market is a timber hall with striped stalls. The chase camera never clips
through a wall: it pulls in along the line to your avatar when a wall or the
hillside gets between you (`keepCameraInRoom` in `world/index.js`).

Surfaces are photographic. `public/campus/textures` holds colour, normal and
ARM (ambient occlusion, roughness, metal) maps for grass, paving, brick,
concrete, wood floor, roof tiles and rock, all CC0 from Poly Haven, downscaled
by `node scripts/build-campus-textures.mjs` and listed in
`public/campus/manifest.json` (which the world reads at runtime). Trees,
hedges, benches, lamps, bins, planters, crates, barrels and the rest are real
glTF models streamed from the three.ws object library (CC0 Poly Haven GLBs on
the R2 CDN); `world/props.js` is the placement list, with a byte budget per
tier (58 MB on desktop, 16 MB on a phone) and models loaded nearest-first from
your spawn so the gate is dressed before the far side of the campus.

Walls, columns, the desk, the furnace, the stalls and every prop are solids
your avatar and the agents slide around (`src/shared/solids.js`, unit tested
in `tests/solids.test.js`). The rooms, their doors, windows and roofs are pure
data in `world/rooms.js` (`tests/world-rooms.test.js` proves every door is
walkable, every arrival point stands outside the building at its door with
open air behind the camera, and no window sits on a wall the door is in).

Quality follows the device. `detectQualityTier` picks high (2048 px soft
shadows, normal maps, 8x anisotropy), medium or mobile (no shadows, no normal
maps), and a software rasteriser (SwiftShader, llvmpipe, Microsoft Basic
Render) always gets mobile so a headless browser or a VM stays responsive.
`?quality=high|medium|mobile` on the URL overrides the choice for testing.

### The agents

The campus is populated by real registered agents, not extras. On entry the
world reads `GET /api/agents/public?avatar=1&sort=popular` and seats the ten
most talked-to public agents that have a real name and a publicly readable
avatar GLB (five on a phone): the greeter beside the gate path, a gathering in
front of Agent Plaza, two along the path and one at the doorstep of each other
building. Each wears its own body from `avatar_model_url`, idles and wanders a
step or two, turns to face you and nods when you come near, and carries a
floating name tag (tap it to walk over). Nothing about them is invented: the
name, description, skills, conversation count and on-chain badge all come from
the agent's public record, and an agent still wearing an onboarding placeholder
name or bio is never introduced by it.

Within reach the prompt reads Talk to <name>; press E (or tap the tag again)
and the conversation panel opens. Messages go to `POST /api/chat` with the
agent's id and a grounding system prompt built from its public record, so the
agent answers as itself; replies stream in as they are generated, appear above
the agent's head as a speech bubble, and can be read aloud through
`POST /api/tts/speak` (the speaker toggle in the panel header, remembered in
`localStorage`). The footer opens the agent's profile as a desktop window, and
"Put this agent on your site" shows the one-tag embed (`<agent-3d
agent-id="…" chat voice>`) that puts that exact agent, body and brain, on any
web page: the 3D agent layer of the internet, demonstrated in place. Rate
limits (429) and a signed-out chat gate (401) are rendered as a note with a
Try again button; a failed TTS call is a toast and the text stays. Esc closes
the panel, sitting down or entering a building closes it too.

Which agents qualify, where they stand, the prompt distances, the SSE parser,
the embed snippet and the grounding prompt live in
`src/desktop/world/cast.js` (pure rules, unit tested in
`tests/world-cast.test.js`); `agents.js` spawns and animates the bodies;
`talk.js` is the panel.

### Gems

`GET /api/world/gems` returns the caller's balance (`gems` by id, `points`,
`total`, `recent`, the gem `table` and `dig_seconds`). `POST /api/world/gems`
with `{ node: "vein-a" }` completes a dig and returns the gem. Visitors mine
under the stable anonymous browser id the walk pages use (`twx_walk_anon`,
sent as `anonId`); a signed-in dig that carries that id adopts the browser's
gems onto the account, so nothing mined before signing in is lost. The server
refuses a dig that comes sooner than the dig time allows (`429 dig_too_soon`,
with `retry_in_sec`), stops at 300 digs a day (`429 daily_cap`) and rejects an
unknown vein (`400 invalid_node`). Table and rules: `api/_lib/world-gems.js`;
storage: migration `api/_lib/migrations/20261015000000_world_gems.sql`.

## The Grid

A second place to walk: a neon wireframe room where the platform's apps are things you walk up to, built in [src/desktop/grid/](../src/desktop/grid). Enter it from the campus HUD's Grid button, or open `/desktop?world=grid`.

- **Surfaces.** A live board on the back wall (new agents from `/api/agents/public`, launches from `/api/pump/launches`, wallet moves from `/api/pulse`, the `$THREE` quote from `/api/three-token/stats`, totals from `/api/stats`), a Directory wall listing every desktop app, a Pulse wall, and one standing kiosk per dock app. Nothing is hardcoded: a feed that has not landed draws a skeleton, a failed feed says so and retries every 30 seconds.
- **Use.** WASD to walk, Shift to run, drag to look, `C` for the camera. Step up to a surface and press `E` (or tap it) to open that app on the desktop. The Campus and Desktop buttons leave the room.
- **Byte tier.** The bar at the bottom is your tier on the byte ladder (Byte to Yottabyte), read from the gems you mined in the campus (`/api/world/gems`). The ladder lives in `logic.js` (`TIERS`).
- **Rules.** Pure layout, proximity and tier maths are in `grid/logic.js` and covered by `tests/desktop-grid.test.js`. Kiosks are solid. The scene loads on first use, so the desktop boot stays light.

## What is in it

- **Theme.** The CTRL design system (Windows-12 lineage): Mica gradients, glass
  and blur presets, the CTRL token names, light and dark. Dark is the default.
  Light follows the site-wide `twx_theme` switch, so the desktop and every
  framed page flip together. Tokens: `src/desktop/theme.css`, which resolves colours and motion timings from the site-wide canonical vars in `/tokens.css` (the desktop page links that sheet).
- **Shell.** Floating taskbar with pinned and running apps, Start menu, system
  tray, notification centre and calendar, lock screen, power menu, Run and About
  dialogs, desktop icons and files, right-click menus. `src/desktop/shell.js`
  and `src/desktop/chrome/` (see "The shell" below).
- **Windows.** Drag, eight-handle resize, snap to left, right or top edge,
  minimize, maximize, Alt+Tab, Alt+W. On a phone every window is full screen.
  `src/desktop/wm.js`; geometry in `src/desktop/layout.js` (unit tested).
- **Apps.** The curated set in `src/desktop/apps.js`, plus every internal page in
  `public/nav-data.js`, so the launcher cannot drift from the site navigation.
  Search with Ctrl+K or the Start menu.

## Working like a computer

- **Icons.** Every app has a desktop icon on a snap grid. Click selects, Ctrl or Shift extends the selection, double-click (or Enter) opens, and a tap opens on touch. Drag to move one icon or a whole selection; drops land on the nearest free cell. Arrow keys move focus, Ctrl+Arrow nudges, Ctrl+A selects all, Delete removes an icon from the desktop.
- **Styles.** Settings, Personalization, Style switches the whole shell, not just colours. **Fluent**: Mica windows, a centred taskbar and Snap layouts. **Aqua** (default): a menu bar across the top that names the window in front (click it for Minimize, Zoom, Snap layouts, Reload, Quit), a floating dock that magnifies under the pointer, and traffic-light window controls on the left. Aqua uses cool neutral glass: app icons are glowing glyphs on dark glass tiles tinted by each app's hue, the dock and widgets are deep glass with a lit top edge, the app in front is marked by an accent bar in the dock, and the focused window gets a hairline accent glow. **Classic**: bevelled 9x chrome, navy title bars and a taskbar with a labelled button per window. Saved as `style` in `tws:prefs`. On a phone every style keeps a single bottom bar, so Aqua falls back to the Fluent taskbar there.
- **Snap.** Drag a window to the top edge to maximize, a side to fill that half, or a corner for a quarter. Hover the maximize button (or press Alt+Z) for the Snap layouts flyout: halves, two-thirds and a third, thirds, a main window with a stack, quarters, and a centred focus layout. Layouts narrower than a usable window are hidden on small screens. After a window lands in a layout, Snap assist offers the other open windows for each empty zone; pick one per zone, or press Esc or click the backdrop to stop. Ctrl+Alt+Left and Right snap the focused window to a half, Ctrl+Alt+Up maximizes, Ctrl+Alt+Down restores and then minimizes.
- **Motion.** Minimize flies the window into its taskbar button and restore flies it back; snapping, maximizing and restoring morph between the two frames. Every motion is skipped when the system asks for reduced motion.
- **Peek.** Hover a running app in the taskbar for its window card (title, page, state, close). Hover the card and every other window fades out so the one you are pointing at shows through. The taskbar marks running apps with a short pill and the window in front with a long accent pill; pinned apps that are not running show none.
- **Rubber band.** Drag on the empty desktop to draw a selection box; Ctrl or Shift adds to the current selection.
- **Right-click.** The desktop menu has View (icon size, auto arrange, select all), Sort by, Refresh, New (Folder, Text document), Edit widgets, Add a widget, Open in Terminal, Open Desktop folder, Run, Display settings (Desktop and taskbar), Personalize (Personalization) and About. App icons open or remove the selection; file icons add Open with Files, Rename (F2), Delete and, for pictures, Set as desktop background; the Trash adds Empty Trash.
- **Files on the desktop.** The desktop is the `/Desktop` folder of the OS file system, so anything saved there (from Notepad, Paint, Camera, the Terminal or File Explorer) appears as an icon at once, and New, Rename and Delete on the desktop write through to it. Drop files from your computer onto the desktop to import them. Delete moves to the Trash. Computer and Trash sit on the desktop like any other icon.
- **All Apps.** A native app listing every app and page from the site navigation, with Open and Add to desktop for each.
- **Settings.** Profile (name, avatar colour), Arrival (start in the campus or on the desktop, startup chime, a Walk the campus button), Personalization (style, dark, light or match system, seven accents, the built-in wallpapers or your own photo; the default is `graphite`, a quiet neutral dark with a faint violet corner glow; `horizon` is a near-black field with a slowly drifting perspective grid that runs toward a horizon line lit in the accent colour (static under reduced motion, a pale sky in light mode), `bubbles` floats glass spheres over a violet field, `Harvest` is a golden-hour valley with drifting leaves, `Haunted` is the Halloween weekend gift, and `three.ws` is the classic site's violet glow over a hairline grid), Desktop and taskbar (icon size, taskbar alignment, 24-hour clock), and Session and storage. While a season is live (Halloween 2026, then Autumn 2026 through November) Personalization also shows a Season switch ('Halloween look' or 'Autumn look') that applies the seasonal wallpaper, accent, headings and boot and lock screens; picking your own accent or wallpaper turns it off. Harvest stays a regular wallpaper all year. See [seasonal-drops.md](seasonal-drops.md).
- **Session.** Open windows and their geometry, icon layout, preferences, recent apps and the custom wallpaper are saved in this browser (`tws:desktop`, `tws:icons`, `tws:prefs`, `tws:recent` in localStorage; the wallpaper image in IndexedDB database `tws-desktop`) and restored on reload. Settings can export the session to a JSON file, import one (only known `tws:` keys are accepted, files over 2 MB are refused), close all windows, or reset everything. Nothing is sent to a server.

## The shell

`src/desktop/chrome/` holds the parts of the shell that make it feel like an operating system rather than a page. Pure rules live in `chrome/logic.js` (clock formatting, battery and network readouts, the notification log, Run parsing; unit tested in `tests/desktop-chrome.test.js`); the UI is `chrome/index.js` and `chrome/chrome.css`.

- **Taskbar.** In Fluent the taskbar is a floating island centred above the bottom edge (or anchored left with the taskbar alignment setting): Start, Widgets and Assistant on the left, pinned and running apps in the middle, the tray on the right. On a phone it is a compact full-width bar.
- **Start.** Your avatar overlaps the top edge above a search field. Below, an A to Z list of every app and page on the left and, on the right, the time and date, a Pinned grid (with All to expand), and Recommended (recent files from the file system and recent apps). Search covers apps, pages and files and folders. The footer opens Documents, Pictures, Music, Downloads and Settings, and holds Walk the campus, classic view and the power menu.
- **Tray.** One status pill shows network (from the Network Information API), volume and battery (from the Battery Status API; hidden when the browser has none). Click it for quick settings: dark mode, night light, do not disturb, energy saver, system sounds, full screen, brightness and volume sliders, connection and battery details, and your account with Settings and power.
- **Notifications and calendar.** The clock opens the notification centre over a month calendar. Apps post with `notify({ title, body, app })` (passed to every native app); each notification shows as a toast, lands in the centre, and opens its app when clicked. Do not disturb holds the toasts but keeps the log. The log is saved in `tws:notifications`.
- **Lock and power.** Ctrl+Alt+L (or Lock in the power menu) shows the lock screen: large time and date over the wallpaper, network and battery in the corner; any key or click reveals the sign-in card. The power menu offers Lock, Sign in or Sign out, Restart (saves the session, closes every window and reloads) and Shut down (saves, closes every window and leaves a dark screen with a power button).
- **Run and About.** Ctrl+Alt+R opens Run: type an app, a page, a folder path or a URL. About shows the version, browser, platform, processor cores, memory, display, storage used, network, battery and account, read from the browser's own APIs. Run keeps a history of what you typed in `tws:run`.
- **Keyboard.** Ctrl+Esc opens Start. With Ctrl+Alt: R Run, L lock, D show desktop, A quick settings, N notifications, T Terminal, E File Explorer, I Settings, M Task Manager, W widgets, C assistant.
- **Widgets and assistant.** The Widgets button opens the widgets board and the Assistant button opens the chat panel; widgets pinned to the desktop sit below every window. In edit mode (right-click the desktop, Edit widgets) drag a widget by its header to move it, or focus the widget and press an arrow key to move it one cell; a move hops over neighbours and is announced to screen readers. Esc or Done leaves edit mode. Both live in `src/desktop/widgets/` and `src/desktop/assistant/`.

## The OS layer: file system and native apps

`src/desktop/os/` ([README](../src/desktop/os/README.md)) gives the desktop the apps a real computer ships with. Everything is real: no mock data, no seeded sample files.

- **File system.** `os/fs.js` is a virtual file system in IndexedDB (`tws-os`, store `fs`) with Desktop, Documents, Pictures, Downloads, Music, Videos and a Trash. Files hold Blobs; delete moves to the Trash and remembers the origin; move, copy, rename, restore and permanent delete are atomic transactions. Nothing leaves the browser.
- **Apps** (lazy loaded from `os/registry.js`): File Explorer, Notepad, Photos, Calculator (standard, scientific, programmer, converter), Clock (world clocks, alarms, timers, stopwatch), Weather (Open-Meteo, any city), Camera (`getUserMedia`, photos and video saved to the file system), Paint, Terminal (a real shell over the file system plus `three price`, `three agents`, `curl`, `weather`), Task Manager (live frame rate, heap, main-thread load, network and battery from real browser APIs; unsupported metrics say so) and Media Player (audio visualizer, video, Picture-in-Picture).
- **Opening files.** `ctx.openPath(path)` routes by type: folders to File Explorer, text to Notepad, pictures to Photos, audio and video to the Media Player.
- **Adding an OS app.** Add an entry to `os/registry.js`, a module in `os/apps/<id>.js` exporting `mount(host, ctx)`, and a `<id>.css` scoped under `.napp-<id>`.

## URLs and preferences

| What | How |
| --- | --- |
| Open an app on load | `/desktop?app=forge` or `/desktop#app=forge` (skips the campus, lands on the desktop) |
| Walk in as your avatar | `/desktop?world=1` or `/desktop#world` (ignores the Arrival preference) |
| Straight to the desktop this once | `/desktop?world=0` |
| Force the desktop | `/desktop?view=desktop` (also remembers the classic-vs-desktop choice) |
| Skip the boot screen | `/desktop?boot=0` (tests and embeds) |
| Where to start every time | Settings, Arrival, Start in (`startIn` in `tws:prefs`). Without WebGL the desktop opens directly and the World button is hidden. |
| Classic site | `/`, or the taskbar button. Remembered in `tws:view`: with it set, `/desktop` sends the visitor to `/` |
| Session | Window layout is saved in `tws:desktop` and restored on reload |

## How a framed page behaves

The iframe is named `tws-os:<app>`. `public/nav.js` sees that name and drops the
site header, footer and floating widgets in that frame (class `tws-in-os`), so a
window is all content. The same page opened in a normal tab is unchanged.

## Adding an app

Add an entry to `APPS` in `src/desktop/apps.js` (id, title, href, hue, icon,
size) and an icon glyph in `src/desktop/icons.js` if needed. Add the page link
to the no-JS list in `pages/desktop.html`; `tests/desktop-page.test.js` fails
until the two agree. A new skeleton or page needs no other wiring.

## Verify

`npm run dev`, then `node scripts/desktop-world-smoke.mjs http://localhost:3000`
drives the whole arrival in a real browser (it opens `/?world=1`, which the
homepage forwards to `/desktop?world=1`): it reads every boot line, the
lock greeting and chips, walks in, lists the agents on the campus, walks up to
one, waits for the greeter's hello, talks to the agent and prints its reply
and the embed snippet, runs to the desk and sits down, checks the desktop,
teleports to the Exchange and opens Trenches, picks up the phone, opens the
gem panel, cycles the camera and checks the phone layout, then prints every
console error and every failed or 5xx request. With the default Vite proxy
(`/api` to production) every step runs against live data. To run against a
local API (`PORT=3018 node --env-file=.env.local server/index.mjs`, Vite with
`DEV_API_PROXY=http://localhost:3018`) the gem endpoint needs a database, the
agents need `S3_PUBLIC_DOMAIN` set so `avatar_model_url` is populated, and
anonymous chat needs one of `GROQ_API_KEY`, `OPENROUTER_API_KEY` or
`NVIDIA_API_KEY`; without a key the panel shows the sign-in note instead of a
reply. `node scripts/desktop-smoke.mjs http://localhost:3000` is the shorter
desktop-only drive. The Playwright spec
[`tests/e2e/desktop-os.spec.js`](../tests/e2e/desktop-os.spec.js) is the
repeatable gate for the OS itself: boot to the lock screen and in, every
native app opening from Start search and mounting its own UI, window chrome
(maximize, restore, minimize to the taskbar, close), the calculator and
terminal doing real work, a Notepad file that File Explorer lists after a
reload, a wallpaper change that persists, the system shortcuts (Run, Start,
Alt+Tab, Alt+W, show desktop, lock) without a mouse, widgets that keep focus off
themselves and fill their cards, notification cards, the taskbar at 360, 390 and
430px phone widths, and an axe WCAG 2.1 AA scan in dark and light (`E2E_PORT=3107 npx playwright test tests/e2e/desktop-os.spec.js
--retries=0`). Unit tests: `npx vitest run tests/desktop-boot.test.js
tests/world-places.test.js tests/world-cast.test.js tests/world-ticker.test.js
tests/desktop-layout.test.js tests/desktop-page.test.js`.

## Windows and Edge

The installed app (from Edge's install button or the Microsoft Store MSIX)
registers itself with Windows through the web app manifest, which lives in the
VitePWA `manifest` block of `vite.config.js` and is served at
`/manifest.webmanifest`. A Store install runs on the same Edge runtime, so
every member below behaves the same way in both.

| Member | What the person gets | Where it is handled |
| --- | --- | --- |
| `file_handlers` | Double-click a `.glb`, `.gltf` or `.vrm` in File Explorer (or use Open with) and it opens in the viewer. The file is read locally and never uploaded; **Save to account** uploads it only when pressed. FBX and OBJ are not claimed because `/app` does not load them. | `/app?source=file-handler`, [`src/pwa/launch-files.js`](../src/pwa/launch-files.js), wired in `App._wireLaunchQueue` in `src/app.js` |
| `protocol_handlers` | `web+threews://agent/<id>`, `web+threews://model/<uuid>` and `web+threews://forge?prompt=...` links from Teams, Outlook, Word, the Run box or any browser open the app on that agent, model or forge prompt. | `/open?link=%s`, [`src/pwa/protocol-link.js`](../src/pwa/protocol-link.js) (parser), [`src/open-link.js`](../src/open-link.js) (page) |
| `launch_handler` | `client_mode: ['navigate-existing', 'auto']`. A second launch (a file, a link, a shortcut) reuses the open window instead of stacking a new one, and the launch params reach the page again. `focus-existing` was not used because it would leave a page with no launch consumer showing. | Browser |
| `edge_side_panel` | Pin three.ws to the Edge sidebar at a 400px preferred width: chat with your default agent, a quick text to 3D prompt with live progress, and your six most recent models. Sign in from the panel's header; the login page returns to `/sidebar`. | [`pages/sidebar.html`](../pages/sidebar.html), [`src/sidebar.js`](../src/sidebar.js) |
| `display_override: window-controls-overlay` | With the title bar hidden, the site nav becomes the title bar: it drags the window, its controls stay clickable, and it pads itself clear of the caption buttons with `env(titlebar-area-*)`. | `public/nav.css`, `src/sidebar.css` |

**web+threews links.** The parser accepts only the three routes above. It
rejects any other scheme (`javascript:`, `data:`, `https:`), protocol-relative
and backslash escapes, path traversal in raw or percent-encoded form, model ids
that are not UUIDs, agent ids outside `[A-Za-z0-9_-]{1,128}`, control
characters, broken percent-encoding, prompts over 1000 characters and links over
2048. A rejected link stays on `/open` with a sentence saying what was wrong and
links to Browse agents, the forge and the file viewer. Agent links open
`/agents/<id>`, model links `/m/<uuid>`, forge links `/forge?prompt=...`.

**The side panel opens `start_url`.** Edge loads the manifest's `start_url` in
the panel, not a dedicated URL (`start_url` is `/?source=pwa`), so `pages/home.html` and `pages/desktop.html` each forward any client
carrying the `Edge Side Panel` User-Agent Client Hint brand (or the same token
in the User-Agent string) to `/sidebar`. Microsoft marked the sidebar PWA
feature as being deprecated in July 2026
([Build a PWA for the sidebar in Microsoft Edge](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/sidebar)).
The member stays in the manifest while Edge still honours it, and `/sidebar`
also works when added to the sidebar as a plain site.

**Store packaging.** `npm run package:microsoft-store -- --check` validates
these members before PWABuilder packages the MSIX. It requires all three model
extensions, a `web+` lowercase scheme (or a safelisted one) with a `%s` URL in
scope, known `client_mode` values and a numeric side panel width. It also fetches
`/sidebar`, the file handler action and a sample protocol target. It reads the
live manifest by default; to check a local build before deploying, serve it and
pass `--manifest-url http://localhost:<port>/manifest.webmanifest` (loopback
http counts as a secure context):

```bash
npx vite build
THREE_WS_DIST_ROOT=dist PORT=3106 node server/index.mjs &
npm run package:microsoft-store -- --check --manifest-url http://localhost:3106/manifest.webmanifest
```

**Tests.** `npx vitest run tests/pwa-protocol-link.test.js
tests/pwa-launch-files.test.js tests/microsoft-store-pwa.test.js` covers the
parser (including hostile links), the launch queue reader and the packaging
checks. `E2E_PORT=3105 npx playwright test tests/e2e/pwa-file-handler.spec.js
--retries=0` delivers a real GLB from `public/accessories/` through the launch
queue, asserts that it renders in the viewer, and asserts that no request
carries it.

**Checking on Windows.** Install from Edge or the Store, then:
1. Double-click a `.glb` in File Explorer and allow the one-time prompt.
2. Press Win+R, enter `web+threews://forge?prompt=a%20brass%20owl` and check the
   forge opens with the prompt filled in.
3. Open a second file and check the existing window takes it.
4. Add three.ws to the Edge sidebar and check `/sidebar` loads at 400px.
5. Toggle the title bar (the chevron in the app's title bar) and check the nav
   drags the window.

References: [Handle files in a PWA](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/handle-files),
[MDN file_handlers](https://developer.mozilla.org/docs/Web/Manifest/file_handlers),
[MDN protocol_handlers](https://developer.mozilla.org/docs/Web/Manifest/protocol_handlers),
[MDN launch_handler](https://developer.mozilla.org/docs/Web/Manifest/launch_handler),
[Window Controls Overlay](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/window-controls-overlay).

## Provenance

The visual design language and token values are ported from CTRL
(`nirholas/CTRL`), whose theme descends from the open-source Win12 project. The
DOM and JavaScript here are written for three.ws and share no code with it.

The three shell styles follow the long-standing conventions of Windows 11
(Snap layouts, Snap assist, taskbar peek), macOS (menu bar, magnifying dock,
traffic-light controls) and Windows 9x (bevelled chrome). The open-source web
desktops collected on GitHub were studied for interaction detail only; the
code and CSS are original to three.ws.
