# Google Cloud Marketplace SaaS integration

three.ws can be sold as an integrated SaaS product in Google Cloud Marketplace. A buyer subscribes in the Cloud console, Google bills them on their Google Cloud invoice, and three.ws switches on the matching plan (`pro`, `team` or `enterprise`) for the three.ws account they link. The integration is built and tested. It sells once the owner has created the product in Producer Portal and set the environment variables below. The ordered owner steps are in [google-cloud-marketplace-listing-kit.md](./google-cloud-marketplace-listing-kit.md).

It follows the same shape as the [AWS](./aws-marketplace.md) and [Microsoft](./microsoft-marketplace-saas.md) integrations: a verified sign-up redirect, a landing page where the buyer links their account, an event feed that keeps the plan in step with Google, and optional hourly usage metering.

## How it works

```
Cloud Marketplace                          three.ws
-----------------                          --------
buyer clicks "Sign up with three.ws"
  Google POSTs a signed JWT  ───────────►  POST /api/google-cloud-marketplace/signup
                                             verify RS256, iss, aud, exp
                                             record the procurement account
                                             pin it to this browser (1 h cookie)
  browser  ◄────────── 303 ────────────────  /google-cloud/activate?signup=1
buyer signs in to three.ws, clicks "Link"
                                           POST /api/google-cloud-marketplace/link
                                             session + CSRF + pinned account
  Procurement API  ◄── accounts:approve ──   approve the account with Google
  Procurement API  ◄── entitlements:approve  settle entitlements that were waiting
Pub/Sub topic  ──push + OIDC bearer──────►  POST /api/google-cloud-marketplace/pubsub
                                             verify token, apply each event id once,
                                             re-read the entitlement from Google
```

### 1. Sign-up

Google POSTs the form field `x-gcp-marketplace-token` (a JWT valid for five minutes) to the sign-up URL. The handler:

1. Fetches Google's signing certificates from `https://www.googleapis.com/robot/v1/metadata/x509/cloud-commerce-partner@system.gserviceaccount.com` and caches them for the response's `Cache-Control` max-age (clamped to one minute to 24 hours). An unknown `kid` triggers one refetch, at most every 30 seconds.
2. Verifies the signature (RS256 only), `iss` (the certificate URL above), `aud` (the product domain, default the host of `APP_ORIGIN`, override with `GCM_SIGNUP_AUDIENCE`), `exp` (30 second clock tolerance) and a present `sub`.
3. Reads `sub` as the procurement account id, plus `google.user_identity`, `google.roles` and `google.orders` when present.
4. Records the account in `google_cloud_accounts`, sets the signed `__Host-gcmaccount` cookie (one hour) and answers `303` to `/google-cloud/activate?signup=1`.

Failures also answer `303`, to `/google-cloud/activate?error=<code>`, because the buyer's browser made the request and the page explains each code. Codes: `invalid_token`, `token_expired`, `account_deleted`, `not_configured`, `rate_limited`.

### 2. Landing page `/google-cloud/activate`

The page reads `GET /api/google-cloud-marketplace/session` and shows one of: a loading skeleton, an intro (with the "not switched on yet" notice when the deployment is unconfigured, and any accounts already linked), an actionable error, a link prompt, or the linked result. A signed-out buyer gets sign-in and register links that return to the page. A signed-in buyer clicks "Link my Google Cloud account", which POSTs to `/api/google-cloud-marketplace/link` with the CSRF token. The handler requires all three of session, CSRF token and the pinned sign-up cookie, so a stolen link cannot attach someone else's procurement account. Linking:

1. Claims the account row for the user (`409 already_linked` if another user holds it, `410 account_deleted` if Google deleted it).
2. Approves the account with Google (`accounts/{id}:approve`, approvalName `signup`) when the signup approval is not already APPROVED.
3. Reconciles every entitlement on the account (see the state machine below).
4. Recomputes the user's plan and clears the pinned cookie.

Repeating the request is safe: an approved account is never approved twice.

### 3. Pub/Sub events

Google publishes procurement events to the Pub/Sub topic created for the product. A push subscription delivers them to `POST /api/google-cloud-marketplace/pubsub` with an OIDC bearer token. The handler verifies the token against `https://www.googleapis.com/oauth2/v3/certs`: RS256, issuer `https://accounts.google.com` or `accounts.google.com`, audience `GCM_PUBSUB_AUDIENCE`, `email_verified` true, and `email` equal to `GCM_PUBSUB_SERVICE_ACCOUNT`.

Each event is inserted into `google_cloud_events` keyed by its `eventId` (falling back to `pubsub:<messageId>`). A redelivery of a finished event answers `200 {"duplicate":true}` and changes nothing. An event that failed, or was received but not finished, is processed again. The event body is never trusted for state: every entitlement event triggers a fresh `entitlements.get` and the decision is made from the entitlement's current state.

| Entitlement state read from Google | Action |
|---|---|
| `ENTITLEMENT_ACTIVATION_REQUESTED` | Unknown plan id: `reject`. Account linked and approved: `approve`. Otherwise wait (`awaiting_account`); the link step approves it later. |
| `ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL` | New plan is one we sell: `approvePlanChange`. Otherwise `rejectPlanChange`. |
| `ENTITLEMENT_ACTIVE`, `ENTITLEMENT_PENDING_CANCELLATION`, `ENTITLEMENT_PENDING_PLAN_CHANGE` | Store, plan stays granted (a pending cancellation keeps access until Google cancels). |
| `ENTITLEMENT_CANCELLED`, `ENTITLEMENT_SUSPENDED` | Store, plan revoked. |
| Google answers 404 for the entitlement | Marked cancelled, plan revoked. |

`ENTITLEMENT_DELETED` removes the entitlement row and its grant. `ACCOUNT_DELETED` removes the account's entitlements, nulls its user link and identity, and keeps a tombstone row so a later sign-up for the same account is refused. `ACCOUNT_ACTIVE` records the account. Events for another `providerId` and data that is not a JSON event are acknowledged and ignored.

Plan state is derived, never stored on the event: `recomputeUserPlan` (in `api/_lib/microsoft-marketplace.js`) folds Google, Microsoft, card and on-chain grants and keeps the highest, so a Google plan never lowers a plan bought another way.

### 4. Procurement API client

`api/_lib/google-cloud-marketplace.js` calls `https://cloudcommerceprocurement.googleapis.com/v1/providers/{GCM_PROVIDER_ID}/...` with Application Default Credentials: the Cloud Run runtime service account (`three-ws@`) token from the metadata server. That service account must be linked in the product's Billing integration settings. No new paid third-party service is used. Calls: get and approve account, get, list, approve and reject entitlement, approve and reject plan change. Google errors map to `not_found`, `publisher_forbidden` (403), `procurement_rejected` (400, 409, 412) and `marketplace_error` (5xx and the rest, retried by Pub/Sub redelivery).

### 5. Optional usage metering

A flat-rate listing needs none of this. For usage-based pricing, `api/cron/google-cloud-metering.js` runs hourly (`11 * * * *` in `vercel.json`) and does nothing (`skipped: not_configured`) until `GCM_SERVICE_NAME` and at least one `GCM_METRIC_*` variable are set. For each entitled, linked entitlement it counts that user's real `usage_events` rows with status `ok` per completed hour and dimension (see [data/google-cloud-marketplace.json](../data/google-cloud-marketplace.json)), stores one `google_cloud_usage_events` row per entitlement, dimension and hour with a deterministic operation id (so a rerun never double counts), then calls Service Control `services.check` and, only when it returns no errors, `services.report` in batches of 25, with the entitlement's `usageReportingId` as the consumer. Transient gRPC codes stay pending and retry; other rejections are final and raise an ops alert with Google's message; a service switched off by the customer holds usage until Google reports it active. Hours older than 72 are expired, not reported.

### 6. Status

`GET /api/google-cloud-marketplace/status` returns `{ ready, missing, metering: { ready, missing }, signup_url, pubsub_url, landing_url, signup_audience }`. `ready` is true when all three required variables are set. Until then sign-up lands on the page's "not switched on yet" notice and the Pub/Sub endpoint answers `503`, so no purchase is half-processed.

## Endpoints

| Method and path | Auth | Purpose |
|---|---|---|
| `POST /api/google-cloud-marketplace/signup` | Google JWT in form field `x-gcp-marketplace-token` | Sign-up redirect target. Answers 303. |
| `GET /api/google-cloud-marketplace/session` | Optional session | Landing page data: pinned account, signed-in user, linked accounts. |
| `POST /api/google-cloud-marketplace/link` | Session, CSRF token, pinned sign-up cookie | Link and approve the account. |
| `GET /api/google-cloud-marketplace/entitlements` | Session | The signed-in user's Google Cloud accounts and entitlements. |
| `GET /api/google-cloud-marketplace/status` | None | Whether this deployment can take purchases. |
| `POST /api/google-cloud-marketplace/pubsub` | Google OIDC bearer token | Pub/Sub push of procurement events. |
| `GET /api/cron/google-cloud-metering` | Cron secret | Hourly usage reporting. |

Routes are in `vercel.json` (the file is live config on Cloud Run); the handler is [api/google-cloud-marketplace/[action].js](../api/google-cloud-marketplace/%5Baction%5D.js).

## Status codes

| Code | Where | Meaning |
|---|---|---|
| 303 | signup | Always, to the landing page with `?signup=1` or `?error=<code>`. |
| 200 | pubsub | Applied, ignored, or a duplicate. Pub/Sub stops redelivering. |
| 401 | pubsub, link, entitlements | Missing or invalid bearer token, or not signed in. |
| 403 | pubsub | Valid Google token for a different service account. Also a missing CSRF token on link. |
| 404 | all | Unknown action. |
| 409 | link | `already_linked`: the Google account belongs to another user. |
| 410 | link | `signup_expired` (no pinned sign-up) or `account_deleted`. |
| 501 | link | `not_configured`. |
| 502 | pubsub | Google failed while applying the event. The event is stored as `failed` and Pub/Sub redelivers it. |
| 503 | pubsub | The subscription auth settings (`GCM_PUBSUB_AUDIENCE`, `GCM_PUBSUB_SERVICE_ACCOUNT`) are not set. |

## Environment variables

Set on the Cloud Run service with `--update-env-vars` (never `--set-env-vars`, which replaces the whole set).

| Variable | Required | Value |
|---|---|---|
| `GCM_PROVIDER_ID` | Yes | Partner id Google assigns the product (the `providers/{id}` path segment, shown in Producer Portal and the Pub/Sub topic name). |
| `GCM_PUBSUB_AUDIENCE` | Yes | The audience set on the push subscription's OIDC token. Use the push endpoint URL, `https://three.ws/api/google-cloud-marketplace/pubsub`. |
| `GCM_PUBSUB_SERVICE_ACCOUNT` | Yes | Email of the service account the push subscription authenticates as. |
| `GCM_SIGNUP_AUDIENCE` | No | Sign-up JWT `aud`. Default: the host of `APP_ORIGIN` (`three.ws`). Set it to the exact domain Producer Portal gives if it differs. |
| `GCM_SERVICE_NAME` | Metering only | Service Control service name from the product's technical integration. |
| `GCM_METRIC_MCP_TOOL_CALLS` | Metering only | Metric name Producer Portal shows for the `mcp_tool_calls` dimension. |
| `GCM_METRIC_AGENT_MESSAGES` | Metering only | Metric name for the `agent_messages` dimension. |

`JWT_SECRET` (already set in production) signs the pinned-account cookie.

## Data

Migration `api/_lib/migrations/20261210190000_google_cloud_marketplace.sql` creates `google_cloud_accounts`, `google_cloud_entitlements`, `google_cloud_events` and `google_cloud_usage_events`. It is additive. Until it is applied, `recomputeUserPlan` skips the Google channel (it tolerates the missing tables) and the endpoints error, so apply it before pointing Google at the product: `npm run db:status` first, then `npm run db:migrate`.

Plan ids are mapped in [data/google-cloud-marketplace.json](../data/google-cloud-marketplace.json) and must equal the plan ids entered in Producer Portal. An entitlement for an id that is not in the map is rejected, never silently granted.

## Tests

`tests/google-cloud-marketplace.test.js` runs the real verification code with locally generated keys: a self-signed X.509 certificate (made with openssl) serves the sign-up key, a JWK set serves the Pub/Sub key, and an in-process Postgres holds the migration. It covers valid, forged, wrong-audience, wrong-issuer, expired and unknown-key tokens, certificate caching, push authentication failures (401, 403, 503), every lifecycle transition above, idempotent redelivery, retry after a Google failure, link ownership rules and the metering cron. Live calls to Google are not exercised (see the listing kit for the Google-side test purchase).

```
npx vitest run tests/google-cloud-marketplace.test.js
```
