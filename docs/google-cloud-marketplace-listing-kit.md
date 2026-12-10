# Google Cloud Marketplace listing kit

The ordered owner steps to take the built integration live, with the values to paste. The integration itself (sign-up, landing page, Pub/Sub, Procurement API, metering) is described in [google-cloud-marketplace.md](./google-cloud-marketplace.md) and is complete and tested. What is left is Google-side console work, which only the account owner can do, and the production switch-on, which waits on billing being restored.

Facts that shape the steps:

- Delivery model: **SaaS, integrated with the Procurement API** (Google bills, three.ws fulfils). Not a container or VM listing.
- Plans: three paid plans matching [data/plans.json](../data/plans.json). Free is not a Marketplace plan.
- Google Cloud project: `aerial-vehicle-466722-p5`. Runtime service account: `three-ws@`.
- Nothing here needs a new paid third-party service.

## Ordered owner steps

1. **Restore production.** Billing on the Google Cloud project must be active before Google can reach the endpoints (production was answering 503 after the billing account closed on 2026-12-10). Follow the [deploy runbook](./ops/gcp-production.md); `npm run deploy:gcp:full`.
2. **Enrol in Partner Network.** Join Google Cloud Partner Network at the **Build** level (free) at `https://cloud.google.com/partners`, accept the Marketplace Terms, and complete the tax and payment profile Google asks for. This unlocks Producer Portal.
3. **Open Producer Portal** (`https://console.cloud.google.com/producer-portal`) in the project above and create a new product, type **SaaS**, integrated (not "link-out").
4. **Fill in the technical integration** with these values:

   | Field | Value |
   |---|---|
   | Sign-up URL | `https://three.ws/api/google-cloud-marketplace/signup` |
   | Login / landing URL | `https://three.ws/google-cloud/activate` |
   | Pub/Sub topic | Created by Google for the product (named after the partner id). Note the partner id: it is `GCM_PROVIDER_ID`. |
   | Pub/Sub subscription | Create a **push** subscription on that topic with endpoint `https://three.ws/api/google-cloud-marketplace/pubsub`, authentication enabled, a service account of your choice (this is `GCM_PUBSUB_SERVICE_ACCOUNT`) and audience `https://three.ws/api/google-cloud-marketplace/pubsub` (this is `GCM_PUBSUB_AUDIENCE`). |

5. **Link the runtime service account.** In the product's Billing integration settings add `three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com` so it may call the Procurement API, and grant it Service Controller (`roles/servicemanagement.serviceController`) only if you enable metering. The push service account needs no Cloud Run invoker role: the endpoint is public and authenticates the OIDC token itself.
6. **Add the pricing plans.** Plan ids must be exactly these, because the id is what maps to a three.ws plan (an unknown id is rejected):

   | Plan id | Name | Price | Billing |
   |---|---|---|---|
   | `pro` | Pro | 49 USD | monthly |
   | `team` | Team | 79 USD | monthly |
   | `enterprise` | Enterprise | 299 USD | monthly |

   Plan descriptions, from `data/plans.json`: Pro, "25 hosted agents and 50 automations, 10x the daily free allowance, larger sandbox machines and longer runs, priority email support"; Team, "Everything in Pro with 100 hosted agents and 250 automations, 50x the daily free allowance, the largest sandbox machines"; Enterprise, "Unlimited hosted agents and automations, self-hosted runtime option and white-label embeds, SSO, audit logs and embed-policy allowlists, dedicated infrastructure and a solutions engineer". Keep prices in step with `data/plans.json`.
7. **Set the environment variables** on Cloud Run (use `--update-env-vars`; `--set-env-vars` would erase the rest of the production env):

   ```
   gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
     --update-env-vars GCM_PROVIDER_ID=<partner id>,GCM_PUBSUB_AUDIENCE=https://three.ws/api/google-cloud-marketplace/pubsub,GCM_PUBSUB_SERVICE_ACCOUNT=<push service account email>
   ```

   Add `GCM_SIGNUP_AUDIENCE=<domain>` only if Producer Portal shows a sign-up audience other than `three.ws`. Metering (skip for flat-rate plans): also `GCM_SERVICE_NAME`, `GCM_METRIC_MCP_TOOL_CALLS`, `GCM_METRIC_AGENT_MESSAGES`, with the exact values Producer Portal shows.
8. **Apply the database migration.** `20261210190000_google_cloud_marketplace.sql` is pending. Run `npm run db:status`, read it, then `npm run db:migrate` (it applies immediately), or let the runbook deploy do it. Do this before the first sign-up.
9. **Deploy** the code in the repo through the runbook so the routes, page and cron are live.
10. **Verify.** `curl https://three.ws/api/google-cloud-marketplace/status` must answer `{"ready":true,"missing":[]}`. Then run Google's integration test from Producer Portal and make a **test purchase** with a Google test account: sign-up lands on `/google-cloud/activate`, linking succeeds, the entitlement reads active in Producer Portal and `GET /api/google-cloud-marketplace/entitlements` shows it, and a plan change and cancellation round-trip. Pub/Sub delivery and live Procurement calls cannot be proven from this repository, only from this step.
11. **Submit for review.** Complete the listing below, accept the publisher agreement, and submit. Google reviews the technical integration and the listing. Fixes come back through Producer Portal.

## Listing copy

- **Product title:** three.ws
- **Tagline (up to 100 characters):** Build, deploy and monetize 3D AI agents with wallets, voice and embeds.
- **Short description:** three.ws turns a prompt into a hosted 3D AI agent with its own Solana wallet, public page, voice and tools. Embed it anywhere with one web component, generate and rig 3D models, and connect agents to your stack over MCP.
- **Long description:**

  three.ws is a platform for 3D AI agents. Describe an agent and get a hosted character with a persona, a public page, voice chat with lip-sync, a Solana wallet and a set of tools it can use. Put it on any website with the `<agent-3d>` web component, drive it from the API, or connect it to Claude, ChatGPT and other clients through the three.ws MCP servers.

  The studio generates textured 3D models from text, rigs characters for animation, and runs automations and wallet rules for each agent. Plans scale the number of hosted agents, automations, model allowance, storage and API rate limits. Enterprise adds SSO, audit logs, embed-policy allowlists, white-label embeds and a self-hosted runtime option.

  Subscribing here bills through your Google Cloud account. After sign-up you link your Google Cloud account to a three.ws account once, and your plan switches on immediately. Plan changes and cancellation made in the Google Cloud console take effect in three.ws automatically.
- **Categories:** AI and Machine Learning; Developer Tools. Secondary: Media and Entertainment.
- **Search keywords:** 3D, AI agents, avatars, glTF, MCP, web3, Solana, embeds.
- **Logo:** `https://three.ws/brand/three-ws-app-icon-512.png` (512x512 PNG, in [public/brand/](../public/brand/)). Other brand assets are in the press kit `https://three.ws/brand/three-ws-press-kit.zip`.
- **Screenshots:** capture from `https://three.ws/` (agent page), `https://three.ws/forge` (model generation) and `https://three.ws/pricing`. Take them fresh; do not reuse mock images.

## Support and legal URLs (all exist on three.ws)

| Field | Value |
|---|---|
| Support URL | `https://three.ws/support` |
| Support email | `legal@three.ws` (the address the AWS listing already uses) |
| Privacy policy | `https://three.ws/privacy` |
| Terms of service / EULA | `https://three.ws/terms` |
| Security and subprocessors | `https://three.ws/trust` and `https://three.ws/trust/subprocessors` |
| Documentation | `https://three.ws/docs` |
| Source and issues | `https://github.com/nirholas/three.ws` |

For the EULA choose the standard contract if Producer Portal offers it, or link the terms above.

## What cannot be verified from this repository

- Live calls to the Procurement API, Pub/Sub delivery and Service Control, because production is down and no partner id exists yet. The code is tested against the documented request and response shapes with real signature verification.
- The exact format of the Service Control metric name and the partner id. Both are copied verbatim from Producer Portal into environment variables, so a mismatch shows up as a `rejected` usage row with Google's message and an ops alert, not as silent loss.
- Google's interpretation of the sign-up JWT `sub` claim. The code reads it as the procurement account id, as the integration guide's examples do, and verifies it by calling `accounts.get` before approval.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Landing page says purchases are not switched on | `/status` shows `missing` variables | Step 7. |
| Pub/Sub shows deliveries failing with 401 | Audience or token mismatch | Subscription audience must equal `GCM_PUBSUB_AUDIENCE` exactly. |
| Pub/Sub deliveries fail with 403 | Push service account differs from `GCM_PUBSUB_SERVICE_ACCOUNT` | Make them the same email. |
| Pub/Sub deliveries fail with 503 | Subscription auth variables unset | Step 7. |
| Pub/Sub deliveries fail with 502 | Google refused a Procurement call | Read `error` on the row in `google_cloud_events` (outcome `failed`); step 5 is the usual cause. Pub/Sub redelivers automatically. |
| Sign-up redirects to `?error=invalid_token` | Audience mismatch or expired token | Set `GCM_SIGNUP_AUDIENCE` to the domain Producer Portal shows; start again from the console. |
| Entitlement stays pending after linking | Plan id not in `data/google-cloud-marketplace.json` | Use `pro`, `team` or `enterprise` as the plan id. |
