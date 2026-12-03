# Essentials-only production (owner directive 2026-12-03)

three.ws has no revenue, so production is cut down to what the product needs
and moved off the old Google Cloud account. This file is the plan of record:
what stays on, what is switched off but kept, what is dropped, the cost of each
piece, and how to restore anything. Nothing here deletes code; every service
that is switched off can be brought back with one command.

Owner's words: "really all we need nowadays are making sure the site loads,
avatars load, api and x402 works, and forge. that's it."

## The goal

1. **Only these must work:** the site, avatars, the API, x402 payments, Forge.
2. **Move every three.ws resource** from the old project
   (`aerial-vehicle-466722-p5`, account nich@sperax.io, billing account
   `01B467-A61905-9A97D2`) to project `three-ws` (account nich@three.ws,
   billing account `017D74-E15D20-A83802`), as soon as possible. Only three.ws
   resources: the old project's unrelated services, Cloud SQL instance and
   load balancers are out of scope.
3. **Get the old account's three.ws spend to $0.**
4. **Everything else** is switched off at $0 (kept, restorable), swapped to a
   free service already wired in code, or dropped.

Staying on the old account's startup credits is not the plan. The owner
rejected that on 2026-12-03.

Related: [gcp-migration-manifest.md](gcp-migration-manifest.md) (the per-service
move inventory), [gcp-project-migration.md](gcp-project-migration.md) (the
cutover runbook), [forge-protected-lanes.md](forge-protected-lanes.md),
[gcp-production.md](gcp-production.md).

## Where the money went

List prices for the 30 days to 2026-11-26, from the instance-hours in the
manifest. Most of these hours were billed before the 2026-11-25 spend cut put
25 services at min 0, so they are an upper bound on what each piece costs when
it is left running.

| Piece | Hardware | 30-day cost | Plan |
| --- | --- | --- | --- |
| `model-hunyuan3d-21-rtx` | RTX PRO 6000, 20 CPU, 80 GiB | ~$2,800 | Drop |
| `model-trellis` (Forge) | L4, 8 CPU, 32 GiB, 1,033 h | ~$1,470 | Keep for Forge (see "Forge" below) |
| VM disks, workstation disks, old Redis, registry, IPs | | ~$890 | Delete after cutover (owner yes) |
| `model-rig` | L4, 4 CPU, 16 GiB, 805 h | ~$850 | Move, off |
| `model-triposg` | L4, 8 CPU, 32 GiB | ~$585 | Drop |
| `model-text2motion` | L4, 4 CPU, 16 GiB | ~$550 | Move, off |
| `model-pixal3d` | L4, 8 CPU, 32 GiB | ~$500 | Drop |
| `three-ws-api` (the site) | 2 CPU, 8 GiB, min 2 | ~$300-470 | Keep, smaller (see "The site server") |
| `granite-guardian` | L4, 8 CPU, 32 GiB | ~$450 | Move, off (dollar cap still enforced) |
| `segment-service`, `remesh-service`, `stylize-service` | 8 CPU, 16 GiB each | ~$450 each | Move, off |
| `avatar-reconstruction` | 8 CPU, 16 GiB | ~$430 | Move, off |
| `model-video2motion` | 8 CPU, 16 GiB | ~$430 | Drop |
| `rembg-service` | 4 CPU, 16 GiB | ~$280 | Move, off |
| `garment-forge` | 4 CPU, 16 GiB | ~$270 | Move, off |
| `three-ws-multiplayer` | 4 CPU, 8 GiB | ~$230 | Move, off |
| `okx-chat-bot` | 2 CPU, 4 GiB | ~$110 | Drop |
| Cloudflare | | ~$40 | Review separately |
| `pumpfun-creator-rewards`, `three-ws-x-partners` | | under $5 | Drop |
| Load balancer, Redis VM, buckets in `three-ws` | | ~$45-55 | Keep |

A large share of the GPU hours were our own traffic, not users': the seed
crons generated and rigged models every minute, and `gpu-keepwarm` held four
GPU lanes warm for 15 hours a day. Those are the first things switched off.

## Step 1: the cron profile (code, done)

`api/_lib/cron-profile.js` decides which of the 182 crons in `vercel.json` may
run. The default profile is `essentials`: only the 33 crons below run, and every
other cron answers `200 {"skipped":"cron_profile"}` without its handler being
loaded. It is enforced twice, so neither scheduler setup can bypass it:

- `server/index.mjs` mounts `cronProfileGate()` right after the cron auth gate,
  which covers the old project's one-Scheduler-job-per-cron setup and any manual
  call.
- `api/cron/scheduler-tick.js` (the single tick job in `three-ws`) drops held
  crons from the due list, so they cost nothing at all. `?dry=1` lists both the
  `due` and the `held` crons for the tick minute.
- `/api/ops/health` marks held crons `disabled: true` and never counts them as
  failing.

The essential crons:

- **Forge:** `forge-finalize`, `forge-paid-make-whole`, `forge-storage-purge`
- **x402 and payments:** `x402-settlement-reconcile`, `settlement-verify`,
  `x402-prepaid-settle`, `x402-prepaid-reconcile`, `x402-audit-drain`,
  `payment-session-sweep`, `confirm-pending-purchases`,
  `expire-pending-purchases`, `process-withdrawals`
- **Money held in escrow or already owed:** `marketplace-escrow-sweep`,
  `labor-escrow-sweep`, `human-tasks-sweep`, `irl-drops-refund`,
  `hire-blink-sweep`, `creator-payout-distribute`, `cosmetic-splits-sweep`,
  `club-payouts`, `settle-royalties`, `process-subscriptions`. Switching these
  off would strand user funds (refunds, escrow releases, creator shares), and
  each costs a database query plus the occasional transaction.
- **Avatars:** `reconstruct-sweep`
- **API:** `webhook-deliveries`
- **Hygiene, legal and safety:** `purge-deleted-accounts`,
  `cleanup-csrf-tokens`, `siwx-gc`, `db-retention`, `audit-log-cleanup`,
  `flush-usage-events`, `anon-upload-sweep`, `content-safety-sweep`,
  `uptime-check`

Held off but worth a second look: `growth-payouts` (the $THREE payouts of
the growth programs in `docs/growth-programs.md`; promised payouts wait while
it is off), `run-distribute-payments`, and the user-configured automations
(`agent-automations`, `wallet-intents`, `run-dca`), which stop silently for
the users who set them up. `avatar-thumbnail-render` is off, so new avatars
load in 3D but get no fresh preview image until it runs again.

Notable crons now held off: `forge-seed-cron`, `forge-seed-vision-cron`,
`avaturn-seed-cron` (headless Chromium in the API every minute), `gpu-keepwarm`,
`auto-rig-sweep`, the thumbnail renderers, `economy-tick` and the trading and
fan-out loops, the X and Telegram posters, the crawlers, and the payout loops
that are not user withdrawals.

Controls (Cloud Run env, applied with `--update-env-vars`, never
`--set-env-vars`):

```bash
# Turn one cron back on (comma-separated ids or paths):
gcloud run services update three-ws-api --region us-central1 --project three-ws \
  --update-env-vars CRON_EXTRA=changelog-push,economy-tick

# Restore every cron, exactly as before 2026-12-03:
gcloud run services update three-ws-api --region us-central1 --project three-ws \
  --update-env-vars CRON_PROFILE=all
```

To change the essential set permanently, edit `ESSENTIAL_CRONS` in
`api/_lib/cron-profile.js`; `tests/cron-profile.test.js` fails if an id there
names no scheduled cron or no handler.

## Step 2: the site server

`three-ws-api` costs what it does because it ran 2 copies at all times, each
with 2 CPU and 8 GiB. The 8 GiB exists for two measured reasons (see the
comment in `server/cloudbuild.yaml`): the headless-Chromium GLB renderer and the
Home lane's WebSockets. With the Avaturn seed and the thumbnail renderers held
off, Chromium only runs on a user's own render request.

1. **Now:** one warm copy instead of two (config-only, pre-approved):
   `gcloud run services update three-ws-api --region us-central1 --project three-ws --min-instances 1`.
   Request-based billing (CPU throttling on) stays, so an idle copy bills at the
   idle rate. Min 0 would save the rest but gives the first visitor after a
   quiet spell a cold start of a large container, which breaks "the site
   loads".
2. **After a week on the essentials profile:** read 7 days of p99 memory
   utilization in Cloud Monitoring. If the peak stays under 2.5 GiB, drop to
   1 CPU and 4 GiB (Cloud Run requires 2 CPU above 4 GiB, so both move
   together) by changing `--memory` and `--cpu` in `server/cloudbuild.yaml` in
   the same commit as the measurement. Never change only the live service: the
   next full deploy resets it to what `cloudbuild.yaml` says (that already
   happened once, revision 00412).

Target: about $30-80 a month instead of $300-470.

## Step 3: Forge

Forge is an essential, and the lane that serves it is the protected
self-hosted TRELLIS lane (`trellis_selfhost`, `workers/model-trellis`, 95.5%
success on 877 jobs in the 7 days to 2026-11-26). Its code, config, defaults
and position stay untouched. What changes is only the traffic we generated
ourselves:

- `forge-seed-cron` and `forge-seed-vision-cron` are off (step 1), so the lane
  runs only for real user jobs.
- `gpu-keepwarm` is off, so the GPU scales to zero between users. The cost is a
  cold start on the first job after a quiet spell.
- The per-account paid cap (`FORGE_PAID_DAILY_CAP`, default 60) stays.

Cost: GPU time only while users generate, roughly $100-400 a month at the
November traffic, instead of $1,470.

Owner decision still open: put NVIDIA's hosted TRELLIS (free, already wired in
`api/_lib/forge-tiers.js`) ahead of our own lane, which would bring Forge to
about $0 of GPU. That reorders the protected lane, so it needs the owner's yes
under the Forge rule in `CLAUDE.md`. Until then the order stays.

The `three-ws` project is on the $300 free trial, which has no GPU quota.
`model-trellis` can only move into `three-ws` once that billing account is
upgraded to a paid account. Until then the new API keeps calling the old
project's `model-trellis` URL (cross-project, which works), and that one
service is the only GPU still billing the old account.

## Step 4: services moved but switched off

Every worker image is already copied to
`us-central1-docker.pkg.dev/three-ws/workers/<service>:migrated`, and the source
for each is in `workers/<name>`. "Off" means the service is not created in
`three-ws` (or is created at min 0 and max 0 where a URL must stay stable), and
the API env var that points at it is removed so the feature reports itself
unavailable instead of calling a dead URL.

| Service | API env var | What the user sees while off |
| --- | --- | --- |
| `model-rig` | `GCP_UNIRIG_URL` | Rigging and auto-rig unavailable |
| `three-ws-multiplayer` | `MULTIPLAYER_INTERNAL_URL` | Shared rooms unavailable; single-player still works |
| `model-text2motion` | `GCP_TEXT2MOTION_URL` | Text-to-motion unavailable |
| `granite-guardian` | `GRANITE_GUARDIAN_URL` | Chat sends keep the dollar cap; the risk model verdict is skipped (`api/chat.js` governance path) |
| `segment-service`, `remesh-service`, `stylize-service` | `GCP_SEGMENT_URL`, `GCP_REMESH_URL`, `GCP_STYLIZE_URL` | Those editing tools unavailable |
| `avatar-reconstruction`, `avatar-reconstruction-rtx` | `GCP_RECONSTRUCTION_URL` | Photo-to-avatar unavailable; existing avatars load from storage |
| `rembg-service` | `GCP_REMBG_URL` | Background removal unavailable |
| `garment-forge` | `GCP_GARMENT_FORGE_URL` | Garment generation unavailable |
| `pulse`, `liquidation-collector`, `pumpfun-claims-bot` | `PULSE_URL`, `LIQUIDATION_COLLECTOR_URL` | Those feeds go quiet |

If watsonx credentials (`WATSONX_API_KEY`, `WATSONX_PROJECT_ID`) are set on the
Cloud Run service, Granite Guardian keeps working at no GPU cost through the
watsonx lane in `api/_lib/granite-guardian.js`; check with
`gcloud run services describe three-ws-api --region us-central1 --project three-ws --format=json | grep -c WATSONX`.

To bring one back: deploy it from its `workers/<name>/cloudbuild.yaml` with
`--project three-ws` (or `gcloud run deploy <service> --image
us-central1-docker.pkg.dev/three-ws/workers/<service>:migrated` with the flags
in that file), then set its env var on `three-ws-api` with `--update-env-vars`.
GPU workers need the paid billing account first.

## Step 5: dropped

Not moved, and deleted from the old project once the owner says yes:
`model-hunyuan3d-21-rtx`, `model-triposg`, `model-pixal3d`, `model-video2motion`,
`okx-chat-bot`, `pumpfun-creator-rewards`, `three-ws-x-partners` (and its
`three-ws-x-partners-daily` Scheduler job). Their source stays in the repo and
their images stay in the `three-ws` registry, so each is still restorable.

## Step 6: the old account to $0

In order. Each deletion needs the owner's yes (it is not regenerable).

1. **Cut over DNS** (Namecheap `@` and `www` A records from `136.68.246.178` to
   `136.82.11.20`), after deploying current `main` to `three-ws`. Runbook:
   [gcp-project-migration.md](gcp-project-migration.md).
2. **Pause every old Cloud Scheduler job** in the same session the `three-ws`
   tick is enabled, so no cron runs twice.
3. **Scale every old three.ws service to min 0, then delete** the dropped and
   moved ones.
4. **Delete old infrastructure:** VM and workstation disks (~$600), the old
   Redis instance and proxy (~$110), old registry images (~$87), reserved IPs
   (~$15), the old load balancer (~$18).
5. **Buckets** (~$23 a month) stay in the old project under their own names,
   because stored user links contain the bucket names. Moving one is a
   same-name swap (copy out, delete, recreate in `three-ws`, copy back) with a
   short write freeze; `three-ws-db-backups` cannot move until its 30-day
   locked retention lapses. See the manifest's bucket section.
6. **KMS keys** `wallet-backup` and `inventory-secrets` stay until every backup
   and vanity key sealed under them is re-sealed under a `three-ws` key. They
   cost cents a month.
7. **Vertex AI** calls still authenticate as
   `vercel-inference@aerial-vehicle-466722-p5` and bill the old project. With
   the seed vision gate off this is small; it moves when `three-ws` has a paid
   billing account (Vertex 403s on the trial).

End state: the old account carries only the buckets and KMS keys (about
$25 a month) until those are swapped, then $0.

## Target monthly cost in `three-ws`

- Site: ~$30-80
- Load balancer: ~$18
- Redis VM: ~$0-12
- Storage: ~$25
- Forge GPU: ~$100-400 on demand (about $0 if NVIDIA hosted leads)

About $75-135 a month plus Forge GPU time, against several thousand before.

## Status

- [x] Plan written (this file), 2026-12-03
- [x] Cron profile in code, default `essentials` (`api/_lib/cron-profile.js`)
- [ ] Deploy current `main` (with the cron profile) to the old project, so the
      cut applies before the move. Needs a fresh `gcloud auth login nich@sperax.io`
- [ ] `three-ws-api` min instances to 1 in `three-ws`
- [ ] Deploy current `main` to `three-ws`, then DNS cutover
- [ ] Old Scheduler jobs paused; old services to min 0
- [ ] Owner yes on deletions (step 5 and step 6.3-6.4)
- [ ] Owner: upgrade the `three-ws` billing account to paid (needed for any GPU
      and for Vertex, and before the trial ends)
- [ ] Owner: NVIDIA hosted TRELLIS first, yes or no
- [ ] Memory measurement after a week, then 1 CPU / 4 GiB if it fits
