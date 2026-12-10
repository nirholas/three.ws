# Submitting three.ws to the Canva Apps Marketplace

The app builds, passes its tests and lints clean. Nothing has been created in the Canva Developer Portal and nothing has been submitted. Production three.ws must be deployed first, because the app depends on the GIF turntable and CORS changes ([README](README.md#server-dependencies)).

## State

Checked 2026-12-10:

- `npm test`: 30 tests pass. `npm run lint:check`: clean. `npm run build`: `dist/app.js` 1.27 MB (limit 5 MB), 40 messages extracted.
- Not exercised in the Canva editor: no app ID exists, so the panel has not been loaded in a real Canva design.

## Owner steps

1. **Developer account.** Sign in at https://www.canva.com/developers/ with the three.ws Canva account and accept the developer terms.
2. **Create the app.** Developer Portal, Your apps, Create an app. Choose the Design Editor intent. Name: `three.ws 3D`. Note the **App ID**.
3. **Point the portal at the bundle.** Under Configure your app, App source, upload `dist/app.js` after `npm run build`, or run `npm start` and use the local dev URL for testing. Add `app-<App ID>.canva-apps.com` and the preview origin to the Security settings if the portal asks for them.
4. **Test it in a design.** Open a design, Apps, three.ws 3D. Check: sign in with a Connector API key, generate a Draft model, add an image, add a turntable, open My models. If the add-image or turntable step fails with a CORS error, confirm production is deployed and send the failing origin from the browser console to the three.ws API owner: `api/_lib/http.js` allows `https://*.canva-apps.com` and `https://*.canva-apps-dev.com`.
5. **Complete the listing.** Paste text and links from [LISTING.md](LISTING.md). Upload `assets/icon-512.png` and the screenshots.
6. **Submit for review.** Developer Portal, Submit. After a rejection Canva asks for a new version, and settings cannot be changed while a review is open.

## After approval

Canva's Premium Apps Program is a later step ([docs/partners/big-tech-programs.md](../../docs/partners/big-tech-programs.md)).
