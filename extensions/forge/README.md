# three.ws Forge browser extension

Make a 3D model from your toolbar. Type a short description, or right-click any image on a website and choose **Make a 3D model from this image**, and the extension sends it to [three.ws Forge](https://three.ws/forge). A few seconds to a couple of minutes later you get a textured GLB you can rotate in the popup, download, or share as a link.

It does one job, with an API key, and talks to nothing but three.ws.

## Use it

1. Install it (Chrome Web Store, or load it unpacked as below).
2. The settings page opens on first install. Create a free key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and paste it in. The extension checks it against `GET /api/me` before saving it.
3. Click the toolbar button, describe one object (lead with the subject, then material and color), pick Draft, Standard or High and press **Make 3D model**. Or right-click an image.
4. The badge counts models still building. A notification says when one is ready; click it to open the model on three.ws.
5. In the popup, **View in 3D** draws the model right there, **Download GLB** saves the file, **Copy link** copies a viewer link.

Every model is free and is saved, unlisted, to the account that owns the key, the same as a model made on three.ws/forge.

## Build and test

```bash
npm run build:forge-extension      # extensions/forge/dist/unpacked/, load unpacked from here
npm run package:forge-extension    # minified, checked, zipped: extensions/forge/dist/three-ws-forge-<version>.zip
npx vitest run tests/forge-extension.test.js
npm run check:forge-extension      # live end-to-end run against production (needs THREE_WS_API_KEY)
```

Load unpacked: `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick `extensions/forge/dist/unpacked/`. The source folder itself cannot be loaded directly, because the popup imports three.js and is bundled by [scripts/build-forge-extension.mjs](../../scripts/build-forge-extension.mjs). The build stays out of the site's `dist/` on purpose: the site build injects its own scripts into every HTML file under `dist/`.

`check:forge-extension` ([scripts/forge-extension-check.mjs](../../scripts/forge-extension-check.mjs)) builds the extension, loads it into a real headless Chromium and drives it against production: wrong key refused, real key connected, a text model and an image model made through the worker, both GLBs fetched and checked for the glTF header, the badge cleared, and the popup's viewer confirmed to have drawn the model. Any console error fails it. Add `--shots` to regenerate the store screenshots and promo tile in `store-assets/` from that same run.

## How it works

- [forge-api.js](forge-api.js): the REST client, a plain module with no imports. `POST /api/forge` with `Authorization: Bearer <key>` starts a job (a short "busy" 429 is waited out as a queue position), `GET /api/forge?job=<id>` reads it, `GET /api/me` checks a key. Every failure becomes a sentence the person can act on.
- [background.js](background.js): the service worker. Owns the right-click menu, starts jobs, polls every 4 s while anything is building (a 30 s alarm restarts the loop if Chrome stops the worker), keeps the newest 20 jobs in `chrome.storage.local`, sets the badge and sends notifications. A job is written to storage before its request goes out, so a worker that dies mid-request is noticed and marked failed with a retry button instead of vanishing.
- [popup.html](popup.html) / [popup.js](popup.js): the prompt form and the job list, redrawn from storage on every change.
- [model-view.js](model-view.js): the in-popup viewer. three.js, GLTFLoader with the meshopt decoder, a neutral room environment and orbit controls, all bundled. The three.ws `/viewer` page cannot be framed by an extension page, and loading code from the web is not allowed in MV3, so the model is drawn locally. The `'wasm-unsafe-eval'` in the manifest CSP exists only for the bundled meshopt decoder.
- [options.html](options.html) / [options.js](options.js): connect or disconnect the key, default quality, notifications, and finishing a right-click made before a key was connected.
- [account.js](account.js): key storage shared by the popup and settings.

## Privacy

Only `https://three.ws/*` host access, no content scripts, no remote code, no analytics. From a right-click it keeps only the image link and the site's hostname. Full policy: [three.ws/extension/forge/privacy](https://three.ws/extension/forge/privacy) (source: [pages/forge-extension-privacy.html](../../pages/forge-extension-privacy.html)).

## Publishing

Store copy, permission justifications, data disclosures and the submission steps: [STORE-LISTING.md](STORE-LISTING.md).
