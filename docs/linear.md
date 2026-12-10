# Make a 3D model from a Linear issue

The three.ws agent for Linear makes a textured 3D model (GLB) inside the issue
tracker. Someone mentions `@three.ws a brass desk lamp` in an issue comment,
or delegates the issue to three.ws. Linear opens an agent session, and the
agent works inside it in three steps:

1. A thought within seconds: what it is making and roughly how long it takes.
2. An action when the generator is done: "Generated 3D model".
3. A response with a poster image, a 3D viewer link, a phone AR link and a GLB download.

The same three links are added to the session's external URLs, and the model
is attached to the issue. A reply in the session refines the model ("make it
red --high"), and Linear's stop button stops it.

Generation runs on the free text-to-3D lane, the MCP `forge_free` tool
(`api/_mcp-studio/tools.js`). It is the same server code the Basecamp chatbot
and the Teams bot use, so a Linear job produces the same model as those
surfaces.

- Public install page: [three.ws/integrations/linear](https://three.ws/integrations/linear) (`pages/integrations-linear.html`, `src/integrations-linear.js`)
- Linear app setup, secrets, migration and listing assets: [integrations/linear/](../integrations/linear/README.md)
- Linear's agent API: [linear.app/developers/agents](https://linear.app/developers/agents)

## What people can say

- `@three.ws <description>`: a model at the standard tier. Descriptions are 3 to 1000 characters.
- Add `--draft` for the fastest tier or `--high` for the most detailed one.
- Delegating an issue, or mentioning the agent with no description, models what the issue's title and description say.
- `@three.ws help`: the usage note.
- A reply in the session refines the session's last model. `make it blue` becomes "<previous description>, make it blue".
- Stop (Linear's own control) settles the job as stopped. Nothing is posted afterwards, even if the generator finishes.

Markdown, mentions and links in a comment are flattened to text before
reading (`plainText`).

## Install flow

1. `GET /api/linear/install` needs a three.ws session. A signed-out visitor is
   sent to `/login?next=/api/linear/install`, so every install has an owner.
   The endpoint sets a 15-minute `HttpOnly` nonce cookie scoped to
   `/api/linear` and redirects to Linear's authorize URL with `actor=app`, the
   scopes `read,write,app:mentionable,app:assignable`, and a signed state
   (user ID, nonce, timestamp, HMAC under the client secret).
2. `GET /api/linear/oauth` verifies the state's signature and age and checks
   that this browser holds the matching nonce. It trades the code for the token
   pair, reads the workspace and the app's own user from Linear, and upserts
   the `linear_installs` row with both tokens sealed. It then redirects to
   `/integrations/linear?installed=1&workspace=<urlKey>`. Failures redirect
   with `?install=cancelled|expired|failed|not_configured|rate_limited`, and
   the page explains each one (`OUTCOMES` in `src/integrations-linear.js`).
3. Reinstalling a workspace that was removed restores its row.

Access tokens last 24 hours. `linearTokenFor` refreshes them five minutes
ahead under a short lock, so concurrent webhooks do one refresh between them.
A refresh token Linear refuses marks the install revoked.

## How a mention flows

1. Linear POSTs an `AgentSessionEvent` (`created` or `prompted`) to
   `/api/linear/webhook`. The handler checks `Linear-Signature`, the hex
   HMAC-SHA256 of the raw body under `LINEAR_WEBHOOK_SECRET`, and rejects a
   `webhookTimestamp` more than 60 seconds old.
2. `handleSessionEvent` (`api/_lib/linear-agent.js`) looks up the workspace's
   install and reads the request (`parseEvent`). Help, stop and too-short get a
   direct answer. A model request applies the per-workspace limit
   (`linearSession`, 30 per 10 minutes).
3. It claims a job keyed by session, action and activity ID (`jobKey`, a
   `SET NX` in the shared cache), so Linear's retries of the same delivery
   share one job. It then posts the thought, which Linear requires within 10
   seconds, and dispatches the run to `POST /api/linear/forge-run` with the
   `CRON_SECRET` bearer. The webhook answers well inside Linear's 5 seconds.
4. `forge-run` sends its 202 headers at once and holds the request while
   `runLinearForge` calls `forge_free` and polls the job. Holding the request
   keeps the work on a full Cloud Run CPU. A generation still running after 13
   minutes is handed to a fresh run, up to 3 runs, and fails honestly after
   that.
5. `deliverSettled` posts the result exactly once. For a model, it adds the
   session links and the issue attachment, then the action, then the response.
   If a link or attachment call fails, the response is still posted. For a
   failure, it posts an error activity that says what went wrong.

Without `CRON_SECRET` (a bare dev box), the run happens in the webhook's own
process.

An `OAuthApp` `revoked` webhook marks the workspace's install revoked and
erases its tokens.

## Ownership and security

- **Signed webhooks only.** Anything unsigned, forged or stale gets a 401 before it is parsed.
- **Install state is bound to the browser and the account.** The signed state names the three.ws user, and the callback refuses a state whose nonce this browser does not hold. A link that is shared or replayed cannot attach someone else's workspace to your account.
- **Tokens are sealed** with the same primitive as custodial wallet keys. Removing the app, from Linear or from the page, revokes the tokens at Linear and erases them from the row. The page asks first in a styled confirmation dialog (`confirmAction`) rather than a native prompt.
- **Models belong to the installer.** The forge call uses `platformAuthHeaders({ onBehalf: true, userId: installed_by })`, so every model is saved, unlisted, to the account that added the agent.
- **A deleted account stops answering.** The token lookup skips installs whose owner is soft-deleted, and the row cascades away when the account is purged.
- **It acts only when invited.** The agent reads only the session payloads Linear sends it and never queries other issues.
- Privacy policy section: [/legal/privacy#linear](https://three.ws/legal/privacy#linear).

## API

- `GET /api/linear/status` is public and returns `{ available, install_url }`. `available` is true only when `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` and `LINEAR_WEBHOOK_SECRET` are all set.
- `GET /api/linear/install` and `GET /api/linear/oauth`: the install flow above.
- `GET /api/linear/installs` returns `{ installs }` for the signed-in account, newest first, with removed installs included. Each install has `organization_id`, `organization_name`, `organization_key`, `session_count`, `last_session_at`, `created_at` and `revoked_at`.
- `DELETE /api/linear/installs?org=<organization id>` revokes at Linear, erases the tokens and returns `{ ok, installs }`. It needs the signed-in browser session and the CSRF header, and is rate limited (`linearInstallWrite`, 20 per hour). A bearer token (an API key or connector grant) can read the list but gets `403 session_required` on DELETE, so a read-only key cannot revoke a workspace.
- `POST /api/linear/webhook`: Linear only.
- `POST /api/linear/forge-run`: internal, `CRON_SECRET` bearer.

## Configuration

- `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `LINEAR_WEBHOOK_SECRET`: from the Linear app's settings.
- `CRON_SECRET`: already on the service. It authenticates the run hand-off.
- Table: `linear_installs`, migration `api/_lib/migrations/20261128150000_linear_installs.sql`.

## Tests

- `tests/linear-agent.test.js` covers:
  - Parsing comments, delegations, replies, help, stop and the length cap.
  - The activity content.
  - Every webhook outcome, including duplicates, rate limits and stop.
  - The run: polling, hand-off, single delivery, and side-effect failures that still post the model.
  - The install state, the authorize URL, webhook signatures, and the token exchange and refresh.
- `tests/integrations-linear-page.test.js` checks that the page and the code agree:
  - The scopes the page lists match `LINEAR_SCOPES`.
  - Every outcome the handlers redirect with is explained.
  - The route is wired in both `vercel.json` and `vite.config.js`.

```bash
npx vitest run tests/linear-agent.test.js tests/integrations-linear-page.test.js
```

## Directory listing

The submission package for Linear's integration directory is in
[integrations/linear/SUBMITTING.md](../integrations/linear/SUBMITTING.md). It
contains the form answers, the email and the asset list.
