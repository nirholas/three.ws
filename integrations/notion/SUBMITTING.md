# Listing three.ws in the Notion Marketplace

Everything Notion's review asks for, ready to paste. The connection, its OAuth
flow, the manage page, the public page and the privacy section are built and
tested in this repository ([docs/notion.md](../../docs/notion.md)). What is left
needs the owner: creating the public connection under the company's Notion
account, setting two env vars, approving a deploy, taking the screenshots from a
real workspace and pressing Submit. Notion answers in 5 to 10 business days and
the listing goes live at `notion.com/integrations/three-ws` (the slug Notion assigns).

## Where things stand

- **Use case:** every finished Forge model becomes a row in a Notion database
  (preview, viewer, GLB, category, tier, visibility, size, date), kept up to date
  by a cron every two minutes.
- **OAuth:** `https://three.ws/api/notion/connect` starts it; the redirect URI is
  `https://three.ws/api/notion/oauth`. Installs that start in Notion are held for
  15 minutes until the user confirms the three.ws account on `/settings/notion`.
- **Landing page:** [three.ws/notion](https://three.ws/notion) (source
  [pages/notion.html](../../pages/notion.html)).
- **Manage page:** [three.ws/settings/notion](https://three.ws/settings/notion).
- **Privacy:** [three.ws/legal/privacy#notion](https://three.ws/legal/privacy#notion)
  (section 10e).
- **Terms:** [three.ws/legal/tos](https://three.ws/legal/tos).
- **Support:** [three.ws/support](https://three.ws/support), support@three.ws.
- **Logo:** [assets/icon-1024.png](assets/icon-1024.png), 1024 x 1024.

## Owner steps, in order

1. **Create the public connection.** At https://www.notion.so/profile/integrations
   choose **New integration**:
   - Type: **Public**.
   - Installation scope: **Any workspace**. Notion does not let this be changed later.
   - Name `three.ws`, logo `assets/icon-1024.png`, company name, website
     `https://three.ws/notion`, privacy `https://three.ws/legal/privacy#notion`,
     terms `https://three.ws/legal/tos`, support email `support@three.ws`.
   - Redirect URI: `https://three.ws/api/notion/oauth` (exactly; no trailing slash).
   - Capabilities: **Read content** and **Insert content** only. Leave
     **Update content** off and choose **No user information**. The code needs
     nothing more: it searches the pages the user shared and inserts a database
     and its rows.
   - Optional: a **Notion URL for optional template**. A public page whose title
     is "three.ws models" works; Notion duplicates it into the user's workspace
     during consent and the database is created inside it. Without a template the
     user picks a page on the consent screen, which also works.
2. **Set the two secrets on the API service.** Copy the OAuth client ID and
   secret from the connection's **Configuration** tab, then (note
   `--update-env-vars`, never `--set-env-vars`, which would wipe the rest):

   ```bash
   gcloud run services update three-ws-api --region us-central1 \
     --update-env-vars NOTION_CLIENT_ID=<client id>,NOTION_CLIENT_SECRET=<client secret>
   ```

   Run it against the project that serves three.ws today
   (`aerial-vehicle-466722-p5` until the cutover in
   [gcp-project-migration.md](../../docs/ops/gcp-project-migration.md)). Storing
   the secret in Secret Manager and attaching it with `--update-secrets` is the
   better form if preferred; the code only reads the env var.
3. **Approve the deploy** (`npm run deploy:gcp:full`, see the deploy runbook). It
   applies the `notion_connections` migration, ships the routes, the pages and the
   `notion-sync` cron.
4. **Prove it end to end** with a real workspace: sign in at
   https://three.ws/settings/notion, press Connect Notion, share one page, and
   check that **three.ws models** appears with your newest models. Make one more
   model in Forge and watch its row arrive within two minutes. Then install once
   from Notion's side (the connection's install link) to see the confirm card.
5. **Take the screenshots** listed below from that workspace.
6. **Submit.** In the connection's settings choose **Publish to Marketplace**,
   paste the copy below, upload the logo and screenshots, and submit.

## Listing copy

**Name:** three.ws

**Tagline** (short description):

> Every 3D model you make in Forge, collected in a Notion database with previews, viewer links and GLB downloads.

**Description:**

> three.ws turns a text prompt or a photo into a textured 3D model. Connect it to
> Notion and every model you make lands in a database called "three.ws models":
> one row per model, with its preview image, a link to the interactive 3D viewer,
> the GLB file, its category, tier, visibility, size and creation date.
>
> New models arrive automatically within about two minutes of finishing, so the
> database stays a live catalog you can filter, sort, tag and link from your docs,
> briefs and asset trackers. Your 50 most recent models are added the moment you
> connect.
>
> three.ws only adds to Notion. It creates its own database on the one page you
> share and writes rows into it. It never edits or deletes your pages and never
> reads anything you did not share. Private models stay out unless you turn them
> on, and disconnecting stops the sync at once.
>
> To get started, connect at three.ws/notion with a free three.ws account.

**Category:** Design (fallback: Productivity).

**Use cases** (if the form asks for a short list):

- Keep a searchable catalog of every 3D asset your team generates.
- Link models into product briefs, game design docs and asset trackers.
- Review new models in Notion with previews before using them.

**Pricing:** Free to connect. three.ws accounts are free; paid three.ws features
are billed on three.ws, never through Notion.

**Website:** https://three.ws/notion

**Setup guide URL:** https://three.ws/notion#setup

**Privacy policy:** https://three.ws/legal/privacy#notion

**Terms of use:** https://three.ws/legal/tos

**Support:** support@three.ws, https://three.ws/support

## Screenshots

Notion asks for 1 to 5 images (16:9, at least 1280 x 720). Take them from a real
workspace after step 4; never mock the Notion UI.

1. The **three.ws models** database in table view, several rows with previews.
2. The same database in gallery view, using the Preview column as the card image.
3. One row opened: the preview image, the prompt, the viewer bookmark and the
   GLB link.
4. `https://three.ws/settings/notion` showing the connected workspace (Syncing,
   models added, Open in Notion).
5. `https://three.ws/notion`, the landing page hero.

## Review answers

- **What data do you access?** Only pages the user shares with the connection.
  It searches them to find the page to put its database on, then creates one
  database and inserts one row per model. No user information is requested.
- **Why Read content?** To find the shared page (search) and to check that its
  own database still exists before writing.
- **Why Insert content?** To create the database and add rows.
- **How are tokens stored?** Encrypted at rest with the same primitive used for
  custodial wallet keys, refreshed as Notion rotates them, revoked at Notion and
  erased on disconnect, and removed with the account on deletion.
- **What happens on disconnect?** The token is revoked and erased; the database
  and its rows stay in the user's workspace, since they belong to the user.
- **Test account for reviewers:** create a free three.ws account at
  https://three.ws/login and make one model at https://three.ws/forge, or provide
  the reviewers a shared account if Notion asks for one.
