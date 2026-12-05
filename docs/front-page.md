# The model archive

`/archive` is an image-first archive of every public 3D model made on three.ws. The
work is the page: a quiet header, one line of intro with a prompt box, a row of
category chips, a sort control, and a masonry feed that keeps paging as you
scroll. Each card opens the model at `/m/:id`; hovering shows the prompt, the
like count and a "Make one like it" button that opens the Forge with that
prompt filled in. A creator's avatar, when the model has a signed-in maker,
links to their profile at `/u/:username`.

Until 2026-12-05 the archive was the homepage at `/`. The landing page at
`pages/home.html` (briefly at `/classic`, which now 301s to `/`) is the homepage
again, and the web desktop is at [`/desktop`](desktop.md).

## What a visitor sees

- **Header.** The logo, four links (Models, Avatars, Agents, Desktop), Sign in
  (swapped for My creations once the account check says the visitor is signed
  in), and Create.
- **Intro.** "Type a sentence. Get a 3D model.", the live archive count, and a
  prompt box that submits to `/forge?prompt=`. An empty submit nudges the box
  instead of navigating. Press `/` anywhere to focus it.
- **Chips and sort.** All, Avatars, Items, Accessories, Creatures, Vehicles,
  Scenes; Latest or Most liked. Both are real links (`/archive?category=avatar`,
  `/?sort=top`), so they are crawlable and shareable, and the page upgrades
  them to in-place updates with history entries. Back and Forward work.
- **Feed.** One column on phones, then 2, 3 and 4 as the feed widens (460, 760
  and 1120px). Each picture is decoded off-screen first and placed by its real
  aspect ratio in the shortest column, so cards never jump. Skeletons hold the
  space while a page loads. A picture that fails to load is dropped instead of
  leaving a hole.
- **States.** An empty category says so and links to the Forge. A failed load
  says what went wrong and offers Try again. The end of the archive says so.
- **Touch.** Without hover, the prompt sits under each picture and the remix
  action is an always-visible spark.

## Theme

The homepage is light by default. It turns dark only when the visitor picked
dark (`twx_theme=dark`), or picked auto on a system that prefers dark. Every
colour comes from the shared tokens in `public/tokens.css`, so the dark variant
needs no separate stylesheet.

## Data

One endpoint: `GET /api/forge-gallery?scope=archive`.

| Param | Values |
| --- | --- |
| `sort` | `fresh` (default) or `top` |
| `category` | `avatar`, `item`, `accessory`, `creature`, `vehicle`, `scene` |
| `cursor` | the previous page's `next_cursor` |
| `limit` | 1 to 48, default 24 |

It returns `{ enabled, creations, next_cursor, sort, category, total }`, where
`total` is only on the first page. Pagination is a keyset cursor over
`(created_at, id)` for Latest and `(vote_count, created_at, id)` for Most
liked, so no card repeats or goes missing while new models arrive. The archive
only shows models that are public, finished, have a picture and a GLB, were not
rejected, and that the content screen did not hold or block. Responses are
publicly cacheable for 60 seconds. A bad category or cursor answers 400; a
database failure answers 503 with `retry-after: 30`.

## Old links

Links shared while the archive lived at `/` keep working: the homepage forwards
`/?category=` and `/?sort=` to `/archive` with the query and hash intact. It also
forwards every old desktop link to `/desktop` (`?view=`, `?world=`, `?go=`,
`?boot=`, `?app=`, the installed app's `?source=pwa` start URL, `#world` and
`#app=`) and sends the Edge side panel to `/sidebar`. Those forwards live in the
head of `pages/home.html` and are tested in `tests/homepage-route.test.js`.

## Code

- [pages/front.html](../pages/front.html): the page and its theme boot.
- [src/front/](../src/front/README.md): `logic.js` (pure URL state, masonry and
  card text, unit tested), `main.js` (feed, layout, controls), `front.css`.
- [api/_lib/forge-store.js](../api/_lib/forge-store.js) `listArchive` and the
  `scope=archive` branch of [api/forge-gallery.js](../api/forge-gallery.js).

## Tests

- [tests/front-page.test.js](../tests/front-page.test.js): URL state, masonry
  placement, card text, the page markup, and the forward and theme scripts run
  in a vm.
- [tests/forge-archive.test.js](../tests/forge-archive.test.js): the archive
  query and endpoint on real SQL (PGlite): visibility and safety filtering,
  categories, both cursor walks, captions and creators, errors.
