# Submitting three.ws to Adobe Express

The add-on builds, packages and passes its tests. Nothing has been loaded in Adobe Express and nothing has been submitted. Production three.ws must be deployed first, because the add-on depends on the GIF turntable and CORS changes ([README](README.md#server-dependencies)).

## State

Checked 2026-12-10:

- `npm test`: 25 tests pass. `npm run build`: manifest validates. `npm run package`: `dist.zip` holds the manifest, `index.html`, `index.js` and `core/*.js`.
- Not exercised in Express: the add-on has not been loaded in the editor, so the panel, the SDK calls (`addImage`, `addAnimatedImage`, `clientStorage`) and the iframe origin are unconfirmed against the live product.

## Owner steps

1. **Developer access.** Sign in to https://developer.adobe.com/console with the three.ws Adobe ID and accept the Express add-on developer terms.
2. **Load it locally.** Enable add-on testing for your Adobe account in Express (Adobe documents the toggle in its add-on developer guide), then run `npm start` in this directory and connect to the local URL it prints. Check: sign in with a Connector API key, generate a Draft model, add an image, add a turntable, open My models, switch Express between light and dark.
3. **Confirm the origin.** If a request is blocked by CORS, copy the origin from the browser console and add its host to `ADOBE_ADDON_ORIGIN` in `api/_lib/http.js` (currently `https://*.adobe-addons.com`).
4. **Package.** `npm run build && npm run package` produces `dist.zip`.
5. **Submit.** In the Adobe Developer Console, create the add-on listing, upload `dist.zip`, then paste the text and links from [LISTING.md](LISTING.md) and upload `assets/icon-512.png` and the screenshots. Adobe reviews the add-on before it appears in the Express add-on marketplace.

## After approval

Adobe's partner program is a later step ([docs/partners/big-tech-programs.md](../../docs/partners/big-tech-programs.md)).
