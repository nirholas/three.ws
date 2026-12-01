# Permission Justifications

Required by the Chrome Web Store review process.

## `storage`
Used to persist the user's selected avatar ID, walk speed, position preference,
site allowlist/blocklist, and narration settings across browser sessions via
`chrome.storage.sync` (synced across user's devices) and the session auth token
via `chrome.storage.local`.

## `activeTab`
Used to read the current tab's URL hostname so the popup can display "Enable on
this site" with the correct domain name. Also used to send messages to the active
tab's content script when the user toggles the avatar.

## `tabs`
Used to keep the avatar in sync with the tab the user is on: reading a tab's URL
to evaluate the per-site allowlist/blocklist, listening for navigation
(`tabs.onUpdated`) so the avatar re-mounts after a full page load on sites the
user enabled, relaying live setting changes to mounted tabs (`tabs.sendMessage`),
and opening the sign-in / create-avatar pages (`tabs.create`). The extension
never reads tab content — only the URL and load state needed to place the avatar
correctly.

## `scripting`
Used to inject `content.js` into the user's active tab when they explicitly enable
the walking avatar via the popup toggle. The script is never injected automatically
on all pages — injection only occurs on user action.

## `host_permissions: <all_urls>`
Required because the user can enable the avatar on any website they choose to visit.
The content script is injected only into tabs where the user has explicitly enabled
the extension. The extension does not automatically run on every page.

## Firefox: `data_collection_permissions`
The Firefox build (`npm run package:firefox`, see [../FIREFOX.md](../FIREFOX.md))
declares `required: ["none"]` and two optional categories, each requested with
`permissions.request({ data_collection: [...] })` from the click that turns the
feature on ([data-consent.js](data-consent.js)):
- `websiteContent`: narration sends the visible section text to
  `https://three.ws/api/tts/speak`.
- `authenticationInfo`: sign-in stores the three.ws session token locally.

Revoking either in `about:addons` turns narration off or deletes the token
(`permissions.onRemoved`). Chromium has no such API, so the Chrome and Edge
builds skip the prompt.
