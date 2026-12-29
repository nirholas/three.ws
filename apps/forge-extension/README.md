# three.ws Forge browser extension

Make a 3D model from your toolbar. Type a short description, or right-click any image on a website and choose **Make a 3D model from this image**, and the extension sends it to [three.ws Forge](https://three.ws/forge). A few seconds to a couple of minutes later you get a textured GLB you can rotate in the popup, download, or share as a link.

It does one job, with an API key, and talks to nothing but three.ws. The one exception: the small copy of a right-clicked image loads from the image's own site.

## Use it

1. Install it (load it unpacked as below).
2. The settings page opens on first install. Create a free key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and paste it in. The extension checks it against `GET /api/me` before saving it.
3. Click the toolbar button, describe one object (lead with the subject, then material and color), pick Draft, Standard or High and press **Make 3D model**. Or right-click an image.
4. The badge counts models still building. A notification says when one is ready; click it to open the model on three.ws.
5. In the popup, **View in 3D** draws the model right there, **Download GLB** saves the file, **Copy link** copies a viewer link.

Every model is saved, unlisted, to the account that owns the key, the same as a model made on three.ws/forge.

## Build and test

You need Node.js 22.20 or a later 22, or 24.5 or newer, and a Chromium browser, version 116 or newer.

```bash
cd apps/forge-extension
npm install
npm run build                                            # dist/, load unpacked from here
npm test
CHROME_PATH=/path/to/chromium npm run test:browser       # the built extension in a real browser
```

Load unpacked: `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick `apps/forge-extension/dist`. The source folder itself cannot be loaded directly, because the popup imports three.js and is bundled by [build.mjs](build.mjs).

Neither test command needs a key or reaches three.ws. The browser tests use a local stand-in for three.ws and need `openssl` and Chromium or Chrome for Testing. `CHROME_FLAGS` adds browser flags, such as `--no-sandbox` in a container.

## How it works

- [forge-api.js](src/forge-api.js): the REST client, a plain module with no imports. `POST /api/forge` with `Authorization: Bearer <key>` starts a job (a short "busy" 429 is waited out as a queue position), `GET /api/forge?job=<id>` reads it, `GET /api/me` checks a key. Every failure becomes a sentence the person can act on.
- [background.js](src/background.js): the service worker. Owns the right-click menu, starts jobs, polls every 4 s while anything is building (a 30 s alarm restarts the loop if Chrome stops the worker), keeps the newest 20 jobs in `chrome.storage.local`, sets the badge and sends notifications. A job is written to storage before its request goes out, so a worker that dies mid-request is noticed and marked failed with a retry button instead of vanishing.
- [popup.html](src/popup.html) / [popup.js](src/popup.js): the prompt form and the job list, redrawn from storage on every change.
- [model-view.js](src/model-view.js): the in-popup viewer. three.js, GLTFLoader with the meshopt decoder, a neutral room environment and orbit controls, all bundled. The three.ws `/viewer` page cannot be framed by an extension page, and loading code from the web is not allowed in MV3, so the model is drawn locally. The `'wasm-unsafe-eval'` in the manifest CSP exists only for the bundled meshopt decoder.
- [options.html](src/options.html) / [options.js](src/options.js): connect or disconnect the key, default quality, notifications, and finishing a right-click made before a key was connected.
- [account.js](src/account.js): key storage shared by the popup and settings.

## Privacy

Only `https://three.ws/*` host access, no content scripts, no remote code, no analytics. From a right-click it keeps only the image link and the site's hostname. Full policy: [three.ws/extension/forge/privacy](https://three.ws/extension/forge/privacy).

- The key is stored unencrypted in this browser profile and is sent only to three.ws.
- three.ws receives your descriptions, the link of each image you choose and a random id for this installation.

## Licences

This code is [Apache-2.0](../../LICENSE). The built extension contains three.js and the meshoptimizer decoder, both MIT. Their notices are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt), which the build copies into `dist`.
