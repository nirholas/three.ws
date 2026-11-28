# extensions/

Browser extensions that bring three.ws avatars beyond the platform itself. Each extension has its own directory with a manifest, source, and build instructions.

| Extension | Description |
| --- | --- |
| [walk-avatar](walk-avatar/README.md) | A Chrome extension that walks your three.ws avatar across any website you visit. Built with `npm run build:extension` and loaded unpacked from `chrome://extensions`. |
| [checkout-companion](checkout-companion/README.md) | Reads the payment page before you pay: the real total against the price you were shown, whether the charge repeats, and what the fine print commits you to. Never reads a form field. Docs: [checkout-companion.md](../docs/checkout-companion.md). |
| [forge](forge/README.md) | three.ws Forge from the toolbar: describe an object or right-click any image and get a real textured GLB, previewed in 3D in the popup, downloadable and shareable. Works with a free three.ws API key and talks only to three.ws. Built with `npm run build:forge-extension`, zipped for the Chrome Web Store with `npm run package:forge-extension`; listing kit in [forge/STORE-LISTING.md](forge/STORE-LISTING.md). |

Both packages for Microsoft Edge Add-ons: `npm run package:edge` writes zips to `dist/edge/`. Submission steps: [EDGE.md](EDGE.md).

Both packages for Firefox Add-ons (AMO): `npm run package:firefox` builds them with [firefox/build.mjs](firefox/build.mjs), lints them with Mozilla's addons-linter, and writes the add-on zips plus Walk Avatar's source package (proven to rebuild the add-on byte for byte) to `dist/firefox/`. Firefox shows each data category the extensions declare, and Walk Avatar asks for its optional ones from the click that turns the feature on ([walk-avatar/data-consent.js](walk-avatar/data-consent.js)). The owner submits with `npm run firefox:submit`. Full runbook: [FIREFOX.md](FIREFOX.md).
