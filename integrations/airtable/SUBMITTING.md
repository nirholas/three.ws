# Submitting to the Airtable Marketplace

Airtable's process (from <https://airtable.com/developers/extensions/guides/submit-to-marketplace.md>, read 2026-11-28):

1. From this folder, run `block submit`. It uploads the extension's code.
2. Airtable replies with a link to a form, which takes the listing, support and reviewer information below.
3. Reviewers run four passes in order: functionality, QA, security (code and `npm audit`), then design. Their criteria are at <https://airtable.com/developers/extensions/guides/app-review-process.md>.
4. Airtable says review takes "a few days to a few weeks". Questions go as replies to the email `block submit` sends.

Every `block submit` restarts the review, so submit once, when everything below is checked.

## State

Checked 2026-11-28:

- **Tests:** `npm test` passes 39 tests. They cover the Forge client, the field writes, and the whole app inside Airtable's TestDriver, replaying real production answers.
- **Audit:** `npm audit` reports 0 vulnerabilities, dev dependencies included.
- **Bundle:** the production bundle has no `eval`, `new Function`, Web Workers, `document.execCommand` or dynamic script tags. The only `http://` strings in it are XML namespace names. Every request goes to `https://three.ws`.
- **Browser check:** `npm run check:browser` passed in Chromium against production. It ran a fresh generation, waited through the Forge waiting line, and the GLB landed in the record (`model/gltf-binary`, 200). There were no console errors.
- **Checker:** `npm run check:integrations -- airtable` reports ok.
- **Production CORS (blocking):** production does not yet answer `https://*.airtableblocks.com` with `access-control-allow-origin`. The fix is committed in `api/_lib/http.js` and `api/forge.js`, and step 1 below ships it.
- **Not yet done:** the extension has not run inside a real Airtable base. Steps 2 to 4 cover that.

## Owner steps

1. **Deploy the Forge CORS change.** Use `npm run deploy:gcp:full`, following the deploy runbook. Then confirm:

   ```bash
   curl -s -o /dev/null -D - -X OPTIONS https://three.ws/api/forge \
     -H "Origin: https://blkexample.airtableblocks.com" -H "Access-Control-Request-Method: POST" \
     | grep -i access-control-allow-origin
   ```

   It must echo the origin back.

2. **Create the extension.**
   - Use a base in a workspace on a paid Airtable plan, since extensions need one.
   - Open Extensions, choose "Add an extension", then "Build a custom extension".
   - Name it "Forge 3D Models".
   - Airtable then shows a `block init appXXXX/blkXXXX` command. Copy only that `app…/blk…` identifier, and do not run `block init`, because this folder is already the project.
   - From this folder:

   ```bash
   npm install
   npx block add-remote appXXXXXXXXXXXXXX/blkXXXXXXXXXXXXXX default
   npx block set-api-key        # a personal access token with the block:manage scope, from https://airtable.com/create/tokens
   ```

   `.block/` holds base-specific ids, so it is gitignored.

3. **Run it in the base.**
   - Start `npm start`, then click "Edit extension" in Airtable and paste the local URL it prints.
   - Map the fields and paste a three.ws API key.
   - Generate one record, generate a selection, regenerate a record that already has a model (its old file must stay in the cell), and stop a run partway.
   - With the browser console open throughout, there must be no errors and no CSP violations.
   - In the Advanced tab, preview as a read-only collaborator. The generate buttons must be disabled, and Airtable's reason must show.

4. **Build the example base.** Details are under "Example base" below. When it is done, run `npx block release` so the base runs the released build rather than the dev server.

5. **Create the reviewer key.**
   - Sign in to three.ws with an account kept for Airtable review, and create an API key at <https://three.ws/dashboard/api>.
   - Put it in the reviewer instructions below where marked. Draft and Standard cost nothing on any account.
   - Revoke the key after the review.

6. **Record the walkthrough.** Follow "Walkthrough video" below.

7. **Submit.**
   - Run `npx block submit`.
   - Before answering the continue prompt, read `.tmp/dist/block_archive.files.txt`. It must list only this folder's sources, `media/`, `example-base/`, the docs and the dependencies, and no `.env` or key files.
   - Answer `y`, open the form link it prints, and paste in everything below.

8. **Record the outcome.** Update the `airtable-marketplace` entry in [data/listings.json](../../data/listings.json) to `submitted`, then run `npm run listings:build`. Set it to `live` once the listing page renders.

## Form values

### General

- **Name:** Forge 3D Models
- **Icon:** [media/icon.png](media/icon.png), 512x512.
- **Publisher name:** three.ws
- **Publisher icon:** [media/publisher-icon.png](media/publisher-icon.png), 512x512.

### Listing

**Short description:**

> Turn a text prompt in each record into a textured 3D model, saved back to the record as a GLB file.

**Long description:**

> Forge 3D Models turns the rows of a table into 3D models. Write a short description of one object in a field, such as "a brass desk lamp with a green glass shade", and Forge by three.ws generates a textured 3D model (GLB) and saves it back into the record.
>
> Map it to your base: pick the table, an optional view, the field holding each prompt, and where the model goes (an attachment, URL or text field). Optionally, pick a field for the model's shareable 3D page and a field for a status note. Nothing depends on field names, and the mapping is shared with everyone who uses the extension in the base.
>
> Generate every record that has no model yet, only the records you have selected, or one row at a time. Two models generate at once, each row shows its progress, and you can stop at any time. Regenerating a record adds the new file next to the old one, so nothing you already have is replaced. If a generation fails, the reason is written to the status field and the row offers a retry.
>
> Good for product catalogs, game and film prop lists, e-commerce mockups, set dressing, and teaching collections: anywhere a list of objects would be better as models you can spin, embed or drop into a 3D tool. Every model also gets a page on three.ws with a viewer you can share.
>
> You need a three.ws account and API key, which are free to create at three.ws/dashboard/api. Draft and Standard quality are free. Your key is kept in your own browser and is never stored in the base. Each prompt you generate is sent to three.ws. No other data leaves your base.

**Screenshots.** These are 1120x1520 renders of the real extension, taken by `npm run check:browser` against production:

1. [media/01-setup.png](media/01-setup.png): setup, with the field mapping and API key.
2. [media/02-records.png](media/02-records.png): records with prompts, one already generated.
3. [media/03-generating.png](media/03-generating.png): a generation waiting its turn in the Forge line.
4. [media/04-saved.png](media/04-saved.png): both models saved, with posters and "Open 3D" links.

**Video (optional, public).** A 30 to 45 second cut of the walkthrough: map, generate, open the 3D page.

### Support

- **Support email:** support@three.ws
- **Support URL:** https://three.ws/support
- **Privacy policy:** https://three.ws/legal/privacy
- **Terms of service:** https://three.ws/legal/tos

### Reviewer instructions

Paste this:

> **Setup (2 minutes)**
>
> 1. Open the example base from the invite link. The Products table has a Prompt field (one short object description per record), an empty Model attachment field, a 3D page URL field and a Status field.
> 2. The example base already has Forge 3D Models installed and mapped, so it opens on Settings with only the key missing. In a fresh base, add it from Extensions and choose: Table "Products", View "All products", Prompt field "Prompt", Model field "Model", 3D page field "3D page", Status field "Status", Quality "Draft".
> 3. Paste this three.ws API key into "API key" and click Save key: `<REVIEWER KEY FROM STEP 5>`. The key is stored in your browser's local storage only. It is not written to the base, so other collaborators never see it.
>
> **What to try**
>
> 1. The list shows every record whose prompt has at least 3 characters. Click "Generate" on one row. The row shows its progress ("Sending", then "Generating · 12s", or "In line · number 2" while three.ws is busy). After about a minute, the GLB is added to Model, the 3D page link to "3D page", and "Done" to Status. "Open 3D" opens the model in a viewer.
> 2. Select two records in the grid. "Generate selected (2)" generates only those. Two run at once.
> 3. Generate a record that already has a model, using "Generate selected" on it. The new GLB is added next to the old file, and nothing is removed.
> 4. Click Stop during a run. Unstarted records are not sent.
> 5. Clear a Prompt cell, or type two characters. The record leaves the list. If no record has a prompt, the empty state explains what to type.
> 6. As a read-only or commenter collaborator, the generate buttons are disabled and Airtable's permission reason is shown.
> 7. Paste an invalid key in Settings (gear icon). Values that are not three.ws keys are refused before saving, and a key three.ws rejects brings back the key form with an explanation.
>
> **Data and network:** the extension reads only the primary field and the mapped fields of the chosen table or view. It writes only to the mapped Model, 3D page and Status fields, and only when you click Generate. It sends only the prompt text, to https://three.ws/api/forge.

### Reviewer walk-through video

The video is a 3 to 4 minute screen recording at 1080p, with narration or captions. Show each feature one at a time, from setup to use:

1. (0:00) A fresh copy of the example base: the Products table and its fields. Add Forge 3D Models from Extensions.
2. (0:20) Settings: pick the table, view, prompt, model, page and status fields, and the Draft quality. Point out the per-quality notes.
3. (0:45) Paste the API key and say where it is stored. Show the Settings gear.
4. (1:00) The record list: the count line, thumbnails, and the rows without models.
5. (1:15) Generate one row. Let the status progress, then show Model, 3D page and Status filled in the grid. Click "Open 3D" and spin the model.
6. (2:00) Select two records, then run "Generate selected (2)". Both run at once. Click Stop partway on a third run.
7. (2:40) Regenerate a record with a model and show both files in the attachment cell.
8. (3:00) A failure path: an invalid key, or a too-short prompt. Then the read-only preview from the Advanced tab with the buttons disabled.
9. (3:30) The footer note on what is sent to three.ws.

### Example base

1. Create a base named "Forge 3D Models example" and import [example-base/products.csv](example-base/products.csv) as a table named **Products**. Its columns are Name, Prompt and Category.
2. Add these fields:
   - **Model**: attachment.
   - **3D page**: URL.
   - **Status**: single line text.
3. Rename the default grid view to **All products**.
4. Install the extension, map it as in the reviewer instructions, and generate models for the first two records, so a reviewer sees saved models as soon as they open the base.
5. Share, then "Create a shared link to the whole base" with **read-only** access. Paste that link into the form.

### External services

> **three.ws Forge API** (https://three.ws/api/forge). This is the extension's core function: it turns a record's prompt into a 3D model.
> - **What is sent:** the prompt text of records the user chooses to generate, the chosen quality, and the user's own three.ws API key as a bearer token.
> - **What comes back:** a job id and status, then the GLB file URL and the model's 3D page URL.
> - **Why it is required:** generation runs on three.ws servers.
>
> **three.ws files** (https://three.ws/cdn/forge/... for GLB files, https://three.ws/api/forge/{id}/og for poster images). The GLB URL is written to the record, and Airtable copies attachment files into the base. Poster images are loaded for the thumbnails in the extension.
>
> No other data leaves the base. There is no analytics, no tracking, and no third-party script.

## After listing

- Updates: run `block submit` again. That restarts review, so batch changes. Approved updates reach every installation on reload.
- The `globalConfig` keys (`tableId`, `viewId`, `promptFieldId`, `modelFieldId`, `linkFieldId`, `statusFieldId`, `tier`) are now a contract with existing installations. Renaming one needs a migration in [frontend/settings.js](frontend/settings.js).
