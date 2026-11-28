# three.ws Forge: Chrome Web Store listing kit

Everything the Chrome Web Store Developer Dashboard asks for, ready to paste. The package and images come from real builds and a real production run, so nothing here needs to be made by hand.

## 1. Build the package and the images

```bash
npm run package:forge-extension               # extensions/forge/dist/three-ws-forge-<version>.zip
node scripts/forge-extension-check.mjs --shots  # live run; rewrites extensions/forge/store-assets/
```

`package:forge-extension` refuses to zip if the manifest asks for any permission or host beyond the ones justified below, references a missing file, or exceeds a store field limit.

Images in [store-assets/](store-assets/):

- `icon-128.png`: store icon, 128x128.
- `screenshot-1.png`: text to 3D, a finished model drawn in the popup (1280x800).
- `screenshot-2.png`: image to 3D from a right-click (1280x800).
- `screenshot-3.png`: the settings page (1280x800).
- `promo-tile-440x280.png`: small promo tile.

## 2. Register and upload (owner)

1. Register as a Chrome Web Store developer at https://chrome.google.com/webstore/devconsole with the account that should own the listing. It is a one-time US$5 fee. Verify the contact email the dashboard asks for.
2. **Items, New item**, upload `extensions/forge/dist/three-ws-forge-<version>.zip`.
3. Fill the tabs with the text below, then **Submit for review**. Reviews usually take a few days. Choose deferred publishing if the launch post should go out at a set time.

## 3. Store listing tab

**Name** (from the manifest): three.ws Forge: Image and Text to 3D

**Summary** (from the manifest, 111 of 132 characters): Turn any image on the web, or a short description, into a free downloadable 3D model (GLB) with three.ws Forge.

**Category**: Art & Design. **Language**: English.

**Description**:

```
Make a 3D model from anything you see on the web.

Right-click any image and choose "Make a 3D model from this image", or click the toolbar button and describe an object in a sentence. three.ws Forge builds a textured 3D model and the extension tells you when it is ready, usually within a minute or two.

WHAT YOU GET
- A real GLB file you can download and drop into Blender, Unity, Unreal, Godot, three.js or any glTF tool
- A 3D preview right in the popup: drag to turn it, scroll to zoom
- A share link that opens the model in the three.ws viewer for anyone
- Three quality levels (Draft, Standard, High). All free; higher quality just takes longer
- A badge counting models still building and a notification when each one is done

HOW TO START
1. Create a free API key at three.ws/dashboard/api-keys
2. Paste it into the extension settings (the page opens when you install)
3. Describe an object, or right-click an image

TIPS
- Lead with the subject, then its material and color: "a vintage brass telescope on a wooden tripod"
- Photos of one object on a plain background give the cleanest models

PRIVATE BY DESIGN
- Talks only to three.ws. No content scripts: it cannot read the pages you visit
- From a right-click it keeps only the image link and the site's name
- No analytics, no ads, no code loaded from the internet
- Your key stays on your device. Disconnect any time to delete it

Every model is saved to your three.ws account, unlisted until you choose to publish it, so you can find, share or delete it later at three.ws.

Privacy policy: https://three.ws/extension/forge/privacy
```

**Homepage URL**: https://three.ws/forge
**Support URL**: https://three.ws/forge

## 4. Privacy practices tab

**Single purpose**:

```
Create 3D models with three.ws Forge from an image the user right-clicks or a description the user types, and show, download or share the finished model.
```

**Permission justifications**:

- **contextMenus**: `Adds one item, "Make a 3D model from this image", to the right-click menu on images. Choosing it sends that image's link to three.ws Forge.`
- **storage**: `Stores the user's three.ws API key and account name on the device, their preferences (default quality, notifications), and the list of their 20 most recent models so the popup can show progress and results.`
- **notifications**: `Tells the user when a model they started has finished or failed, so they do not have to keep the popup open. Can be turned off in settings.`
- **alarms**: `Models take from seconds to a few minutes. A 30 second alarm restarts the progress check if Chrome has stopped the service worker while a model is still building. It does nothing when no model is building.`
- **Host permission https://three.ws/***: `The extension's only network access. It calls the three.ws Forge API to start models and read their progress, checks the API key with three.ws, and loads finished model files from three.ws to draw them in the popup.`

**Remote code**: No, I am not using remote code. (three.js and the meshopt decoder are bundled in the package; the CSP allows `'wasm-unsafe-eval'` only for that bundled decoder.)

**Data usage**, tick exactly these:

- **Authentication information**: the three.ws API key the user pastes, stored on the device and sent only to three.ws.
- **Website content**: the link of the image the user right-clicks, sent to three.ws to build the model.

Leave every other category unticked. Then certify all three statements: data is not sold to third parties, not used or transferred for purposes unrelated to the single purpose, and not used to determine creditworthiness or for lending.

**Privacy policy URL**: https://three.ws/extension/forge/privacy (goes live with the next production deploy; check it returns 200 before submitting).

## 5. Test instructions for the reviewer

The reviewer needs a key. Create a dedicated three.ws account for review, create a key for it at three.ws/dashboard/api-keys, and paste it into the **Test instructions** field together with:

```
1. After install, the settings page opens. Paste the API key above and press Connect.
2. Click the toolbar button, type "a red ceramic teapot", press Make 3D model. The model is ready in about 1 to 2 minutes; the badge shows 1 while it builds.
3. Press "View in 3D" to see it in the popup, or "Download GLB" to save the file.
4. Right-click any photo on a public website and choose "Make a 3D model from this image".
Models are free; no payment is involved.
```

Revoke that key after the review is approved.

## 6. Releasing an update

Bump `version` in [manifest.json](manifest.json), run `npm run package:forge-extension` and `npm run check:forge-extension`, then upload the new zip on the item's **Package** tab and submit.
