# src/front

The model archive at `/archive` (`pages/front.html`): a masonry archive of every public 3D
model made on three.ws. Feature doc: [docs/front-page.md](../../docs/front-page.md).

| File | What it does |
| --- | --- |
| `logic.js` | Pure rules: categories and sorts, `?category=&sort=` parsing and writing, `/archive` links, the feed URL, column count by width, shortest-column placement, aspect-ratio clamp, card title, alt text, remix link, empty-state copy, count formatting. No DOM; tested in `tests/front-page.test.js`. |
| `main.js` | The page: builds the columns, loads pages from `/api/forge-gallery?scope=archive` with skeletons and infinite scroll, decodes each picture before placing it, wires chips, sort, history, the prompt box and the signed-in swap. |
| `front.css` | Layout and look on the shared tokens (`public/tokens.css`), so it follows `data-theme`. |

The page's DOM contract (the ids `main.js` looks up) is checked by
`tests/front-page.test.js`, so renaming an id in one place fails the suite.
