# E2B for Startups credits

[![SPONSORED BY E2B FOR STARTUPS](https://img.shields.io/badge/SPONSORED%20BY-E2B%20FOR%20STARTUPS-ff3001?style=for-the-badge&labelColor=black)](https://e2b.dev/startups)

three.ws was accepted into [E2B for Startups](https://e2b.dev/startups) on 2026-12-10. The grant pays for the agent sandbox's `e2b` backend, which runs each agent program in an E2B Firecracker microVM ([docs/agent-sandbox.md](../agent-sandbox.md)). It runs alongside the Cloud Run runner and stands in for it when the runner is down.

## What we got

| Item | Detail |
| --- | --- |
| Credits | $20,000 one-time usage credit, assigned to the team ID from the application. The team ID is shown in the E2B dashboard. |
| Tier | Pro: sandbox sessions up to 24 hours, 100 concurrent sandboxes, up to 8 vCPU and 8 GiB per sandbox. All three job sizes fit (`l` is the largest). |
| Expiry | One year after redemption ([terms](https://e2b.dev/startups/terms), section 1). Unspent credit is lost. |
| Pro fee | $150 a month, drawn from the credit while it lasts. Upgrading to Pro grants no extra credit. |
| Rates | $0.000014 per vCPU-second and $0.0000045 per GiB-second of sandbox life. Disk is free ([pricing](https://e2b.dev/pricing), read 2026-12-10). |

With no payment method on file, E2B blocks the workspace once the credit runs out. The platform then falls back to the Cloud Run runner on its own: E2B refusals are pre-start failures.

## Obligations (program terms, section 6)

1. **Badge.** At least one display of the E2B badge on a relevant asset is required. It is shown in the [README](../../README.md) header, at the top of [docs/agent-sandbox.md](../agent-sandbox.md) and here. Keep at least one. Removing the last one breaks the terms, and E2B can then downgrade the plan and revoke the credit.
2. **A public post within 7 days of approval**, so by 2026-12-17. The acceptance email calls the post optional, but the terms require it. The draft is ready in [docs/partners/e2b-startups-announcement.md](../partners/e2b-startups-announcement.md). Posting is an owner action.
3. E2B may name three.ws and show its logo in its own promotion.

## What the credit may and may not pay for (section 4)

The credit is non-transferable and non-refundable. "Reselling, redistributing, or otherwise commercializing the credits or access to the E2B platform is strictly prohibited."

- **Allowed.** Our agents running their own code inside our product. The sandbox is a feature of a three.ws agent, and the per-execution metering is the same price the Cloud Run runner charges.
- **Also allowed.** CAD Forge building the programs its own writer produced for a design request. The caller gets the part's files and measurements, never the VM.
- **Not allowed.** Anything that sells raw E2B access. Never expose an endpoint, SDK or MCP tool that hands a caller an E2B sandbox, a template, a sandbox ID or our API key, or that runs another company's workload on our team.

## Turning it on (owner steps)

The backend is built and tested. These steps make it serve production:

1. Create an API key in the E2B dashboard (Keys) for the team the credit was assigned to.
2. Build the templates and prove them with a real smoke program:
   ```
   E2B_API_KEY=... npm run sandbox:e2b:template
   ```
   The script builds `three-ws-sandbox-s`, `-m` and `-l` from `workers/sandbox-runner/Dockerfile`, then runs a Python program through the real backend. The program must print, write a file that comes back, have no network and run as uid 65534.
3. Put the key on the API service, adding a single variable:
   ```
   gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
     --update-env-vars E2B_API_KEY=<key>
   ```
   Use `--update-env-vars`, never `--set-env-vars`, which replaces the whole env set. Store the key in Secret Manager and reference it with `--update-secrets` if you prefer.
4. Apply the migration `20261210210000_sandbox_e2b_backend.sql` (`npm run db:status`, then `npm run db:migrate`). It widens the backend checks so a run or an account default can be `e2b`. The deploy runbook applies pending migrations.
5. Deploy the API image carrying the backend through the deploy runbook.

6. Build the CAD Forge template and prove it with a real part:
   ```
   E2B_API_KEY=... npm run cad:e2b:template
   ```
   It builds `three-ws-cad-forge` from `workers/cad-forge/Dockerfile` and builds a plate with a hole through the real builder. The same key then serves CAD builds with no further variable. See [CAD Forge builders](../cad-forge.md#builders).

With the key set and the Cloud Run runner unconfigured or down, every cloud execution runs on E2B. With both set, `cloudrun` stays first and E2B is the failover. An owner can pick `e2b` as their default at `/settings/sandbox`.

CAD Forge follows the same rule: with the key set, a design builds on E2B whenever the cad-forge Cloud Run service is unconfigured or unreachable, and E2B is the failover once both run.

## Configuration (names only)

| Variable | Purpose |
| --- | --- |
| `E2B_API_KEY` | E2B team API key. Its presence enables the backend. |
| `SANDBOX_E2B_TEMPLATE` | Template name with `{size}` (default `three-ws-sandbox-{size}`). |
| `SANDBOX_BRIDGE_ORIGIN` | Must be a public https origin the microVM can call back to. It defaults to the app origin. |
| `CAD_FORGE_E2B`, `CAD_FORGE_E2B_TEMPLATE`, `CAD_FORGE_BUILDERS` | CAD Forge's use of the key: `CAD_FORGE_E2B=0` keeps CAD off E2B, the template defaults to `three-ws-cad-forge`, and the order defaults to `cloudrun,e2b`. |
| `E2B_CREDIT_GRANT_USD`, `E2B_CREDIT_GRANTED_AT` | Grant overrides for the burn report (defaults: 20000 and 2026-12-10). Set `E2B_CREDIT_GRANTED_AT` to the redemption date once the credit is redeemed. |
| `E2B_VCPU_SECOND_USD`, `E2B_GIB_SECOND_USD`, `E2B_PRO_MONTHLY_USD` | Rate overrides for when E2B changes its prices. |

## Watching the burn

```
npm run sandbox:e2b:usage -- --prod-env
```

The report shows executions, VM hours, program hours, estimated E2B compute and what users were charged, for 24 hours, 7 days and 30 days. It then gives spend since the grant (compute plus the Pro fee), the credit remaining and the runway at the last 30 days' rate.

- **The estimate.** It bills each microVM's whole life at its size (boot, upload, program and result read), so it slightly overstates E2B's bill.
- **CAD builds.** CAD Forge microVMs (2 vCPU, 4 GiB, one per build, killed as soon as the verdict is read) are not in this report. They carry the metadata `service: three-ws-cad-forge`, which separates them on the E2B dashboard.
- **The bill of record.** The E2B dashboard (Usage) is the source of truth. Compare the two monthly.

## Spend plan

The credit expires a year after redemption. The goal is to put it to real use for agents within that year, without wasting it.

- **Default.** E2B is the cloud backend when the Cloud Run runner is unconfigured or unavailable. This is the current state while GCP billing is closed, so E2B carries all cloud execution.
- **Once both run.** Keep `cloudrun` first and E2B as the failover. The per-run choice at `/settings/sandbox` lets owners opt into the stronger VM boundary.
- **Burn checks.** Expected burn at today's traffic is far below $20,000 a year. Re-read the runway monthly. If it shows the credit will expire mostly unused, make `e2b` the first cloud backend in `BACKEND_ORDER` so more executions use it.

Code: `api/_lib/sandbox/backends.js` (backend `e2b`), `api/_lib/cad/e2b-builder.js` and `workers/cad-forge/e2b_build.py` (CAD Forge), `scripts/build-e2b-cad-template.mjs`, `workers/sandbox-runner/exec-cli.mjs`, `scripts/build-e2b-sandbox-template.mjs`, `scripts/e2b-usage.mjs`. Tests: `tests/sandbox-e2b.test.js`, `tests/cad-e2b-builder.test.js`, `tests/sandbox-execute.test.js` (failover), `tests/e2b-usage-report.test.js`.
