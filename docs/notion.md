# three.ws for Notion

The three.ws Notion connection keeps a Notion database of every finished 3D
model an account makes in Forge. Each model becomes one row with its name
(the prompt), a preview image, a link to the 3D viewer, the GLB download, its
category, tier, visibility, size and creation date. New models are added within
about two minutes of finishing.

Public page: [three.ws/notion](https://three.ws/notion). Manage page:
[three.ws/settings/notion](https://three.ws/settings/notion).

## How a user connects

1. A signed-in user opens `/notion` or `/settings/notion` and connects, which goes to `GET /api/notion/connect`.
2. Notion's consent screen asks which pages to share. The user picks one page
   (or accepts the template page, when the connection has one).
3. Notion redirects to `GET /api/notion/oauth`. three.ws exchanges the code,
   stores the tokens sealed, creates a database named **three.ws models** under
   the shared page and writes the account's 50 newest eligible models into it.
4. From then on each new model is added as it finishes.

If the user shared no page, the connection waits in the **Needs a page** state.
The manage page tells them to open any Notion page, choose ••• > Connections >
three.ws, and press **Sync now**.

### Installs that start in Notion

A Marketplace install starts on notion.com, not on three.ws, so the callback
arrives without the signed state three.ws issues. That callback is never
attached to whatever three.ws session the browser happens to hold. Instead the
sealed tokens are held for 15 minutes and the browser is sent to `/settings/notion?pending=<id>`. The user signs in if needed
and confirms which account should receive the workspace (`POST
/api/notion/claim`). A forged link therefore cannot make someone's models flow
into an attacker's workspace without that person pressing Confirm on a page
that names the workspace.

## What syncs

A model is eligible when all of these hold:

- it is finished and has a GLB file
- it has not been replaced by a newer version of the same model
- it is not private, unless the owner turned on **Include private models**
- it is no older than the 50th newest eligible model when the connection was made

Each model is written once per connection, so a retry or a manual sync never
adds a duplicate.

Account deletion stops syncing at once, and the connection is removed with the
account. The account export includes the connection and withholds the tokens.

## Database columns

- **Name** (title): the prompt
- **Preview** (files): the preview image, as an external file
- **Viewer** (URL): the 3D viewer at `https://three.ws/m/<id>`
- **GLB** (URL): the model file
- **Category** (select): avatar, accessory, item, scene, creature, vehicle, other
- **Tier** (select): the Forge tier that made it
- **Visibility** (select): public, unlisted or private
- **Size (KB)** (number)
- **Created** (date)
- **Model ID** (text): the Forge model id

Each row's body holds the preview image, the prompt, a bookmark to the viewer and a link to the GLB.

## Failure handling

- **Rate limits:** a 429 from Notion is retried after its `Retry-After` inside
  the run when the wait is short. A longer wait ends the run, and
  the connection is tried again after it.
- **Expired access token:** refreshed with the refresh token (Notion rotates
  it, and the new pair is stored). A refused refresh (`invalid_grant`) marks the
  connection revoked and erases the tokens; the manage page offers
  **Connect again**.
- **Database trashed or page unshared:** the stored database is forgotten and a
  new one is created on a page the connection can still see. If none is left,
  the connection returns to **Needs a page**.
- **A row Notion rejects** (`validation_error`): retried without the preview
  image, then recorded as skipped so it never blocks the models behind it.

## API

All under `/api/notion/<action>`. Writes need a session and a CSRF token, and are
limited to 30 an hour per user.

- `GET connect`: starts OAuth.
- `GET oauth`: Notion's redirect target.
- `GET status`: `{ configured, connect_url, connections, pending? }`. Pass
  `?pending=<id>` to describe a held Marketplace install.
- `POST claim` `{ pending }`: attaches a held install to the signed-in account.
  `410 pending_expired` once the 15 minutes are up.
- `POST sync` `{ bot_id }`: runs a sync now. Returns `{ connection, run }`.
- `PATCH settings` `{ bot_id, include_private }`: turns private models on or off.
- `POST disconnect` `{ bot_id }`: revokes the token at Notion, erases it and
  returns `{ ok, connections }`. The database stays in Notion.
