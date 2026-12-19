# Ops runbooks

Operator-only documentation for running three.ws in production. This directory (like `docs/security/` and `docs/internal/`) is deliberately excluded from the public site build: the `copy-static-docs` plugin in `vite.config.js` and `scripts/combine-docs.mjs` both skip it, so nothing here ships to `dist/` or `docs/ALL.md`. Keep it that way: these files name the GCP project, service accounts, and env-var gates.

Start with [oracle-production.md](oracle-production.md): production runs on an Oracle Cloud server behind a Cloudflare Tunnel since 2026-12-12, after the Google Cloud billing account closed ([outage-2026-12-12.md](outage-2026-12-12.md)). [gcp-production.md](gcp-production.md) is the record of the Google Cloud era and is kept for reference. The rest are focused runbooks:

| Runbook | What it covers |
|---|---|
| [oracle-production.md](oracle-production.md) | Current production: the Oracle server, the Cloudflare Tunnel, deploy, rollback, recovery and open items. |
| [outage-2026-12-12.md](outage-2026-12-12.md) | Write-up of the December 2026 outage: timeline, root causes, action items. |
| [phishing-three-ws-com.md](phishing-three-ws-com.md) | Incident record: the wallet-draining copy of our homepage found 2026-12-16, who it was reported to, and what is still open. |
| [gcp-production.md](gcp-production.md) | Historical (until 2026-12-10): the Google Cloud platform end to end: Cloud Run services, LB/DNS/TLS, env, deploy, rollback, recovery. |
| [hosting-and-credentials.md](hosting-and-credentials.md) | Hosting source of truth, Vercel GitHub App removal, GCP authentication, Secret Manager boundaries, R2 rotation, and exposed-credential response. |
| [gcp-credits-plan.md](gcp-credits-plan.md) | Standing map of the ~$100k GCP credit spend: fleet, quota, pre-approved scaling, what to do next without asking. |
| [gcp-credits.md](gcp-credits.md) | The Vertex AI and GCP footprint runbook backing the credits plan. |
| [gcp-model-workers.md](gcp-model-workers.md) | Self-hosted GPU generation lanes on Cloud Run: workers, weights, deploys. |
| [livepeer-federation.md](livepeer-federation.md) | Phase 4 compute federation: the Livepeer text-to-image adapter, the measured gateway state, and the recommendation on whether to expand. |
| [gcp-logs.md](gcp-logs.md) | Production log reading and automated triage tools for the Cloud Run fleet. |
| [production-log-triage.md](production-log-triage.md) | Known error/warning signature map: what each recurring log signature means and the fix. |
| [forge-error-triage.md](forge-error-triage.md) | `npm run forge:errors`: which 3D generation failures actually recur, ranked by class and lane over a real window. |
| [forge-smoke.md](forge-smoke.md) | The twice-daily Forge smoke run (`/api/cron/forge-smoke`, operator view `GET /api/ops/forge-smoke`): the front-door text, photo and editing legs, the five outcomes, what each 2026-11-26 failure reports, alerts, daily cost, tagging out of galleries and lane stats, cleanup, overlap and crash handling, and the command that turns it on. |
| [forge-funnel.md](forge-funnel.md) | The Forge funnel board (`GET /api/ops/forge-funnel`, `npm run forge:funnel`): useful-output rate, first and second asset rates, retention, what each model was for, attempts per kept model by engine, share-link conversion (unfurls, page loads, AR opens, make-your-own clicks) and x402 revenue per kept model. |
| [usage-report.md](usage-report.md) | `npm run usage:report`: what people actually use, ranked from Cloud Run request logs (BigQuery) and product events, with bots, no-JS scrapers and crawler fleets counted apart, plus what to fix first, speed up and grow. |
| [mcp-clients.md](mcp-clients.md) | The MCP clients board (`GET /api/ops/mcp-clients`, `/mcp-clients`): sessions, tool calls and top tools per AI client (Claude, ChatGPT, Cursor, Grok Bot, ...), from the `clientInfo` each sends on `initialize`. |
| [forge-desktop-release.md](forge-desktop-release.md) | Cutting a three.ws Forge desktop release: version and notes, the Cloud Build Linux and Windows build, the Mac build, signing secrets, publish order, verification and rollback of the `/releases/forge/` feed. |
| [cron-auth.md](cron-auth.md) | The two locks on `/api/cron/*`: the handler gate, the edge gate, and the header trap that makes attaching Cloud Scheduler OIDC take the whole fleet down if done naively. |
| [materialize-fulfillment.md](materialize-fulfillment.md) | Running physical print fulfillment: the operator console, its authorization doors, the adapter contract for wiring a partner, webhook idempotency, and the stall sweep. |
| [payment-outcomes.md](payment-outcomes.md) | The payment-outcome board (`GET /api/ops/payment-outcomes`): verify-reject, settle-fail, replay, and sponsor-runway signals and how to read them in an incident. |
| [home-operations.md](home-operations.md) | The Home Assistant lane: why a per-tenant failure never alerts and a correlated one always does, the SLOs (confirmation integrity has none to spend), the three alerts, the correlation query to run before calling anything an incident, and the reliability half: the measured scale envelope, the five-rung backpressure ladder, the seven chaos scenarios and the Cloud Run sizing each number argued for. |
| [x402-sdk-upgrade-2026-12.md](x402-sdk-upgrade-2026-12.md) | The 2026-12-18 move of every package to `@x402/*` 2.34 and `hood-api` to protocol v2: what landed, and the open to-do list (deploys, npm releases, the public hood-api mirror, paid-leg tests, the next upstream release). |
| [security-exceptions.md](security-exceptions.md) | Accepted `npm audit` findings with no upstream patch (bigint-buffer, lodash.set, node-forge): reachability analysis and why the root `@solana/pay` stays on 0.2.6. |
| [agent-index.md](agent-index.md) | The agent index crawls end to end: the cursor stall both chain legs share, the error-class table, the recovery script, and how the freshness sensor scores each leg. |
| [solana-rpc-lanes.md](solana-rpc-lanes.md) | The Solana RPC tier end to end: one-sweep diagnosis, per-lane method capability, what must rotate vs fail, config traps, recovery. |
| [grok-internal-testing.md](grok-internal-testing.md) | Grok internal test log: the internal-only key rule, every Grok feature's live status with dated results, and the fixes those runs produced. |
| [llm-lanes.md](llm-lanes.md) | The LLM provider chain end to end: which rungs serve, why the paid ones are dead, how spend is metered, the one-command Claude rollout, and per-lane probes. |
| [evolve.md](evolve.md) | `npm run evolve:start`: the unattended loop that runs the work queue, refills it, and sweeps production on the signed-in Claude subscription, with every owner gate denied. |
| [work-orders.md](work-orders.md) | `npm run orders:start`: clears the open work-order queue with several unattended sessions at once in the shared tree, the 900 band included, with every owner gate denied. |
| [page-audit.md](page-audit.md) | `scripts/page-audit.mjs`: authed Chromium sweep of every public page, console-error gated. |
| [x-story-findings-2026-09-30.md](x-story-findings-2026-09-30.md) | What filming every feature for the X queue found: features that could not be announced because they do not work, and the defects seen on the ones that do. |
| [guard-wiring.md](guard-wiring.md) | Every `check:*` / `audit:*` script classified: what it checks, its measured exit code and runtime, and whether it runs in `gate`, on the deploy path, in the pre-push hook, or only by hand. |
| [swarm-100-audit.md](swarm-100-audit.md) | Reconciles the `prompts/swarm-100/` self-deleting work-order ledger against git history and measures every still-open order. |
| [avatar-asset-orphans.md](avatar-asset-orphans.md) | Avatar rows whose model or thumbnail is gone from the bucket: why they happened, how to find and repair them. |
| [avatar-reconstruction-capacity.md](avatar-reconstruction-capacity.md) | The photo-to-avatar lane sized to the 10k avatars/day launch target: measured numbers, the autoscaler-blindness trap, and the applied config. |
| [db-retention.md](db-retention.md) | Keeping the Neon Postgres branch under its storage cap: what grows, what gets pruned. |
| [redis.md](redis.md) | Upstash Redis quota, burn rate, and which limiters are distributed vs local. |
| [runtime-flags.md](runtime-flags.md) | DB-backed feature flags that flip platform behavior without a redeploy. |
| [x402-discovery-listings.md](x402-discovery-listings.md) | Getting paid endpoints listed and ranked on x402scan, the Bazaar, and other directories. |
| [seo-keyword-plan.md](seo-keyword-plan.md) | Verified keyword landscape and content calendar (snapshot dated 2026-07-17). |
| [backlinks.md](backlinks.md) | Why Ahrefs DR fell from 35 (DR3) to 7 (DR4), the embed credit link, `npm run seo:backlinks`, and the ranked link work that needs a person. |
| [search-indexing.md](search-indexing.md) | How pages reach a search index: the three serving paths, the crawler-page duplicate cluster and its fix, robots.txt vs noindex, SPA soft 404s, and how to check a URL as a crawler. |
| [nvidia-inception-response-2026-09-14.md](nvidia-inception-response-2026-09-14.md) | Private correspondence record and owner-action runbook for NVIDIA's catalog, co-marketing, technical-resource, and invite-only GTC Pavilion reply. |
| [wallet-key-migration.md](wallet-key-migration.md) | Incident record: stranded pool-agent wallets after the WALLET_ENCRYPTION_KEY migration. Also the standing runbook for where production's credentials live in Secret Manager, how to publish a new version, and the owner-gated master-wallet rotation. |
| [wallet-kms.md](wallet-kms.md) | Custodial wallet keys under Cloud KMS: what `WALLET_KMS_KEY` protects against and what it does not, the HSM key and who holds decrypt, the rollout order, the re-seal into KMS, rollback and rotation. |
| [stranded-wallets.md](stranded-wallets.md) | The standing owner decision on custodial wallets sealed by that rotation: measured list, why recovery is impossible, what crediting or writing off the customer balances costs, and the commands for each. |
| [wallet-rescue.md](wallet-rescue.md) | Runbook for a leaked wallet key: dry-run and execute the atomic Jito rescue (`scripts/rescue-wallet.mjs`), plus how Jito tip accounts are sourced. Linked from the wallets-leak-scan alarm. |
| [forge-multiview-migration-handoff.md](forge-multiview-migration-handoff.md) | Historical hand-off for the forge multi-view migrations (June 2026); superseded by gcp-production.md. |
| [examples-repo-export.md](examples-repo-export.md) | How the public `three-ws/examples` satellite repo is assembled and published from this monorepo. |

## Ops alert channels

Every `sendOpsAlert()` is recorded in the `ops_alerts` table; push channels are optional and configured on `three-ws-api` with `gcloud run services update --update-env-vars` (never `--set-env-vars`). Routing, digest and failure signatures: the `alerts_push` entry in [production-log-triage.md](production-log-triage.md).

| Variable | Channel | Value |
|---|---|---|
| `OPS_ALERT_EMAILS` | email | Comma-separated recipients. Critical alerts are emailed as they fire; warn alerts arrive as one hourly digest (`/api/cron/ops-alerts-digest`). |
| `RESEND_API_KEY` | email | The platform's existing Resend key (also used for account email). Both email vars are required. |
| `TELEGRAM_BOT_TOKEN` | telegram | The platform bot token. |
| `TELEGRAM_ALERTS_CHAT_ID` | telegram | A PRIVATE ops chat or DM, never a public channel: alerts carry stack traces, URLs and IPs. |

`/api/healthz` reports `alerts.channels` and the `alerts_push` subsystem, which is `degraded` in production when neither channel is wired. `node --env-file=.env scripts/alerts-self-test.mjs` sends one labelled test message per configured channel and prints which delivered.

Related, also private: the security review records in [../security/](../security/) ([SECURITY_AUDIT.md](../security/SECURITY_AUDIT.md), [SECURITY_REMEDIATION.md](../security/SECURITY_REMEDIATION.md), [review-2026-06-24.md](../security/review-2026-06-24.md)), all point-in-time records preserved as written.
