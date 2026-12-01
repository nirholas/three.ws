# Publishing to Firefox Add-ons (AMO)

Both extensions run on Firefox 140 and newer, desktop. Firefox runs the same code as Chrome and Edge. Only the manifest changes, and the build does that for you.

## Build the packages

```bash
npm run package:firefox
```

This runs [`scripts/package-firefox-addons.mjs`](../scripts/package-firefox-addons.mjs), which:

1. Builds each extension into `dist/firefox/<name>/` with [`firefox/build.mjs`](firefox/build.mjs):
   - Walk Avatar is bundled with esbuild. The output is not minified, so the reviewer reads code that looks like the source.
   - Checkout Companion is copied as written. The Markdown docs are left out.
2. Rewrites the manifest for Firefox ([`firefox/manifest.mjs`](firefox/manifest.mjs)):
   - `background.service_worker` becomes `background.scripts`. Firefox MV3 runs the background as an event page.
   - `options_page` becomes `options_ui` with `open_in_tab`.
   - `minimum_chrome_version` is dropped.
   - It adds `browser_specific_settings.gecko`: the permanent add-on id, `strict_min_version` 140.0, and the data consent block. The ids and blocks live in [`firefox/targets.mjs`](firefox/targets.mjs).
3. Lints each package with Mozilla's addons-linter. This is the same validator AMO runs on upload, pinned through `web-ext@10.8.0`. Any error fails the build.
4. Writes the zips:
   - `dist/firefox/three-ws-walk-avatar-<version>.zip`: the add-on. Its version is stamped from `package.json`.
   - `dist/firefox/three-ws-walk-avatar-<version>-source.zip`: the source package AMO requires for bundled code. It contains the extension source, the three build files, a pinned `package.json` and `SOURCE.md` with the build steps.
   - `dist/firefox/three-ws-checkout-companion-<version>.zip`: the add-on. Its version comes from its own manifest. It needs no source package because nothing is bundled.
5. Unzips the source package into a clean directory, rebuilds from it, and fails unless every file is byte-identical to the uploaded add-on. The reviewer's `npm install && npm run build` reproduces the package exactly.

`dist/` is git-ignored. Bump the version before every new submission. AMO rejects a version it has already seen.

To build a single add-on by hand, run `node extensions/firefox/build.mjs walk-avatar out/`.

## Ids and data consent

The ids `walk-avatar@three.ws` and `checkout-companion@three.ws` are permanent once listed. AMO ties users, reviews and updates to them.

Firefox shows the declared data categories at install time. The declarations come from each extension's `PRIVACY.md`.

- **Walk Avatar** declares `required: ["none"]`. Nothing leaves the browser by default. It has two optional categories, and each is requested by the click that turns the feature on ([`walk-avatar/data-consent.js`](walk-avatar/data-consent.js)):
  - `websiteContent`: narration.
  - `authenticationInfo`: sign-in.

  If the user declines, the feature stays off. If the user revokes a category later, the background script turns narration off or deletes the session token. If Firefox closes the popup while the consent prompt is open, the sign-in is parked and resumes when the permission is granted. On Chromium the helper is a no-op.
- **Checkout Companion** declares `websiteContent`, `financialAndPaymentInfo`, `browsingActivity` and `authenticationInfo` as required. Reading a checkout is its only job, and that job needs all four.

## Linter results

Last run 2026-11-28 (addons-linter 10.14.0, through web-ext 10.8.0): 0 errors on both packages. The submit script sends an explanation of each warning to the reviewer in `approval_notes`.

- **Walk Avatar, 8 warnings:**
  - 5 `UNSAFE_VAR_ASSIGNMENT` in our own code: static SVG and skeleton markup, plus one error message that is escaped first.
  - 2 in unmodified upstream Readability.
  - `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`.
- **Checkout Companion, 5 warnings:**
  - 4 `UNSAFE_VAR_ASSIGNMENT` in `panel.js`: static strings, plus values passed through its escaping helper.
  - The same Android key warning.

The Android warning is deliberate. No `gecko_android` block is declared, because Android support has not been tested.

`vendor/readability.js` is Mozilla Readability 0.5.0, byte-identical to upstream (SHA-256 `61521a78d29e60def9623a14ebcc5a54aff88c61fd11326d7c016478a4f23047`). AMO checks vendored libraries against their published checksums.

## Verified in Firefox

On 2026-11-28 both built packages were installed in Firefox 161 and driven over WebDriver BiDi. Results:

- The Walk Avatar popup loaded 48 featured avatars from three.ws.
- The event-page background answered messages.
- The options page loaded 11 voices.
- Turning narration on showed the `websiteContent` request and saved the setting.
- Revoking `websiteContent` turned narration off.
- A sign-in without `authenticationInfo` consent was parked, and no login tab opened.
- On a local checkout page, Checkout Companion mounted its panel. It got a real answer from `/api/companion/checkout` (signed out, so the panel showed the "connect your account" state).
- No console errors.

The same source built for Chrome passed the same popup, options and background checks.

## Submit (owner step)

Submitting publishes to an external store, so only the owner runs it.

1. Sign in at <https://addons.mozilla.org/developers/> with the three.ws Mozilla account. First time only: accept the developer agreement.
2. Create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
3. Preview exactly what will be sent:
   ```bash
   npm run firefox:submit -- --dry-run
   ```
4. Submit both add-ons:
   ```bash
   WEB_EXT_API_KEY='user:…' WEB_EXT_API_SECRET='…' npm run firefox:submit
   ```
   Add `-- --only walk-avatar` to submit one. For each add-on, the script builds, lints and verifies it, then uploads it to the listed channel with its listing metadata and reviewer notes. The metadata is slug, categories, summary, homepage, support email, Apache-2.0 license and approval notes. Walk Avatar also gets its source package. The script does not wait for review, and AMO emails the account when review is done.
5. Finish each listing in the AMO dashboard. These fields cannot be set through the API on first creation:
   - **Privacy policy:**
     - Walk Avatar: <https://three.ws/extension/privacy>.
     - Checkout Companion: <https://github.com/nirholas/three.ws/blob/main/extensions/checkout-companion/PRIVACY.md>.
   - **Description:** reuse the store copy in [`marketing/growth/submissions/programs/microsoft-edge-and-store.md`](../marketing/growth/submissions/programs/microsoft-edge-and-store.md).
   - **Screenshots:**
     - Walk Avatar: the five 1280 x 800 images in [`walk-avatar/store-assets/`](walk-avatar/store-assets).
     - Checkout Companion: capture at least one from the real extension on a real checkout page.
   - **Support site:** <https://three.ws/support>.

Listing details:

- **Walk Avatar:**
  - Listing URL: `https://addons.mozilla.org/firefox/addon/three-ws-walk-avatar/`.
  - Categories: Appearance, Games & Entertainment.
- **Checkout Companion:**
  - Listing URL: `https://addons.mozilla.org/firefox/addon/three-ws-checkout-companion/`.
  - Categories: Shopping, Privacy & Security.

## After approval

- Add both AMO URLs to [`data/listings.json`](../data/listings.json).
- Add a Firefox install link next to the Chrome one on [`/docs/walk/chrome-extension`](../public/docs/walk/chrome-extension.html), which is where `/extension` redirects, and on the [`/walk`](../pages/walk-landing.html) page.
- For a new version: bump the version, then run `npm run firefox:submit` again. The same command uploads a new version of an existing listing.
