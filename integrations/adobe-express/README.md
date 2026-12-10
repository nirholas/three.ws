# three.ws for Adobe Express

An Adobe Express add-on that generates a 3D model from a text prompt with three.ws Forge and adds it to a design as a still render or a looping turntable GIF. It runs entirely in the Express add-on panel and talks straight to the three.ws API with the user's own API key. There is no separate backend.

Requires a free three.ws account. Not yet listed: submission to Adobe is an owner step ([SUBMITTING.md](SUBMITTING.md)).

## What it does

1. **Connect.** The user pastes a three.ws API key (the panel links to https://three.ws/dashboard/api-keys, Connector preset). The key is checked with `GET /api/v1/me` and must carry the `generate` scope. It is kept with `addOnUISdk.instance.clientStorage` (per user, per add-on) and in memory if that storage is unavailable ([src/core/storage.js](src/core/storage.js)).
2. **Create.** A prompt and a quality (Draft, Standard, High) go to `POST /api/forge`. The panel polls `GET /api/forge?job=<id>` with a progress bar and a Cancel button. A job that is abandoned still finishes and shows up under My models.
3. **My models.** `GET /api/forge/mine` lists the account's finished models as a thumbnail grid.
4. **Add to design.** For a chosen model the user picks an angle (three-quarter, front, side, back) and a background (transparent, white, dark), then:
   - **Add image to design** renders a 1536 px PNG with `GET /api/render/glb` and places it with `addOnUISdk.app.document.addImage`.
   - **Add turntable GIF to design** renders a 360 degree GIF with `GET /api/render/animate?format=gif` and places it with `addAnimatedImage`.

The panel follows the Express light and dark theme (`app.ui.theme` and the `themechange` event).

## Layout

```
src/manifest.json   add-on manifest v2: one panel entry point, popups allowed for the API key link
src/index.html      panel markup and theme-aware styles
src/index.js        DOM glue: sign-in, create, library, add to design
src/core/           framework-free ES modules: API client, Forge polling, render URLs, insertion, storage, errors
test/               node:test suite; live-run.json is a recorded production run
assets/             icon-512.png and icon-1024.png for the listing
```

There is no bundler. `ccweb-add-on-scripts build` copies `src/` to `dist/`, validates the manifest and the browser loads the ES modules as written.

## Develop

Node 20 or later.

```bash
cd integrations/adobe-express
npm install
npm test            # node:test: 25 tests, no network
npm run build       # copies src/ to dist/ and validates the manifest
npm run package     # dist.zip, the file uploaded to Adobe
npm start           # local add-on server for Express (serves the add-on locally for Express, see SUBMITTING.md)
```

`test/live-run.json` is trimmed from the recorded production run in `integrations/zapier/test/fixtures/live-run.json` (account, Forge submit, running and done polls, model list, invalid job), so the client is tested against real response shapes.

## Server dependencies

The same two three.ws API changes as the Canva app ship with this add-on and need a production deploy before it works end to end:

- `GET /api/render/animate?format=gif` returns an animated GIF (the default stays APNG, which Express does not accept).
- CORS answers the add-on origin (`https://*.adobe-addons.com`) on `/api/forge`, `/api/render/glb` and `/api/render/animate`. Other CORS rules are unchanged.

Public render endpoints are limited to 60 renders per 10 minutes per IP.

## Notes

- The manifest `name` must match `^[a-zA-Z0-9]+[a-zA-Z0-9 ]{2,44}$`, so it cannot contain a dot: the add-on is named `three ws 3D` in the manifest. The listing name shown to users is set in the Adobe submission form ([LISTING.md](LISTING.md)).
- The `testId` in the manifest is for local testing. Adobe assigns the production add-on id on submission.
- The add-on iframe origin (`*.adobe-addons.com`) has not been confirmed against a live add-on. If Express serves the panel from another origin, the browser console shows the blocked origin and `ADOBE_ADDON_ORIGIN` in `api/_lib/http.js` needs that host added.
- The package scripts pass `--analytics off` so builds never prompt for Adobe telemetry consent.
