# three.ws for Canva

A Canva app that generates a 3D model from a text prompt with three.ws Forge and adds it to a design as a still render or a looping turntable. It runs entirely in the Canva editor panel and talks straight to the three.ws API with the user's own API key. There is no separate backend.

Requires a free three.ws account. Not yet listed: submission to Canva is an owner step ([SUBMITTING.md](SUBMITTING.md)).

## What it does

1. **Connect.** The user pastes a three.ws API key (the panel links to https://three.ws/dashboard/api-keys, Connector preset). The key is checked with `GET /api/v1/me` and must carry the `generate` scope. It is kept in `localStorage` when the iframe allows it and in memory otherwise ([src/core/storage.ts](src/core/storage.ts)).
2. **Create.** A prompt and a quality (Draft, Standard, High) go to `POST /api/forge`. The panel polls `GET /api/forge?job=<id>` with a progress bar and a Stop waiting button. A job that is abandoned still finishes and shows up under My models.
3. **My models.** `GET /api/forge/mine` lists the account's finished models as a thumbnail grid.
4. **Add to design.** For a chosen model the user picks an angle (three-quarter, front, side, back) and a background (none, white, dark), then:
   - **Add image to design** renders a 1536 px PNG with `GET /api/render/glb`, uploads it to the user's Canva media library with `upload()` (`aiDisclosure: "app_generated"`) and places it with `addElementAtPoint` or `addElementAtCursor`, whichever the current page supports.
   - **Add turntable to design** renders a 360 degree GIF with `GET /api/render/animate?format=gif` and uploads it as a Canva video (`image/gif`, which Canva treats as video) by public URL. The panel renders it once first so a render failure reaches the user and the edge cache is warm when Canva fetches it.

Every asset carries alt text and the AI disclosure Canva requires for generated content.

## Layout

```
canva-app.json            manifest: design_editor intent, permissions canva:design:content:write and canva:asset:private:write
src/index.tsx             prepareDesignEditor entry
src/intents/design_editor app shell (tabs, sign-in gate) and its tests
src/ui/                   sign-in, generate, library and model panels (Canva App UI Kit)
src/core/                 framework-free logic: API client, Forge polling, render URLs, insertion, storage, errors
src/core/__tests__/       client, polling, URLs, storage and insertion tests; live-run.json is a recorded production run
assets/                   icon-512.png and icon-1024.png for the Developer Portal listing
```

## Develop

Node 22 or later.

```bash
cd integrations/canva
npm install
npm test              # jest: 30 tests, no network
npm run lint:check    # eslint with the Canva app rules, then tsc
npm run build         # dist/app.js and dist/messages_en.json (no login needed)
npm start             # local dev server for the Canva preview, needs CANVA_APP_ID after the app is created in the portal
```

`src/core/__tests__/live-run.json` is trimmed from the recorded production run in `integrations/zapier/test/fixtures/live-run.json` (account, Forge submit, running and done polls, model list, invalid job), so the client is tested against real response shapes.

## Server dependencies

Two three.ws API changes ship with this app and need a production deploy before it works end to end:

- `GET /api/render/animate?format=gif` returns an animated GIF (default stays APNG). Canva and Adobe Express accept GIF, not APNG.
- CORS now answers the Canva app origins (`https://app-<id>.canva-apps.com`, `canva-apps-dev.com` for preview) and the Adobe Express add-on origin on `/api/forge`, `/api/render/glb` and `/api/render/animate`. Other CORS rules are unchanged.

Public render endpoints are limited to 60 renders per 10 minutes per IP. Canva fetches the turntable GIF from its own servers, so heavy use of one popular model is served from cache.

## Notes

- Canva keeps the app name, description and icon in the Developer Portal, not in `canva-app.json`. Use [LISTING.md](LISTING.md) and the files in `assets/`.
- The iframe origin pattern (`app-<id>.canva-apps.com`) comes from Canva's documentation and has not been confirmed against a live app, because no app has been created yet.
