# Forge 3D Models: the three.ws Airtable extension

An Airtable extension (Blocks SDK) that turns the records in a table into textured 3D models. Each record's prompt, such as "a brass desk lamp with a green glass shade", goes to three.ws Forge. The finished GLB is saved back into the record, along with the model's 3D page link and a status.

![The extension after generating two models](media/04-saved.png)

## What it does

- **Field mapping, chosen by the user.** You pick the table, an optional view, and these fields:
  - Prompt (required): any text-like field, including formula, lookup, rollup and AI text.
  - Model (required): an attachment, URL or text field.
  - 3D page link (optional): a URL or text field.
  - Status (optional): a text field.
- **Shared mapping, private key.** The mapping is stored in the base's `globalConfig`, so every collaborator sees the same setup. The three.ws API key never is: it lives in each person's own browser (`localStorage` under `three-ws:forge:api-key`, or memory when storage is blocked), and every collaborator uses their own key.
- **Generate.** "Generate N models" runs every record that has a prompt and no model. "Generate selected" runs only the records selected in the grid. Each row also has its own Generate or Retry button. Two generations run at once, and Stop cancels the rest.
- **Writes.**
  - An attachment field gets the GLB added after any files already in the cell, so regenerating never drops an earlier model.
  - A URL or text field gets the GLB link.
  - The 3D page field gets `https://three.ws/m/<id>`.
  - The status field gets `Done`, or `Failed: <reason>`.
- **Quality.** Draft and Standard are free on any three.ws account. High needs High access on the account. Without it, the row and the status field say so and point to https://three.ws/pricing.
- **Thumbnails.** These come from Airtable's attachment thumbnail when one exists. Otherwise the extension uses the model's poster (`/api/forge/<id>/og`), and a cube icon when neither exists.
- **Permissions.** People without edit access to the mapped fields see why, and the generate buttons are disabled.

### Waiting for a turn

When the Forge fleet is busy, three.ws answers with a place in its waiting line (`429 forge_queued` with `position`, `eta_seconds` and `retry-after`). The extension holds that place by resubmitting on the interval three.ws asks for, and shows "In line · number 3 · 41s" in the row. It keeps waiting until the 6-minute generation timeout. Other busy answers (a `429` rate limit, or `503 forge_full`) get three retries at the interval three.ws asks for, shown as "three.ws is busy, retrying". After that, the row fails with three.ws's own message and a Retry button.

## Network use

The extension talks to three.ws only, over HTTPS:

- `POST https://three.ws/api/forge` starts a generation (`{prompt, tier, path: "image", aspect_ratio: "1:1"}`, with `Authorization: Bearer <key>` and `x-forge-client: airtable-extension`).
- `GET https://three.ws/api/forge?job=<id>` checks on a running generation.
- `GET https://three.ws/api/forge/<id>/og` loads the model's poster image for thumbnails.
- The GLB itself is served from `https://three.ws/cdn/forge/...`. Airtable copies attachment files to its own storage.

`/api/forge` allows browser calls from `https://*.airtableblocks.com`, where Airtable serves extensions. See `AIRTABLE_BLOCKS_ORIGIN` in [api/_lib/http.js](../../api/_lib/http.js) and its tests in [tests/forge-airtable-cors.test.js](../../tests/forge-airtable-cors.test.js). No other part of the API widens its CORS for this.

## Layout

```
block.json              Blocks CLI entry (frontend/index.jsx)
frontend/
  index.jsx             initializeBlock + styles
  ForgeApp.jsx          settings gate, generator, primary actions
  RecordList.jsx        rows, thumbnails, per-row status
  SettingsView.jsx      table, view, field and quality pickers
  ApiKeyForm.jsx        key entry and the "key rejected" state
  forge-client.js       /api/forge submit and poll, waiting line, retries
  queue.js              two-at-a-time job queue with phases
  fields.js             accepted field types, cell writes
  settings.js           globalConfig mapping
  api-key.js            per-browser key storage
test/                   vitest suites over Airtable's TestDriver, replaying recorded production answers
media/                  Marketplace icon and screenshots
example-base/           CSV for the reviewer example base
```

## Develop

```bash
cd integrations/airtable
npm install
npm test                 # 39 tests: Forge client, field writes, the full app inside TestDriver
npm audit                # must stay at 0 (Airtable review checks it)
```

Running it inside a real base needs an extension created in that base. See [SUBMITTING.md](SUBMITTING.md), steps 1 to 3. After that, `npm start` (`block run`) serves it to the base.

### Browser check against production

This drives the real extension, inside Airtable's TestDriver, in Chromium against the real Forge API. It fails on any console error, and it fails if the generated GLB does not land in the record:

```bash
THREE_WS_API_KEY=sk_live_... npm run check:browser -- --prompt "a carved wooden owl bookend" --shots media
```

`--prompt` replaces the fixture prompt so Forge runs a fresh, uncached generation. `--shots` writes the four Marketplace screenshots. Production CORS does not admit localhost, so the script passes `/api/forge` through a same-origin proxy. The extension still makes every real request.

### Re-recording the fixture

The tests replay one real exchange with production Forge (submit, every poll, then the cached answer to a repeat). To refresh it:

```bash
THREE_WS_API_KEY=sk_live_... node test/record-fixture.mjs
```

`npm run check:integrations -- airtable` from the repo root runs the tests and the audit together.

## Support

support@three.ws · https://three.ws/support · API keys: https://three.ws/dashboard/api
