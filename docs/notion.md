# three.ws for Notion

The three.ws Notion connection keeps a Notion database of every finished 3D
model an account makes in Forge. Each model becomes one row with its name
(the prompt), a preview image, a link to the 3D viewer, the GLB download, its
category, tier, visibility, size and creation date. New models are added within
about two minutes of finishing.

Public page: [three.ws/notion](https://three.ws/notion) (source
[pages/notion.html](../pages/notion.html)). Manage page:
[three.ws/settings/notion](https://three.ws/settings/notion) (source
[public/settings/notion/index.html](../public/settings/notion/index.html)).
Marketplace listing kit: [integrations/notion/SUBMITTING.md](../integrations/notion/SUBMITTING.md).

## How a user connects

1. A signed-in user opens `/notion` or `/settings/notion` and presses
   **Connect Notion**, which goes to `GET /api/notion/connect`.
2. Notion's consent screen asks which pages to share. The user picks one page
   (or accepts the template page, when the connection has one).
3. Notion redirects to `GET /api/notion/oauth`. three.ws exchanges the code,
   stores the tokens sealed, creates a database named **three.ws models** under
   the shared page and writes the account's 50 newest eligible models into it.
4. From then on the cron adds each new model as it finishes.

If the user shared no page, the connection waits in the **Needs a page** state.
The manage page tells them to open any Notion page, choose ••• > Connections >
three.ws, and press **Sync now**.

### Installs that start in Notion

A Marketplace install starts on notion.com, not on three.ws, so the callback
arrives without the signed state three.ws issues. That callback is never
attached to whatever three.ws session the browser happens to hold. Instead the
sealed tokens are held for 15 minutes (cache key `notion:pending:<id>`) and the
browser is sent to `/settings/notion?pending=<id>`. The user signs in if needed
and confirms which account should receive the workspace (`POST
/api/notion/claim`). A forged link therefore cannot make someone's models flow
into an attacker's workspace without that person pressing Confirm on a page
that names the workspace.

## What syncs

A model is eligible when all of these hold on `forge_creations`:

- `status = 'done'` and `glb_url` is set
- not superseded (`superseded_by is null`) and not `internal`
- not `private`, unless the owner turned on **Include private models**
- created at or after the connection's backfill floor (`sync_from`, the
  creation time of the 50th newest eligible model when the connection was made)

Each model is written once per connection. `notion_synced_creations` records
the Notion page for every `(bot_id, creation_id)` pair, so a retry, a second
cron tick or a manual sync never adds a duplicate. A per-connection lock
(`notion:sync:<bot_id>`) keeps two runs from racing.

Account deletion stops syncing at once (both the due query and the sync join
`users.deleted_at is null`). The rows are removed with the account at purge,
because `notion_connections.user_id` cascades. The account export
(`api/_lib/account-export.js`) includes both tables and withholds the tokens.

## Database columns

Defined by `databaseSchema()` in [api/_lib/notion.js](../api/_lib/notion.js):

- **Name** (title): the prompt
- **Preview** (files): the preview image, as an external file
- **Viewer** (URL): the 3D viewer at `https://three.ws/m/<id>`
- **GLB** (URL): the model file, through the `/cdn/` origin
- **Category** (select): avatar, accessory, item, scene, creature, vehicle, other
- **Tier** (select): the Forge tier that made it
- **Visibility** (select): public, unlisted or private
- **Size (KB)** (number)
- **Created** (date)
- **Model ID** (text): the `forge_creations.id`

Each row's body holds the preview image, the prompt, a bookmark to the viewer and a link to the GLB.

## Failure handling

- **Rate limits:** a 429 from Notion is retried after its `Retry-After` inside
  the run when the wait is short. A longer wait ends the run and sets
  `next_attempt_at`, so the cron skips the connection until then.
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

All under `/api/notion/<action>` (handler [api/notion/[action].js](../api/notion/[action].js)).
Writes need a session, a CSRF token and pass the `notionWrite` limiter (30 an
hour per user).

- `GET connect`: starts OAuth (sets the `tws_notion_install` nonce cookie).
- `GET oauth`: Notion's redirect target.
- `GET status`: `{ configured, connect_url, connections, pending? }`. Pass
  `?pending=<id>` to describe a held Marketplace install.
- `POST claim` `{ pending }`: attaches a held install to the signed-in account.
  `410 pending_expired` once the 15 minutes are up.
- `POST sync` `{ bot_id }`: runs a sync now. Returns `{ connection, run }`.
- `PATCH settings` `{ bot_id, include_private }`: turns private models on or off.
- `POST disconnect` `{ bot_id }`: revokes the token at Notion, erases it and
  returns `{ ok, connections }`. The database stays in Notion.

Cron: `GET /api/cron/notion-sync` every two minutes
([api/cron/notion-sync.js](../api/cron/notion-sync.js)), with a 90 second budget.

## Storage

Migration [20261128170000_notion_connections.sql](../api/_lib/migrations/20261128170000_notion_connections.sql):

- `notion_connections`: one row per Notion bot (one per workspace a user
  connected). Workspace name and icon, sealed access and refresh tokens
  (`api/_lib/secret-box.js`), the parent page, database and data source IDs,
  status (`needs_page`, `ready`, `revoked`), the backfill floor, the private
  toggle, counters and the backoff time.
- `notion_synced_creations`: the per-connection ledger of written models.

## Configuration

Two env vars on the API service, from the public connection in Notion's
developer settings (owner steps in
[integrations/notion/SUBMITTING.md](../integrations/notion/SUBMITTING.md)):

- `NOTION_CLIENT_ID`
- `NOTION_CLIENT_SECRET`

The redirect URI registered with Notion must be `https://three.ws/api/notion/oauth`
(`notionRedirectUri()`, built from `APP_ORIGIN`). Without both vars the pages
say the connection is not available yet and the connect route redirects back
with `?error=not_configured`.

## Tests

`npx vitest run tests/notion.test.js` covers the OAuth state, the Notion
client's retry rules, the token exchange, the schema, the row builder and the
whole sync against the real migration on PGlite with a fake Notion at the fetch
boundary: idempotency, backfill bound, private toggle, needs-page recovery,
template pages, token rotation and revocation, trashed databases, rate-limit
backoff, rejected rows, the lock, reconnecting and account deletion.

`node scripts/notion-live-check.mjs` boots the real server on PGlite and runs
the routes end to end against the real api.notion.com: signed-out and
not-configured behaviour, the authorize redirect and its nonce cookie, a refused
code exchange, an expired hold, CSRF, the private toggle, a rejected token
ending in a revoked connection with its tokens erased, and disconnecting. Add
`--serve --cookie-file <path>` to keep it running with a ready and a needs-page
connection seeded, then point a second Vite at it
(`DEV_API_PROXY=http://localhost:3342`) to click through `/settings/notion`.

To prove it live after the env vars are set and deployed: connect a test
workspace at `https://three.ws/settings/notion`, share one page, make a model in
Forge, and watch the row appear in **three.ws models** within two minutes.
