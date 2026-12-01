# three.ws for Linear

A Linear agent app. Someone mentions `@three.ws` on an issue, or delegates the
issue to it, and it posts a textured 3D model (GLB) back into the agent
session. The model also lands on the session's links and as an attachment on
the issue.

- Install and user guide: [three.ws/integrations/linear](https://three.ws/integrations/linear) (`pages/integrations-linear.html`)
- How it works, API and tests: [docs/linear.md](../../docs/linear.md)
- Directory submission package: [SUBMITTING.md](SUBMITTING.md)
- Listing images: [assets/](assets/), rebuilt with `node scripts/linear-listing-assets.mjs`

This directory holds the one-time setup for the Linear OAuth app plus the
listing kit. The code lives in `api/linear/` and `api/_lib/linear-*.js`.

## 1. Create the OAuth app in Linear

Linear recommends creating directory apps in a separate workspace that every
admin can reach. That way the app does not hang off one person's workspace.
Create a `three.ws` workspace for it, then open
[Settings, API, Applications, New](https://linear.app/settings/api/applications/new):

- **Application name:** `three.ws` (this is the name people @mention)
- **Developer name:** three.ws
- **Developer URL:** `https://three.ws`
- **Description:** Make 3D models from an issue. Mention @three.ws with a description, or delegate the issue, and get a GLB with a 3D viewer and AR link back in the thread.
- **Icon:** [assets/icon-color.png](assets/icon-color.png)
- **Callback URLs:** `https://three.ws/api/linear/oauth`
- **Public:** on, so other workspaces can install it
- **Webhooks:** on
  - **Webhook URL:** `https://three.ws/api/linear/webhook`
  - **Events:** Agent session events, and OAuth app revoked
- Leave every other event category off. The webhook acknowledges and ignores anything else it receives.

Linear then shows the client ID, the client secret and the webhook signing
secret.

The install flow requests `actor=app` and the scopes `read`, `write`,
`app:mentionable` and `app:assignable` (`LINEAR_SCOPES` in
`api/_lib/linear-installs.js`). You do not configure these in the app
settings; they are part of the authorize URL.

## 2. Give production the three secrets

All three must be set. Until they are, `/api/linear/status` reports
`available: false` and the install page pauses the button.

```bash
for name in LINEAR_CLIENT_ID LINEAR_CLIENT_SECRET LINEAR_WEBHOOK_SECRET; do
  printf 'Value for %s: ' "$name"; read -rs value; echo
  secret=$(echo "$name" | tr 'A-Z_' 'a-z-')
  printf '%s' "$value" | gcloud secrets create "$secret" --data-file=- 2>/dev/null \
    || printf '%s' "$value" | gcloud secrets versions add "$secret" --data-file=-
done

gcloud run services update three-ws-api --region us-central1 \
  --update-secrets LINEAR_CLIENT_ID=linear-client-id:latest,LINEAR_CLIENT_SECRET=linear-client-secret:latest,LINEAR_WEBHOOK_SECRET=linear-webhook-secret:latest
```

`--update-secrets` adds to the service and leaves everything else in place.
Never use `--set-env-vars` or `--set-secrets` for this, because they replace
the whole set. The runtime service account `three-ws@` needs
`roles/secretmanager.secretAccessor` on the three new secrets.

The agent also uses `CRON_SECRET`, which is already on the service, to start
each generation in its own request (`/api/linear/forge-run`).

## 3. Apply the migration

The installs table is `api/_lib/migrations/20261128150000_linear_installs.sql`.
`npm run db:migrate` applies pending migrations immediately and has no dry
run, so look first:

```bash
npm run db:status    # should list 20261128150000_linear_installs as pending
npm run db:migrate
```

## 4. Deploy and check

Deploy with the runbook (`npm run deploy:gcp:full`, see
`docs/ops/gcp-production.md`). Then:

```bash
curl -s https://three.ws/api/linear/status          # {"available":true}
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://three.ws/api/linear/webhook   # 401: unsigned
```

Sign in to three.ws, open `/integrations/linear` and choose **Add to Linear**.
Approve the app for the `three.ws` workspace and mention
`@three.ws a low-poly lighthouse` on any issue. A thought appears within a few
seconds, and the model follows in about two minutes.

## Listing assets

`node scripts/linear-listing-assets.mjs` writes these files into `assets/`:

- `icon-color.png`: 320x320, the cube on its dark tile, full bleed (Linear rounds it)
- `icon-white.png`: 320x320, the mark in white on transparent
- `showcase-1.png`: 1600x1000, mentioning @three.ws on an issue
- `showcase-2.png`: 1600x1000, the agent session with its steps, links and a reply to refine
- `showcase-3.png`: 1600x1000, the model and its attachment on the issue

The model in the showcases is a real Forge GLB, rendered by the production
`/api/render/glb` endpoint when the script runs. Pass `--glb <url>` and
`--prompt "<text>"` to rebuild the set around a different model.
