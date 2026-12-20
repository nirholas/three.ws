# Production log triage

Every recurring `error`/`warning` signature that shows up in a production log
export, mapped to its **root cause**, the **exact resolution**, and **who** can
apply it. Built from the `three-ws-character-studio` export on 2026-07-03 and
re-confirmed against the `three.ws` export on 2026-07-05 (same population plus the
two storage-pressure signatures added below — still no code defects). The
signatures are unchanged after the 2026-07-07 move to Google Cloud Run; only the
places you read logs and set env vars changed (Cloud Run + Cloud Scheduler now,
per [docs/ops/gcp-production.md](gcp-production.md)).

The headline finding, so nobody re-derives it: **none of these are code
defects.** Each line is the platform's own graceful-degradation or fail-closed
machinery working correctly — a fallback firing, a circuit breaker holding, a
guard refusing to spend. They are all resolved by an **environment / billing /
activation** action on the Cloud Run service env or in an upstream dashboard, not
by a code change.
Silencing any of them in code would hide a real production signal, so don't.

Severity legend: 🔴 owner decision (money / security / billing) · 🟡 set an env
var or add quota · 🟢 self-healing, no action needed.

> **This table is now machine-checked.** `npm run triage:gcp`
> ([gcp-logs.md](gcp-logs.md)) sweeps WARNING+ logs across the whole Cloud Run
> fleet, matches them against these signatures, and emits a classified action
> plan; agents run the loop via the `/gcp-triage` skill. When you document a
> new signature here, also add it to `KNOWN_SIGNATURES` in
> [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs).
> For the whole-surface answer to "what's wrong with three.ws?", run
> `npm run triage:gcp:deep`: on top of the log sweep it probes the deployed
> version, TLS expiry, fleet revision readiness, every advertised page on the
> live site, cron drift and liveness, pending DB migrations, service-wallet
> floors, and custodial-key health, all read-only and concurrent.
> If gcloud cannot read logs (no credentials, an unwritable config directory),
> the sweep no longer exits: it reports an `investigate` finding with signature
> `log-sweep-unavailable` naming the fix, and the healthz roll-up and deep
> probes still report. A run with that finding has NOT seen the fleet's logs.

> **You no longer need a log export to see most of this.** The platform now
> self-reports internal-dependency health: **[/status](https://three.ws/status)**
> renders it with a plain-language fix for each degradation, and
> **`/api/healthz`** carries a machine-readable `subsystems` block (database, cache,
> rate limiter, Helius RPC, the whole Solana RPC lane tier (`rpc_lanes`), x402 ring,
> **x402 settlement success**, **Forge 3D generation**, **object storage**, world,
> sniper, the OKX chat bot, x402 config). The uptime cron
> ([api/cron/uptime-check.js](../../api/cron/uptime-check.js)) parks a snapshot
> each tick and re-pages a degradation that persists. Source of the roll-up:
> [api/_lib/ops/subsystem-health.js](../../api/_lib/ops/subsystem-health.js). This
> table remains the deep reference for what each state means and how to clear it.
>
> A subsystem switched off on purpose reads **`held`** ("switched off" on /status),
> keeps its last reading in `detail` and `heldStatus`, and never counts toward the
> roll-up or pages. Two sources: every cron that feeds it is held off by the cron
> profile (`mcp_probe`, `agent_index`; restore with `CRON_PROFILE=all` or
> `CRON_EXTRA`), or its name is in **`HEALTH_SWITCHED_OFF`** on `three-ws-api`
> (comma list; set 2026-12-08 to `granite_guardian,okx_chat_bot`, the services the
> essentials-only cost plan turned off). A listed subsystem that reads healthy
> keeps its real status. When a service comes back, drop its name:
> `gcloud run services update three-ws-api --region us-central1 --update-env-vars '^|^HEALTH_SWITCHED_OFF=<remaining names>'` (the `^|^` prefix lets the value carry commas).

---

## 🔴 `[ring-invariants] SPEND PATH DISABLED in x402-autonomous-loop`

```
guard env violated:
• X402_CHARITY_AUDIT_BPS = <unset> (expected 0)
• X402_FACILITATOR_URL_SOLANA / X402_SELF_FACILITATOR_ENABLED = enabled=false url=…payai… (expected self)
```

- **Source:** [api/_lib/x402/ring-allowlist.js](../../api/_lib/x402/ring-allowlist.js) `assertRingSpendInvariants`, called each tick by [api/cron/x402-autonomous-loop.js](../../api/cron/x402-autonomous-loop.js).
- **What it means:** the autonomous spend loop is *enabled* but the closed-loop
  guard env is only **half-configured** — `X402_EXTERNAL_ENABLED=false` is set
  (good), but `X402_CHARITY_AUDIT_BPS` is unset and the Solana facilitator still
  points at an external host. The loop **fails CLOSED**: no money moves. It logs
  `error` and fires one throttled critical alert per hour because a partially-off
  guard on a money path is exactly what you want screamed at you.
- **This is not a false alarm** — it accurately reports an unfinished ring
  activation. Resolve it by finishing **or** pausing, not by muting.

**Resolve — pick one (owner):**

1. **Pause cleanly until you're ready to arm the ring** (recommended if you are
   not actively activating): set `X402_AUTONOMOUS_ENABLED=false`. The loop then
   returns `skipped` with **no error and no alert** (guard check never runs).
2. **Finish arming the ring** (moves real USDC — deliberate go-live): set the
   documented safe values from [.env.example](../../.env.example) §x402-ring —
   `X402_CHARITY_AUDIT_BPS=0`, `X402_SELF_FACILITATOR_ENABLED=true`, and either
   unset `X402_FACILITATOR_URL_SOLANA` or point it at
   `https://three.ws/api/x402-facilitator`. Acceptance criteria: the guard env
   set is complete and the coverage sweep settles every catalog entry.

---

## 🔴 `[world-health] world is UNPROTECTED — ADMIN_CODE is not set`

- **Source:** [api/cron/world-health.js](../../api/cron/world-health.js).
- **What it means:** the `world.three.ws` Cloud Run service is serving without
  `ADMIN_CODE`, so every visitor has build rights. Logged as `warning`.
- **Resolve (owner):** set `ADMIN_CODE` on the world service and re-run
  `deploy/world/apply-hardening.sh`. It's a security credential the owner must
  choose and store — not something to auto-generate here.

---

## 🔴 `The request signature we calculated does not match the signature you provided` (r2-credential)

**Signature.** Any of: a 502 from `POST /api/forge` or `/api/gpt-forge` carrying that
sentence, `[cdn-object] signed read failed, serving public bucket domain`,
`[avatars/glb] signed read failed, streaming public bucket domain`, `[forge] object
storage rejected the generation`, `[register/prep] object storage rejected the
manifest`, or `object_storage: down` in `/api/healthz`.

The request-log-only form is `HTTP 503 POST /api/forge-upload`. The monitor
classifies that as `r2-upload-unavailable` (owner) because the route has only
two 503 outcomes: storage is absent, or its signing credential is rejected.
Confirm which one from `healthz.object_storage`; do not spend a code-debugging
cycle on a deliberately honest storage preflight response.

The deep monitor runs its log, HTTP/TLS, fleet, page, cron, database and wallet
probes concurrently. Keep child processes asynchronous: a synchronous Cloud
SDK read blocks the Node event loop and turns healthy network probes into a
cluster of false timeouts. Cloud SDK inventory calls also get a three-minute
ceiling because concurrent credential/config reads may serialize.

**What it is.** Cloudflare R2 is refusing our signed requests, and the SECRET is
wrong. Every signed operation fails at once, read and write.

A REVOKED or deleted access key id is a different fault with the same blast radius,
and it does not say `InvalidAccessKeyId`: R2 answers a bare `Unauthorized` (measured
2026-09-08 against an unknown key id). Read the code off the error, not the sentence.
`isStorageInfrastructureError` matches both shapes, so the failovers below fire either
way; before 2026-09-08 it matched only the rotated-secret shape and a revoked key
reached every caller as `502 upstream_error` instead.

**Blast radius.** Re-probed live on 2026-09-07 15:44-16:05 UTC, because the lanes do
NOT all fail the same way and treating them as one outage sends you after the wrong
thing:

- **text→3D is dead.** `POST /api/forge {"prompt":...}` answers `502
  generation_failed` and surfaces R2's `SignatureDoesNotMatch` sentence verbatim to
  the caller. The reference image cannot be parked, so the run dies before it starts.
  Same on the ChatGPT surfaces (they share the bucket, not the endpoint).
- **image→3D from a pasted URL still works, non-durably.** It reaches `status:"done"`
  with a real GLB on the GCS raw-mesh bucket (`storage.googleapis.com/
  three-ws-avatar-reconstructions/`, verified 200 `model/gltf-binary`), because that
  hop never touches R2. But `materializeCreation` cannot copy it, so the reply carries
  `durable:false`: no R2 copy, no DB creation row, no gallery entry, and the mesh is
  only as long-lived as the raw bucket. This is the workaround to give users.
- **Uploads cannot land**, which is what users actually report. The R2 CORS preflight
  passes, then the browser's `PUT` answers `403 SignatureDoesNotMatch` with NO
  `Access-Control-Allow-Origin` on the 403 itself, so the browser hides the status and
  `fetch` throws with nothing to read. Until 2026-09-08 `POST /api/forge-upload`
  presigned fine (200) regardless, so `/forge` could only say **"Network error during
  upload"** and a user had no way to tell our outage from their own signal. The route
  now asks `objectStorageUsable()` (`api/_lib/r2.js`) whether the bucket will accept an
  upload before it mints a URL, and answers `503 storage_unavailable` when it will not,
  which the page renders as "Uploads are down right now. Try again shortly."
  `api/print/upload.js` does the same. Treat **either** phrase in a user report as this
  outage until proven otherwise: the old one means the fix is not deployed yet.
- **Every avatar on the site disappears for signed-in users**, which is the widest
  symptom and the one an anonymous check cannot see. `GET /api/avatars/:id/glb` 502s,
  so the avatar widget that rides along on nearly every page swaps the user's model for
  the `robot` placeholder and logs `[walk] avatar "<id>" failed to load`. The
  authenticated page sweep (`npm run audit:web:login`, then `npm run audit:web`) found
  this on 2026-09-08 as a confirmed error on page after page; it was the only real
  error class in that sweep. That route now streams the public bucket domain through
  itself rather than redirecting, because it exists precisely to add the wildcard CORS
  header that the public r2.dev domain does not send, so a 302 there would turn the 502
  into a CORS failure for the embed SDK and every cross-origin `GLTFLoader`.
- **Agent registration** cannot store its manifest. **`/cdn/*`** cannot read an object
  and answers `502 upstream_error` until the public-bucket fallback (`36b67b8a8`,
  `99c521446`, `2ab1cb56a`) is actually deployed; those commits sat on `main` unshipped
  while production ran `8770c06c2`.

**First seen 2026-09-07**, ~00:19 UTC: generation stopped dead for nearly five hours
and was reported by users in Telegram, not by us, because nothing here had a signal
for it. Two gaps were closed in the same change and both are worth knowing about:
`forge_generation` read `ok, 89% success` throughout (its ledger only contains
generations that got far enough to write a row, so a total stop looked like a quiet
hour), and `isStorageInfrastructureError` matched only the compact
`SignatureDoesNotMatch` code, which appears in `err.name` and never in the sentence
above. `object_storage` now probes the credential directly and the forge sensor now
reports a stall.

**Resolution (owner).** Re-set the secret on the Cloud Run service:

```bash
gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars S3_SECRET_ACCESS_KEY=<secret>   # or --update-secrets for a Secret Manager ref
```

Two traps that produce this exact error and look like a correct value:
- On R2 the **Secret Access Key is the SHA-256 digest of the API token**, not the
  token value. Pasting the token itself signs into `SignatureDoesNotMatch`.
- A **trailing newline** in the stored secret fails identically. `env.js` trims
  credential-class values now, so a padded value can only bite a consumer that
  reads `process.env` directly.

Verify with `curl -s https://three.ws/api/healthz | jq '.subsystems.subsystems[]
| select(.name=="object_storage")'`, then one `POST /api/forge {"prompt":"cube"}`.

**The GCS failover (since 2026-11-15) keeps generation alive meanwhile.** With
`STORAGE_FALLBACK_BUCKET` set on the service (production: the private bucket
`three-ws-storage-fallback`, us-central1), every `api/_lib/r2.js` helper diverts a write
R2 refuses for an infrastructure reason into that bucket under the same key, and every
read helper plus `/cdn/<key>` looks there when R2 cannot answer or lacks the key
(`api/_lib/storage-fallback.js`). URLs already handed out keep resolving. Added after
2026-11-14 ~17:23 UTC, when Cloudflare stopped accepting every R2 credential we hold
(both key pairs and the Cloudflare API token, a bare `401 Unauthorized`) and Forge fell
from ~300-550 successes a day to 1 of 44, because every finished GLB died in
`materializeCreation`.

- **Browser uploads divert too (since 2026-11-25).** `presignUpload()` signs a GCS V4
  PUT for the same key while R2 rejects the credential, and `objectStorageUsable()`
  reports `{ ok: true, diverted: true }`, so `/api/forge-upload`, `/api/scene-upload`,
  `/api/print/upload` and every other presign endpoint keep working. The bucket's PUT
  CORS rule is in [`deploy/storage-fallback/`](../../deploy/storage-fallback/README.md);
  a browser upload that dies as a network error with no status means that rule is missing.
- **Reads of pre-outage objects copy themselves over (since 2026-11-25).** An object
  written before R2 started refusing us exists in R2 only, so `/cdn/<key>`, `/cdn/_v/`
  and `/api/avatars/:id/glb` can serve it solely from the rate-limited r2.dev public
  domain (5000+ reads a day, about 20 of them timing out at 20s as a 502). The first
  public-domain read of a complete, uncompressed object up to 64 MB now also writes it
  into the fallback bucket under the same key (`mirrorWhileServing` in
  `api/_lib/storage-fallback.js`, custom metadata `mirrored-from: r2-public-domain`), so
  every later read is the in-region GCS rung. The response holds its final end up to 5s
  for the copy to commit, because Cloud Run throttles CPU once a response finishes. A
  failed copy logs `[storage-fallback] mirror of <key> into the fallback bucket failed`
  and the reader is still served in full. The backfill skips these copies (R2 holds the
  same size) and `--delete-after` clears them.
- **What still fails:** the routes that call `r2.send` directly (agent
  token/register/onchain, erc8004 metadata writes, capture multipart uploads) rather
  than the helpers.
- **What the monitor shows:** `object_storage: degraded` with `writes and reads are
  diverted to the GCS fallback bucket` instead of `down`, and `[storage-fallback] <op>
  <key> served by GCS fallback` warnings (one per key per instance). `down` with `the
  GCS fallback ... failed too` means the bucket or its IAM is broken: both the runtime
  SA `three-ws@` and the key-file SA `vercel-inference@` (it is what
  `GCP_SERVICE_ACCOUNT_JSON` signs as) need `roles/storage.objectAdmin` on it.
- **After the credential is fixed:** drain the bucket back into R2, then confirm it is
  empty:
  ```bash
  node --env-file=.env.local scripts/storage-fallback-backfill.mjs --dry-run
  node --env-file=.env.local scripts/storage-fallback-backfill.mjs --delete-after
  gcloud storage ls gs://three-ws-storage-fallback --recursive | head
  ```
  The script refuses to start while R2 still rejects the credential. It skips a key
  when R2 holds the same bytes (size and MD5) or wrote its copy after the GCS one:
  once R2 answers, every write lands there and reads prefer it, so the outage-era GCS
  copy is the stale one and copying it back would roll the object back. It deletes a
  GCS copy only after R2 verifies the bytes or proves its own copy newer. It works on
  32 objects at a time (`--concurrency=N`) and prints a `[progress]` tally to stderr
  every 1,000. Reads keep falling back for anything not yet moved, so a partial run is
  safe. Do not run it while another job is rewriting the same keys in R2 (the PQ
  co-sign backfill, for one): a key rewritten between the drain's HEAD and its PUT
  would still be overwritten.

  The `.env.local` credentials may lag production. To drain with the service's own,
  export them first: `export S3_SECRET_ACCESS_KEY="$(node scripts/read-service-env.mjs
  '^S3_SECRET_ACCESS_KEY$' --raw)"`, and the same for `S3_ENDPOINT`, `S3_BUCKET`,
  `S3_PUBLIC_DOMAIN`, `S3_ACCESS_KEY_ID` and `STORAGE_FALLBACK_BUCKET`.

**Restored 2026-12-09.** The pair stored as Secret Manager `cloudflare-r2-access-key-id`
/ `cloudflare-r2-secret-access-key` still signed. It was copied into the service's own
secret (`s3-secret-access-key` version 5, plus the `S3_ACCESS_KEY_ID` literal), because
the runtime SA holds no access on the `cloudflare-r2-*` secrets. Revision
three-ws-api-00586 reports `object_storage: ok`. At that point the fallback bucket held
217,613 objects, most of them `mirrored-from: r2-public-domain` copies that R2 already
holds.

**Drained 2026-12-09**, after the PQ back-fill had finished rewriting provenance into R2.
The copy pass (`--concurrency=64`) copied 2,792 objects R2 lacked or held older, left
alone 2,369 that the dry run had flagged because R2 had since received a newer write
(the back-fill's co-signed provenance among them), and failed none.
The `--delete-after` pass then removed 217,593 GCS copies; 20 deletes got a transient
GCS 5xx and a rerun cleared the rest. `gs://three-ws-storage-fallback` is empty, and
drained keys serve 200 from the R2 public domain.

The public bucket domain remains the last rung for an object no other store holds yet.
It is rate-limited, and it does not help when Cloudflare's whole account is refusing us.

---

## 🔴 `[text-to-image] replicate billing/credit failure: insufficient credit`

- **Source:** the forge text→image lane.
- **What it means:** the Replicate account is out of credit. The forge already
  **degrades to the free NVIDIA NIM lane** (see the `[forge] paid … lane
  unavailable; degrading to free NVIDIA NIM` line), so image generation keeps
  working at lower fidelity.
- **Resolve (owner):** add credit at `replicate.com/account/billing`. No code
  change — the fallback is already correct.

---

## 🔴 502 wave on `/api/x402/*` from `threews-x402-autonomous/1.0` (ring-duplicate-signature)

```
HTTP 502 POST /api/x402/<any endpoint>   ua: threews-x402-autonomous/1.0   (~334/day since 2026-07-09)
```

- **Source:** the x402 autonomous ring paying its own endpoints; the settle
  step fails, so the paid handler returns 502 with a settle_failed body. No
  app-level ERROR accompanies it (the handler responds, nothing crashes).
- **Root cause (diagnosed 2026-07-17):** same-priced ring payments created in
  the same tick share a blockhash and compile to byte-identical Solana
  transactions, hence the same signature. Only the first lands; the rest die
  at preflight as already-processed, surfaced by the RPC as a bare
  "Transaction simulation failed" with empty logs.
- **Triage tip:** settle_failed with empty simulation logs plus interleaved
  on-chain successes means duplicate signature, not RPC or blockhash trouble.
- **Fixed and deployed (2026-07-17):** commit `93430b4fb` adds an auto-nonce to
  `payX402` so every payment is byte-unique, and reports a precise
  `broadcast_failed:already_processed` reason via a `getSignatureStatuses`
  probe. The wave stopped on the revision carrying the fix, so the dedicated
  monitor signature (`ring-duplicate-signature-502`) has been retired from
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs); ring self-pay 5xx
  now classifies under `x402-wallets-dry-5xx` (next section), which is a
  funding shape, not this bug.
- **If this exact shape recurs** (settle_failed, empty simulation logs,
  interleaved on-chain successes) on a revision carrying `93430b4fb`, treat it
  as a regression and re-investigate the payment builder; do not fund wallets
  for it, and do not let the wallets-dry classification mask it.
- **Now watched continuously:** this wave went undetected for eight days
  because every sensor read "ring armed / discovery up" while a third of
  settles silently failed. The **x402 settlement success** subsystem
  ([api/_lib/ops/x402-settle-health.js](../../api/_lib/ops/x402-settle-health.js))
  closes that blind spot: it reads the ring's own `x402_autonomous_log`
  outcomes over a 3h window and reports the settle SUCCESS RATE, counting only
  payment-rail faults (5xx / 402 / RPC / broadcast / confirm) and excluding
  caller errors (http_400/404/405/409), benign guards (cap, low USDC), and
  downstream notes. It rolls into `/api/healthz`, `/status`, and the
  uptime-cron escalation (pages on first sight, re-pages hourly, clears on
  recovery). States: `ok` ≥ 90% settle rate, `degraded` 50–90%, `down` < 50%,
  `unknown` below 20 settle attempts in-window (a quiet ring is not a fault).
  A NEW settle-fault reason is caught automatically; a new *benign* reason that
  shows up as a fault is the one thing to teach it — add the token to the
  fault/exclusion rules in that module, the same learn-once loop as
  `KNOWN_SIGNATURES` here.

---

## 🔴 5xx storm on paid x402 routes from platform agent traffic (x402-wallets-dry)

```
HTTP 502/503 GET|POST /api/x402/*, /api/mcp   ua: threews-x402-autonomous/1.0 or threews-x402-seed/1.0
```

- **Source:** the platform's own agent economy (ring, seeders, autonomous
  buyers) paying its own endpoints while something in the settle path fails.
- **Three distinct causes look identical in the HTTP logs (2026-07-28: all
  three fired in one window). Diagnose from app logs before acting:**
  1. `npm run logs -- -s three-ws-api --app --grep "fee_wallet_below_floor" --since 1h`
     hits = the sponsor fee wallet drifted under
     `X402_SPONSOR_SOL_FLOOR_LAMPORTS`. Self-heal territory: run
     `POST /api/cron/treasury-topup`; its `reclaimIdleAgentSol` leg refunds the
     fee wallet from idle agent SOL (commit `d6a7bf2a4`). No owner money needed
     unless every reclaim source reports `at_or_below_floor` **and the run reports
     `skipped_floor_held_sol` 0**. A floor skip carries its numbers
     (`at_or_below_floor:<held><<keep>`), so a non-zero held total means the SOL is
     sitting on a platform wallet behind a configured floor, not that the fleet is
     empty; review that wallet's `minSol` before asking for capital. A
     `below_min_sweep:<excess><<min>` skip is a wallet above its keep line whose
     excess is under `ECONOMY_SWEEPBACK_MIN_SOL` (default 0.01 SOL): dust the
     sweep declines to move, released by that minimum rather than by a floor. See
     [economy-master.md](../economy-master.md) "A floor skip says whether the
     wallet is empty or fenced".
  2. `--grep "data_unavailable"` hits = paid endpoints refunding honestly (no
     charge) because no market source could answer. Since 2026-07-28
     crypto-intel prices bonding-curve pump.fun mints from the pump.fun feed
     (the sniper-intel pipeline passes `mint`), so a recurrence at volume means
     a data-source outage, not wallets.
  3. `--grep "broadcast_failed"` hits = a settle transaction failed simulation;
     the reason now keeps the simulation-log tail (the actual cause).
     `insufficient funds` on the token transfer = the ring payer's USDC float
     dipped below per-tick volume; `POST /api/cron/economy-rebalance` restores
     it (expect `results[].status: "swapped"`).
- **Symptom map:** `502` = fee wallet below its SOL floor or settle broadcast
  failed; `503` = the payer's self-pay refused or a data_unavailable refund;
  `402` from a ring agent = its buyer wallet is out of USDC.
- **The quiet variant: no storm at all, just a settle-rate collapse
  (`no_solana_accept`).** Observed 2026-07-29 16:00 UTC. The sponsor drifts
  under its floor and
  [buildRequirements()](../../api/_lib/x402-paid-endpoint.js) WITHDRAWS the
  Solana accept from every 402 challenge (`sponsorKnownBelowFloor()`), so the
  ring, which is Solana-only, never gets to attempt a payment. There is no 5xx
  storm to grep, because nothing is being rejected. The fingerprint is:
  settlements collapse (that hour: 735/h to 13/h) while rail faults stay at
  their normal level (~100/h all day), and `no_solana_accept` in
  `x402_autonomous_log` goes from exactly 0 to 300-400/h. Confirm the mechanism
  from outside the box, no logs needed:
  `curl -s https://three.ws/api/x402/three-intel | jq '.accepts[].network'`.
  Only `eip155:8453` back, no `solana:mainnet`, means the accept is withdrawn.
  Fix is the same free self-heal as cause 1 above (`treasury-topup`). Since
  2026-07-30 healthz reports this itself: `x402_settle.metrics.cause` is
  `sponsor_floor` (vs `fee_governor` when the wallet fee governor is pacing the
  window, or `rail` for real payment-rail faults) and `detail` names the
  withdrawal, so the sensor no longer points at the facilitator for a funding
  problem.
- **The third variant, and the one that reads as the quiet variant but is not:
  the accept is still advertised and every settle is REFUSED at the floor.**
  Measured 2026-09-09. `cause` is `sponsor_floor` here too and the fix is the
  same wallet, but the evidence lives in the opposite place, so check
  `metrics.mechanism` before you follow either hint:

  | `metrics.mechanism` | What is happening | Where the proof is |
  |---|---|---|
  | `accept_withdrawn` | `sponsorKnownBelowFloor()` dropped the Solana accept, so no payment is ever attempted | the 402 challenge (`/api/x402/three-intel`), NOT the facilitator: it never saw these calls |
  | `settle_refused` | the accept is on every challenge, buyers sign real payments, our facilitator turns each away at the floor gate | the facilitator's reject book: `fee_wallet_below_floor:<held><<floor>` names the wallet and both numbers |
  | `paced` | the wallet fee governor spent today's budget on purpose | `GET /api/x402/runway-lab` |
  | `gate_bypass` | a caller outside the ring signs and verifies payments the governor then refuses at settle, without asking the admission gate first (`metrics.gateBypass` counts them) | `x402_self_facilitator_log`: group the window's `verify` rows by `payer` and `amount_atomic`, then match the request logs by user agent |
  | `rail` | genuine payment-rail faults | the settle logs, per the greps above |

  `gate_bypass` was production on 2026-09-29, invisible under `x402_settle: ok, 97%`:
  43,848 of 46,375 facilitator settle attempts in 24h were `fee_runway_exhausted`,
  and 95% of them were the x402 seed cron (`threews-x402-seed/1.0`, 60 sponsor-mode
  $0.001 tips every two minutes against a budget that funded about one). The fix is
  in the caller, not the budget: funding the fee wallet only moves the line such a
  caller runs into.

  Two things the sensor deliberately does not count. Rows from pipelines that never
  pay (`UNPAID_PROBE_PIPELINES` in `api/_lib/ops/x402-settle-health.js`, today the
  external uptime monitor `reliability`) are dropped before the rate is taken: an
  unpaid HEAD probe timing out on a slow third-party host is not our rail. And an
  `http_502` cluster whose facilitator rows read `signature_already_settled` with
  a matching `ok` row for the same `tx_sig` seconds earlier is a nonce collision
  (two same-amount payments built against one blockhash), not the chain: see
  "Every payment picks its own nonce" in `docs/x402-ring-economy.md`.

  On 2026-09-09 production was `settle_refused` verbatim: **0** `no_solana_accept`,
  164 `fee_wallet_below_floor:1167627<2000000`, and 126 `http_402` recorded by the
  ring on the paid replay (a 402 there means the payment we built was rejected,
  which is why the reject book and not the challenge is the place to look). Before
  the split, that window printed `Solana accept withdrawn (0 no_solana_accept …)`,
  a clause contradicting its own counter, and told the reader not to start at the
  facilitator.
- **The loud variant: a rail-shaped storm that is really a dry sponsor
  (`InsufficientFundsForRent`).** Observed 2026-08-28. This is the quiet
  variant's opposite and it is easy to misread, because every symptom points at
  the rail. The sponsor held 0.000899107 SOL against the 0.02 SOL floor, which
  is 0.0000082 SOL of spendable headroom, less than two transaction fees, so
  every transaction it fee-paid failed at simulation:
  `sponsor_fee_unfunded:<sponsor pubkey>` on the verify path (spelled
  `simulation_failed:{"InsufficientFundsForRent":{"account_index":0}}` before
  2026-09-09, see below) and `sweep_broadcast_failed:Simulation failed ...
  account (0) with insufficient funds for rent` on the sweep path. **Account
  index 0 of a compiled Solana message is the fee payer**, so that error is
  never about the buyer's USDC: it is the sponsor being too poor to sign.

  Since 2026-09-09 the verify path gives that verdict its own reason class, so
  you can read it straight off `/api/healthz`
  (`x402.self_facilitator.verify.reject_reasons`, which groups on the token
  before the first `:`):

  | Class | Who is out of SOL | What to do |
  |---|---|---|
  | `sponsor_fee_unfunded` | our sponsor (`X402_FEE_PAYER_SOLANA`) | fund it; this is the platform's problem |
  | `payer_fee_unfunded` | the buyer's own wallet in a self-pay settle | nothing; not ours to fund |
  | `simulation_failed` | neither: some other revert | read the suffix, it carries the raw error |

  Under the old single `simulation_failed` spelling those three shared one
  bucket, and because `isRailFault()` matches `/simulation/` the platform's own
  dry sponsor was also counted as a payment-rail fault. Measured on 2026-09-09,
  that bucket sat at the top of the verify book with 1,438 rejects in 24 hours
  and every row was the sponsor.

  Why the quiet variant's guard did not catch it: `sponsorKnownBelowFloor()` was
  only ever written by `getBalance`, and all four paid Solana RPC lanes were over
  quota in the same window. `refreshSponsorFloorState()` fails open on an RPC
  error by design, so the guard never learned the sponsor was dry and the ring
  spent three hours attempting payments that could not settle: 95 attempts, 0
  settled. Since 2026-08-28 the settle path reads the verdict off the failure
  itself (`noteSponsorRentFailure()` in
  [self-facilitator.js](../../api/_lib/x402/self-facilitator.js)), which costs no
  RPC call and works precisely when the RPC is too degraded to answer one, and
  the sensor counts a fee-payer rent failure as a floor signal rather than a rail
  fault. Before that fix healthz reported `cause: rail` and its hint sent the
  reader to duplicate signatures and RPC preflight.

  **Confirm in one command, no logs needed:**
  `curl -s https://api.mainnet-beta.solana.com -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getBalance","params":["WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW"]}'`
  Under 20,000,000 lamports is below the floor; under ~900,000 the wallet cannot
  pay a single fee. Fix is the owner top-up below.
- **Not a code bug.** The economy-rebalance keypair crash (assigned
  `loadSignerKeypair`'s wrapper to `keypair`, read `.publicKey` of undefined)
  is fixed and live in commit `bb02839f9`. When
  `POST /api/cron/economy-rebalance` (Bearer `CRON_SECRET`) answers
  `skipped: insufficient_sol_surplus`, the wallets genuinely hold nothing to
  swap; at the 94-calls/min ring shape the burn is ~1-1.4 SOL/day.
- **Resolve (owner, money — only after all three greps above are exhausted):**
  send SOL (or USDC) to the economy master
  `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`. The treasury-topup cron
  distributes to the engines within minutes and economy-rebalance restores the
  payer's USDC float. Recovery is visible as: rebalance returns
  `results[].status: "swapped"`, healthz `x402_settle` back to `ok`, the 5xx
  storm stops.
- **Alternative to daily funding:** throttle the ring to funded runway
  (`X402_RING_TICK_CONCURRENCY`, cadence and cap knobs on the Cloud Run
  service) so burn matches what the owner wants to spend.
- **Monitor signature:** `x402-wallets-dry-5xx` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.
  It matches **any** `threews-*` user agent, because the ring calls its own paid
  routes under several: `threews-x402-autonomous/1.0`, `threews-x402-seed`,
  `threews-ring-agent/<persona>` (persona agents), `threews-x402-wallet-monitor`
  and `threews-x402-thumbnail-regen`. Matching only the first two used to leak
  the rest into `investigate` on every sweep with the same root cause.
- **NOT this class: `fee_runway_exhausted`.** A settle refused with
  `fee_runway_exhausted:<spent>+<next>><budget>` is the **wallet fee governor**
  pacing a platform wallet's daily fee burn to its funded runway — a designed
  throttle, not an outage, and no action is required. Volume resumes at UTC
  midnight or immediately when the wallet is topped up (the budget scales with
  live balance). See docs/x402-ring-economy.md "The wallet fee governor". Only
  `fee_wallet_below_floor` and `insufficient_sol_surplus` mean the wallets are
  actually dry.

  **Measured example, 2026-11-05 (6h window).** The triage flagged /api/x402-pay (12), /api/x402/forge (3) and one each on dance-tip, club-cover, crypto-intel, ring-settle and pump-agent-audit. `x402_self_facilitator_log` for the window showed 1,119 settles ok against 55 `fee_runway_exhausted` and 13 `broadcast_failed`; `x402_autonomous_log` failures were dominated by `fee_runway_exhausted` skips. So the 503s were the fee governor pacing (designed throttle) and the 502s were `broadcast_failed` while every paid Solana RPC lane was cooling (class 5 in the x402-economy-triage failure map). Wallets were not dry; no funding was needed. Read the reason split with a `GROUP BY split_part(reject_reason, ':', 1)` over the window before touching money.

  **It answers 503 `settlement_unavailable`, not 502.** Until 2026-08-06 this
  refusal was the one deliberate throttle the settle path's retryable branch
  missed, so it went out as `502 settle_failed` and read as an outage to every
  buyer, trust monitor and internal pipeline: 15,619 of the autonomous loop's
  20,030 `http_502` rows in the preceding 48 hours were this one reason. A
  `502 settle_failed` cluster is therefore now genuinely unexplained and worth
  investigating; a `503 settlement_unavailable` cluster is the governor or the
  sponsor floor, and the reason token tells you which. The autonomous loop also
  checks fee admission before it pays now, so a paced wallet shows up as
  `fee_runway_exhausted` skips in `x402_autonomous_log` rather than as failed
  paid calls.

  **The sensor reads through the status codes now.** `x402_autonomous_log` is
  reason-blind for refusals that arrive over HTTP (the row says `http_503` or,
  pre-2026-08-06, `http_502`; the reason lives only in
  `x402_self_facilitator_log.reject_reason`). Since 2026-08-07 the healthz
  `x402_settle` sensor reconciles those status-only 5xx rows against the
  facilitator book for the same window, re-attributing them to `fee_governor` /
  `sponsor_floor` before it computes the rate. So `metrics.cause` is trustworthy
  even for governed refusals recorded as bare 5xx, the settle rate judges the
  rail alone, and a `cause: "rail"` verdict now genuinely means the rail. (The
  2026-08-05 storm read `down`/`rail` at settle 26.1% under exactly this
  blindness; the same data now reads as governor pacing with a healthy rail.)

---

## 🔴 HTTP 503 on cryptocurrency.cv AI routes: `ccv-ai-providers-unavailable` / `ccv-ai-providers-unavailable-503`

```
HTTP 503 GET https://cryptocurrency.cv/api/narratives
AI provider groq unavailable (AIRateLimitError), trying next provider... rate-limited / out of quota (429)
AI provider gemini unavailable (AIAuthError) ... [403 Forbidden] Lightning dunning decision is deny for project: projects/93741856042
```

- **Service:** `cryptocurrency-cv` (serves https://cryptocurrency.cv). Source
  lives in its own repository, `nirholas/cryptocurrency.cv`, not in this one.
  Its AI routes walk one provider chain in `src/lib/ai-provider.ts`.
- **Root cause (2026-10-08 sweep): every provider is out at once, and each for
  a billing reason, not a code one.**
  - Groq: the free tier's 200k tokens/day budget is spent. Before the
    2026-10-08 fix, `/api/sentiment` re-ran a ~7k-token prompt on every poll, so
    one client polling a single asset (91 calls in 6h) spent the day's budget by
    itself.
  - Gemini and Vertex: refused with `Lightning dunning decision is deny`, a
    billing hold on project `aerial-vehicle-466722-p5` (number 93741856042). It
    reads like an IAM error and is not one; no key or role change clears it.
  - OpenRouter: both `OPENROUTER_FALLBACK_KEYS` belong to one account whose
    usage exceeds its credits. Revisions built before 2026-09-30 never even
    read that variable.
- **What users see after the 2026-10-08 fixes:** `/api/sentiment` answers 200
  from a keyword reading of the headlines (`meta.method: "keyword"`,
  `meta.degraded: true`), `/api/narratives` serves its last good analysis for
  up to an hour, and every AI route caches one analysis for five minutes, so a
  poller no longer drains the provider. A 503 now only appears on an AI route
  with nothing cached, carries `Retry-After`, and no longer echoes the
  provider's raw error (which used to include the Groq organization id).
- **Resolve (owner, billing): restore any ONE provider.** The chain recovers on
  the next request with no redeploy. Cheapest first: clear the GCP billing hold
  on `aerial-vehicle-466722-p5` (restores Gemini and Vertex, and with them the
  okx-chat-bot's Vertex lane), top up the OpenRouter account, or move
  `GROQ_API_KEY` to a paid Groq tier.
- **Confirm:** `curl -s https://cryptocurrency.cv/api/narratives` returns
  narratives, and `curl -s 'https://cryptocurrency.cv/api/sentiment' | jq .meta.method`
  prints `"ai"`.
- **Monitor signatures:** `ccv-ai-providers-unavailable` (app log) and
  `ccv-ai-providers-unavailable-503` (request log) in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), both classified `owner`.

---

## 🟡 HTTP 502 on `/api/coin/*` — `coingecko-quota-exhausted-502`

```
HTTP 502 GET /api/coin/detail?id=<coin-id>
body: {"error":"upstream_error","error_description":"coin data is unavailable right now — retry shortly"}
```

- **Source:** [api/_lib/coingecko.js](../../api/_lib/coingecko.js) `geckoFetch()`
  exhausted every rung — live fetch, in-memory stale buffer (30 min) and the
  durable Upstash last-good copy (6 h) — so the handler surfaced its 502.
- **What it usually means: the demo KEY, not the upstream.** CoinGecko's demo
  tier caps at **10,000 calls per month**. Once the cap is hit, every request
  carrying `COINGECKO_API_KEY` gets a 429 (`error_code: 10006`) for the rest of
  the billing period — while the *identical request without the key* is still
  answered by the keyless public tier. An exhausted key is therefore strictly
  worse than no key. On **2026-07-28** it took `/api/coin/detail`, `/tickers`
  and `/exchange` to a hard 502 for hours; the pages that survived only did so
  off their durable last-good copies.
- **Confirm in one call** (`$KEY` from the Cloud Run env):

  ```sh
  curl -s -H "x-cg-demo-api-key: $KEY" https://api.coingecko.com/api/v3/key
  # {"status":{"error_code":10006,"error_message":"You've reached 10,000 calls limit. …"}}
  ```

- **Self-healing since 2026-07-28.** `geckoFetch` now treats the key as a
  resource that can go bad: a keyed 401/403/429 benches the key for 15 minutes
  and immediately retries the same URL keyless, and `geckoHeaders()` (shared
  with [api/\_lib/market-fallbacks.js](../../api/_lib/market-fallbacks.js)) stops
  attaching a benched key at all. A monthly quota reset or a key upgrade
  recovers on its own with no redeploy. Pinned by
  [tests/coingecko-key-health.test.js](../../tests/coingecko-key-health.test.js).
- **Resolve:** a *lingering* 502 after that means the keyless tier is throttled
  too (Cloud Run egress IPs are shared and CoinGecko rate-limits per IP). Stop
  paying the wasted round trip, config-only and pre-approved:

  ```sh
  gcloud run services update three-ws-api --region us-central1 \
    --remove-env-vars COINGECKO_API_KEY
  ```

  Then tell the owner the key needs a paid tier (or to wait for the monthly
  reset). Re-add with `--update-env-vars COINGECKO_API_KEY=<key>` once renewed.
- **Coin pages keep rendering while CoinGecko is throttled.** `/api/coin/detail`
  falls back to CoinPaprika, then to CoinMarketCap
  ([api/\_lib/coin-fallbacks.js](../../api/_lib/coin-fallbacks.js)
  `fetchCmcCoinDetail`). The log line names the rung that answered:
  `served from coinpaprika` or `served from coinmarketcap`. A 502 that persists
  through both means the coin is unknown to DefiLlama (no price to prove the CMC
  match), CMC does not list it, the day's 400-credit CMC budget is spent, or CMC
  is benched after a 429 (`[cmc] 429 limit rejection; benched until ...`).
  Credit use: `curl -s -H "X-CMC_PRO_API_KEY: $KEY" https://pro-api.coinmarketcap.com/v1/key/info`.
- **Monitor signature:** `coingecko-quota-exhausted-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `env-action`.

---

## 🟡 HTTP 502 on `/api/pump/price-history`: `pump-price-history-upstreams-502`

```
HTTP 502 GET /api/pump/price-history?mint=<mint>&interval=15m&from=<unix>&to=<unix>
body: {"error":"upstream_error","error_description":"Price history is unavailable for this coin right now"}
```

- **Source:** [api/pump/price-history.js](../../api/pump/price-history.js)
  walked every rung (Birdeye via [api/_lib/birdeye.js](../../api/_lib/birdeye.js),
  GeckoTerminal, pump.fun candles) and held no last-good candles for the mint
  and interval.
- **Not this:** a coin with no market anywhere. Until 2026-10-08 such a coin
  could 502 here: the Birdeye rung's GeckoTerminal fallback had already been
  told "no pools", then the handler re-asked the identical URL, drew a 429 on
  the shared egress and read the throttle as an outage. The pool lookup now
  shares [api/_lib/market/ohlcv.js](../../api/_lib/market/ohlcv.js)
  `topPoolForToken()`, so that coin answers `404 no_market`.
- **What a 502 now usually means:** Birdeye is out of compute units and
  GeckoTerminal is throttled at the same moment. Confirm Birdeye:
  `curl -s -H "X-API-KEY: $BIRDEYE_API_KEY" -H "x-chain: solana" "https://public-api.birdeye.so/defi/ohlcv?address=<mint>&type=15m&time_from=<from>&time_to=<to>"`.
  `{"success":false,"message":"Compute units usage limit exceeded"}` (seen
  2026-10-08) is the plan's quota, and only the owner can reset or upgrade it.
  The chart keeps working on GeckoTerminal meanwhile.
- **Monitor signature:** `pump-price-history-upstreams-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `env-action`.

---

## 🟢 HTTP 502 on `/api/pump/trending`, `/api/v1/pump/trending`: `pump-trending-upstreams-502` (§pump-trending-upstreams)

```
HTTP 502 GET /api/pump/trending?limit=48&rich=1
```

- **Source:** [api/pump/trending.js](../../api/pump/trending.js) reads Birdeye
  first, then falls back to the pump.fun board through the shared,
  cross-instance reader [api/_lib/pump-feed-fetch.js](../../api/_lib/pump-feed-fetch.js),
  which already retries once honoring `Retry-After` and serves a stale board
  for up to 10 minutes after both live sources fail. Since 2026-11-03 the rich
  lane (`?rich=1`) also falls through to the `pump_coin_intel` recorder
  (`getTrendingRichFromRecorder()` in
  [api/_lib/pump-trending.js](../../api/_lib/pump-trending.js)) and answers 200
  with `stale: true, source: 'recorder'` (market cap left null, never invented),
  as the thin lane already did. A 502 only fires when Birdeye, pump.fun, the
  stale cache AND the recorder are all empty at once.
- **What it means:** usually the same Birdeye compute-unit exhaustion as
  `pump-price-history-upstreams-502` landing at the same moment pump.fun's
  frontend feed is also rate-limiting the shared Cloud Run egress IP, on an
  instance cold enough to hold no stale board yet. Self-healing: the 30s live
  cache and 10-minute stale window recover on the next request once either
  upstream answers.
- **Added:** 2026-10-15 deep sweep found 2 occurrences with no app-level
  crash log, matching this exact "both upstreams down, no stale board"
  shape rather than a code fault.
- **Monitor signature:** `pump-trending-upstreams-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `self-healing`.

---

## 🟢 HTTP 502 on `/api/pump/coin`: `pump-coin-lookup-upstream-502` (§pump-coin-lookup-upstream)

```
HTTP 502 GET /api/pump/coin?mint=<mint>&miss=empty
```

- **Source:** `handleCoin()` in [api/pump/[action].js](../../api/pump/[action].js)
  fetches `/coins/<mint>` from pump.fun and falls back to the last-good cached
  copy (`serveStaleCoin`) on any non-2xx/non-404 upstream response. A 502
  `upstream_failed` only fires when pump.fun rejects the request AND no
  last-good copy exists yet for that specific mint.
- **What it means:** confirmed 2026-10-23 by reading the app logs for the
  sampled mint: pump.fun answered with its own Cloudflare anti-bot "Just a
  moment..." challenge page (HTTP 403), not a real pump.fun-side 404 or 500.
  Self-healing: the next successful fetch repopulates the cache for that mint.
- **Added:** 2026-10-23 triage-lane sweep found 1 occurrence with no
  app-level crash log, matching the known pump.fun Cloudflare-challenge shape
  rather than a code fault.
- **Monitor signature:** `pump-coin-lookup-upstream-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `self-healing`.

---

## 🟢 HTTP 502 on `/api/pump-bounties`, `/api/pump-bounties/<id>`, `/api/pump-bounties/stats`: `pump-bounties-upstream-challenge-502` (§pump-bounties-upstream-challenge)

```
HTTP 502 GET /api/pump-bounties/<uuid>   {"error":"pump_go_upstream","error_description":"pump.fun GO upstream 403"}
```

- **Source:** [api/pump-bounties.js](../../api/pump-bounties.js),
  [api/pump-bounties/[id].js](../../api/pump-bounties/[id].js) and
  [api/pump-bounties/stats.js](../../api/pump-bounties/stats.js) proxy
  `livestream-api.pump.fun` through `cacheWrapLastGood` (30s fresh, 24h
  last-good). A 502 only fires when the live fetch is refused AND no last-good
  copy exists for that cache key.
- **What it means:** confirmed 2026-11-10: every pump.fun API host
  (`livestream-api`, `frontend-api-v3`) answered a Cloudflare managed challenge
  (`cf-mitigated: challenge`, HTML 403) to datacenter IPs, from Cloud Run and
  from the operator machine alike, browser user-agent included. There is no
  server-side way past a managed challenge, and we do not try to defeat it.
- **Check:** `curl -sI "https://livestream-api.pump.fun/bounties/tasks?limit=5" | grep cf-mitigated`.
  The board recovers on the first fetch Cloudflare lets through. Only a 502 is
  this signature: a 500 on `/stats` (or anywhere here) is still a code fault.
  The `/stats` walk is one cache unit (`pumpgo:stats:v1`), so it has no
  last-good copy until one full walk succeeds, which a sustained challenge
  prevents (2026-11-15: list and stats both 502).
- **Monitor signature:** `pump-bounties-upstream-challenge-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `self-healing`.

---

## 🟡 `429 Client Error … huggingface.co` → `LocalEntryNotFoundError` on a model worker — `hf-hub-rate-limited`

```
requests.exceptions.HTTPError: 429 Client Error: Too Many Requests for url:
  https://huggingface.co/facebook/dino-vitb16/resolve/main/config.json
We had to rate limit your IP (2600:1900:0:2d0e::2801).
huggingface_hub.utils._errors.LocalEntryNotFoundError: An error happened while trying to locate the file on the Hub …
ERROR:    Application startup failed. Exiting.
Container called exit(3).
Default STARTUP TCP probe failed 1 time consecutively for container "server-1" on port 8080.
```

- **Source:** a model worker whose model construction pulls a file from
  huggingface.co **at startup**. 2026-07-28 case: `model-triposr`, whose
  TripoSR `DINOSingleImageTokenizer` calls `hf_hub_download("facebook/dino-vitb16",
  "config.json")` while building the graph — the TripoSR checkpoint itself was
  already local on the gcsfuse mount, but that one 454-byte config was not.
- **What it means:** anonymous HF pulls are rate-limited **per IP**, and Cloud
  Run egress IPs are shared with the rest of the region. When HF says no, the
  app never listens on `$PORT`, the startup probe fails, and Cloud Run kills the
  revision — a crash loop that scales to zero and 503s every request. **No boot
  path may depend on a live huggingface.co fetch.**
- **The token trap:** the pinned `huggingface_hub` reads the **legacy**
  `HUGGING_FACE_HUB_TOKEN` env var. Setting `HF_TOKEN` alone changes nothing
  (verified: the retry 429'd identically).
- **Resolve (config-only, pre-approved).** Stage the file into the HF cache
  layout inside the already-mounted weights bucket, then point the worker at it.
  `<sha>` is the repo's current commit from
  `https://huggingface.co/api/models/<org>/<repo>` (field `sha`):

  ```sh
  # 1. build the cache layout locally
  SHA=$(curl -s https://huggingface.co/api/models/facebook/dino-vitb16 | jq -r .sha)
  D=hub/models--facebook--dino-vitb16
  mkdir -p "$D/refs" "$D/snapshots/$SHA"
  printf '%s' "$SHA" > "$D/refs/main"
  curl -sL -o "$D/snapshots/$SHA/config.json" \
    "https://huggingface.co/facebook/dino-vitb16/resolve/$SHA/config.json"

  # 2. stage it (the bucket is gcsfuse-mounted at /weights on every model worker)
  gsutil -m cp -r hub gs://three-ws-model-weights/hf-cache/

  # 3. point the worker at it, offline
  gcloud run services update model-triposr --region us-central1 \
    --update-env-vars HF_HOME=/weights/hf-cache,HF_HUB_OFFLINE=1,HUGGING_FACE_HUB_TOKEN=<HF_TOKEN from .env>
  ```

  Plain files work — `hf_hub_download` only checks `refs/<revision>` for the
  commit hash and then `os.path.exists()` on the snapshot path, so the blob
  symlinks a real HF cache uses are not required.
- **Monitor signature:** `hf-hub-rate-limited` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `env-action`.

---

## 🟡 503 with "exceeded its quota limit for … nvidia_l4_gpu_allocation" (gpu-quota-starved)

```
HTTP 503 GET /health   (model-* service)   textPayload: The request failed because the project exceeded its quota limit for run.googleapis.com/nvidia_l4_gpu_allocation_no_zonal_redundancy
```

- **Source:** every L4 GPU engine draws from ONE regional pool
  (`NvidiaL4GpuAllocNoZonalRedundancyPerProjectRegion`, granted 3 in
  us-central1). When warm `min-instances` across the fleet pin all of them, a
  min-0 service can never allocate: every request, including the Cloud
  Scheduler health ping, 503s without an instance ever starting.
- **Resolve (env-action, pre-approved):** find the idle holder first. Measure
  real job traffic (POST requests, not liveness pings) for each warm GPU
  service over a few days; a warm L4 with zero jobs is dead weight. Free it:
  `gcloud run services update <service> --region us-central1 --min-instances=0`.
  2026-07-26 case: `model-hunyuan3d` held a warm L4 with 0 jobs in 3 days while
  `model-text2motion` 503'd for hours; freeing it brought text2motion back
  (health 200, ~14 s cold start) with no code change.
- **Quota raise:** a preference to 16 is filed and reconciling:
  `gcloud alpha quotas preferences list --project=aerial-vehicle-466722-p5`
  (`l4-no-zonal-us-central1-8`). us-east4 also holds 3 granted L4s if a lane is
  ever worth porting. Fleet map and the do-not-repeat lessons:
  [docs/ops/gcp-credits-plan.md](gcp-credits-plan.md).
- **Monitor signature:** `gpu-quota-starved` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified
  `env-action` (matches on the request entry's textPayload).

---

## 🟡 `Container terminated on signal 9.` on `model-trellis` (gpu-worker-sigkill)

```
WARNING  [model-trellis] The request failed because either the HTTP response was malformed or connection to the instance had an error.
WARNING  [model-trellis] Container terminated on signal 9.
```

- **Source:** an out-of-memory kill in the middle of a job. The L4 instance is
  already at Cloud Run's 32 GiB ceiling for that GPU, and Cloud Run does not
  print its usual "Memory limit of N MiB exceeded" line for these instances, so
  the bare SIGKILL is the only trace (the generic `run-oom` signature never
  fires). The 5xx just before it is whatever poll was in flight when the
  container died; the caller treats a poll error as "still running".
- **How it was proven (2026-10-08):** twelve kills in five days, every one on
  the single warm instance. The revision's memory utilization climbed in steps
  after heavy jobs and never came back (0.46, 0.56, 0.71, 0.81, 0.88, 0.91), and
  each kill landed seconds after the job log printed
  `After remove invisible faces`, i.e. inside the UV unwrap and texture bake.
  Read the curve yourself:
  ```sh
  TOKEN=$(gcloud auth print-access-token)
  curl -s -G -H "Authorization: Bearer $TOKEN" \
    "https://monitoring.googleapis.com/v3/projects/aerial-vehicle-466722-p5/timeSeries" \
    --data-urlencode 'filter=metric.type="run.googleapis.com/container/memory/utilizations" AND resource.labels.service_name="model-trellis" AND resource.labels.location="us-central1"' \
    --data-urlencode "interval.startTime=$(date -u -d '-24 hours' +%FT%TZ)" \
    --data-urlencode "interval.endTime=$(date -u +%FT%TZ)" \
    --data-urlencode "aggregation.alignmentPeriod=1200s" \
    --data-urlencode "aggregation.perSeriesAligner=ALIGN_PERCENTILE_50"
  ```
- **User impact before the fix:** the killed job and the one queued behind it
  kept a durable `running` record for 30 minutes, long after the forge client
  stopped polling, so lane failover never redispatched them
  (`forge_creations` rows ended as `task orphaned` or stuck in `generating`).
- **Fix (code, in `workers/model-trellis`):** `MALLOC_ARENA_MAX=2` plus
  `malloc_trim` after every job stop glibc hoarding freed heap per executor
  thread; the 3 GiB of staged weights in the in-memory `/tmp` are deleted once
  the model is on the GPU; an instance that has still grown past 80% of its
  limit drains and restarts between jobs ("recycling instance" in its log)
  instead of dying inside one; and every live task heartbeats its record, so an
  orphan now fails within ~3 minutes while the client is still polling and the
  forge fails it over. See `workers/model-trellis/instance_health.py`.
- **If it recurs after that deploy:** it is a regression or a new leak. Each job
  now logs `memory after job: …`; find where the step happens.
- **Monitor signature:** `gpu-worker-sigkill` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), scoped to
  `model-trellis`, classified `investigate`.

---

## 🟡 Revision never Ready on a single-GPU service: "Startup probes timed out after 4m" with no container logs

```
Ready condition status changed to False for Revision model-hunyuan3d-21-rtx-000NN-xxx with message:
Container failed to become healthy. Startup probes timed out after 4m (1 attempts with a period of 4m each).
```

- **Source:** not the probe budget and not the image. `model-hunyuan3d-21-rtx`
  runs on the RTX PRO 6000 quota, which Cloud Run enforces at **one** GPU in
  us-central1, and the serving revision holds that GPU with `min-instances=1`.
  A rolling update needs a second GPU instance for the new revision before
  traffic can move, so that instance never starts: its log shows only
  `Starting new instance` once a minute, with no container output at all, until
  the 4 minute startup window expires. Traffic stays on the old revision, so
  users are unaffected, but the change never ships. The 2026-09-18 attempt
  (revision 00002, adding `U2NET_HOME`) sat in this state for three weeks.
- **Resolve (config-only, pre-approved; ~10 minutes without this lane while the
  new instance loads, forge fails over meanwhile):** release the GPU, roll, then
  restore autoscaling. Manual scaling is a service-level setting, so neither the
  first nor the last step creates a revision:
  ```sh
  gcloud run services update model-hunyuan3d-21-rtx --region us-central1 --scaling=0
  gcloud run services update model-hunyuan3d-21-rtx --region us-central1 --update-env-vars KEY=VALUE   # or deploy the new image
  gcloud run services update model-hunyuan3d-21-rtx --region us-central1 --scaling=auto --max=1
  ```
  `workers/model-hunyuan3d/cloudbuild.hunyuan21rtx.yaml` runs this same
  sequence around its deploy, and restores autoscaling even when the deploy
  fails. Applied 2026-10-08: revision `model-hunyuan3d-21-rtx-00003-jms` became
  Ready in 35 s.
- **Monitor:** the deep sweep's fleet readiness probe (`npm run triage:gcp:deep`)
  reports the service as not Ready.

---

## 🟡 `[x402-audit] insert failed … db query exceeded 3000ms deadline`

- **Source:** [api/_lib/x402/audit-log.js](../../api/_lib/x402/audit-log.js) `logPaymentEvent`.
- **What it means:** the Neon DB is saturated, so a best-effort audit write timed
  out at its 3 s fast-fail budget. This is **fire-and-forget** — the payment was
  already decided and the response already sent (the accompanying `402` is the
  normal x402 challenge, not a failure). The log is throttled to one line/minute
  with a suppressed-count digest by design.
- **Amplification is now fixed in code.** Audit writes no longer fire one Neon
  insert per request. `logPaymentEvent` buffers each event to a Redis list and a
  once-a-minute batch flusher (`flushAuditBuffer`, drained by
  [api/cron/flush-usage-events.js](../../api/cron/flush-usage-events.js) and the
  QStash job) drains them as **one multi-row INSERT** — the same buffer→flush path
  usage events use. So a slow-DB spell no longer self-amplifies into a storm of
  concurrent single-row writes; this line now appears only if the batched flush
  itself hits a genuinely down Neon, and only when Redis is also absent does it
  fall back to the old bounded direct insert. A retention sweep in
  [api/cron/db-retention.js](../../api/cron/db-retention.js) also keeps the ledger
  trimmed (`X402_AUDIT_RETENTION_DAYS`, default 90) so the dashboard aggregates
  that scan it stay fast.
- **Resolve (owner, capacity):** the root cause is still DB headroom — scale the
  Neon compute or add a pooler so writes settle quickly. For more durability
  headroom on the direct-insert fallback, raise `X402_AUDIT_WRITE_TIMEOUT_MS`
  (500–15000, default 3000). Losing these rows loses only telemetry, never a
  payment. Ring spend status (live / paused / guard violations) is now also
  visible in `/api/healthz` under `x402.ring`.

---

## 🟡 `[cron] <name> skipped — db at storage cap (<size>MB ≥ <high-water>MB); retention will reclaim space`

```
[cron] launcher-tick skipped — db at storage cap (593MB ≥ 470MB); retention will reclaim space
```

- **Source:** [api/_lib/http.js](../../api/_lib/http.js) `wrapCron({ requireWriteCapacity: true })`, via `isStoragePressured()` in [api/_lib/db.js](../../api/_lib/db.js). Emitted by the write-heavy crons that opt into the preflight: `launcher-tick`, `coin-intel-observe`, `smart-money-rollup`, `recompute-reputation`, `intel-learn`.
- **What it means:** the Neon branch is over its high-water mark (`DB_RETENTION_HIGH_WATER_MB`, default 470). Rather than run a full write-tick that would fail per-row with SQLSTATE 53100 and flood the logs, each write-heavy cron **preflight-skips** with a single warn and a healthy heartbeat (uptime reads it as up, not stalled). [api/cron/db-retention.js](../../api/cron/db-retention.js) runs every 15 min, tightens its retention window to the floor under pressure, DELETEs + VACUUMs, and the next tick resumes once size drops back under the mark. In the 2026-07-05 export db-retention was scheduled and returning `200` (~3.5 s/run) the whole window — the valve is working; the branch is simply sitting above the mark because the live data footprint exceeds it and Neon's storage GC is not instant.
- **There is a health sensor for this now (2026-11-03).** `/api/healthz` carries a `database_storage` subsystem ([api/_lib/ops/database-storage-health.js](../../api/_lib/ops/database-storage-health.js)), fed by the last `db-retention` run: `ok` below 75% of the mark, `degraded` from 75% to 100%, `down` above it (the crons are skipping right now). Its detail names the three largest tables and the last retention run, so a `degraded` reading is the cue to act before the skips start.
- **Check the mark against the REAL cap first (2026-07-29).** The high-water mark is a config value, not a measurement, and it has been set to a phantom cap before. Confirm both numbers before touching anything else:

  ```sh
  psql "$DATABASE_URL" -c 'SHOW neon.max_cluster_size'                                    # the real ceiling
  psql "$DATABASE_URL" -c 'SELECT pg_size_pretty(pg_database_size(current_database()))'    # the live footprint
  npm run logs -- --all --grep "project size limit" --since 7d                             # real 53100s, if any
  ```

  If `max_cluster_size` is far above the mark and there are no `project size limit` errors, the skips are **self-inflicted** and the fix is to raise the mark (config-only, pre-approved). On 2026-07-29 that read 16TB against a ~2.5 GB footprint while the mark sat at 3072, so the mark was raised to `8192`; on 2026-10-09 the footprint had reached 11.6 GB and it was raised again to `16384`. See [db-retention.md](db-retention.md#sizing-the-high-water-mark-read-before-changing-it) for the sizing rule.
- **Archive 403 means the wrong identity, not a dead bucket (2026-12-08).** If the `database_storage` detail says `archive skipped: <table> (gcs upload 403 ...)`, retention is archiving and pruning nothing. `three-ws-db-archive` grants create-only access to the runtime service account (`three-ws@`), and the archive used to mint its token from `GCP_SERVICE_ACCOUNT_JSON` (the `vercel-inference@` key), which the bucket refused. The archive now asks the metadata server first (`archiveAccessToken` in [api/_lib/db-archive.js](../../api/_lib/db-archive.js), pinned by [tests/db-archive-identity.test.js](../../tests/db-archive-identity.test.js)), and `vercel-inference@` also holds `roles/storage.objectCreator` on the bucket so a revision without that fix still archives. Check the bucket policy with `gcloud storage buckets get-iam-policy gs://three-ws-db-archive`.
- **This gate has starved the money path.** On 2026-07-28 at 18:42 the branch crossed a mark set equal to the assumed cap, and 56 crons skipped in one minute — including `economy-rebalance`, which refills the x402 fee wallet. The fee wallet then starved and every settle returned `fee_wallet_below_floor` for four hours. `economy-rebalance` is deliberately **not** gated any more; do not re-add `requireWriteCapacity` to a cron on the funding path.
- **Resolve (capacity):** the write crons stay skipped only while `pg_database_size > high-water`. In order: (a) raise `DB_RETENTION_HIGH_WATER_MB` if the real cap has headroom (the usual answer, see above); (b) raise the **Neon compute/storage plan** if it genuinely does not; (c) tighten `PUMP_INTEL_RETENTION_DAYS` / `PUMP_INTEL_MIN_RETENTION_DAYS` to shed the firehose faster. None is a code change — the gate and the valve are covered by [tests/cron-storage-backoff.test.js](../../tests/cron-storage-backoff.test.js).

---

## 🟢 `ws error: Unexpected server response: 301`

```
ws error: Unexpected server response: 301
```

- **Source:** `@solana/web3.js`'s internal `rpc-websockets` client, under the pump.fun trade firehose ([api/_lib/pump-onchain-trades.js](../../api/_lib/pump-onchain-trades.js)).
- **What it means:** an RPC lane in the shared chain serves JSON-RPC happily over **HTTP** but refuses the **WebSocket** upgrade. rpc-websockets treats every failure as transient and reconnects in a tight background loop for the life of a warm instance, so one bad lane produces ~100 identical lines an hour (measured 2026-07-29: `solana.leorpc.com` → 301, `solana-mainnet.gateway.tatum.io` → 402).
- **Already fixed — this should be self-healing now.** Each lane's socket is probed once before use, and a structural refusal (301/302/307/308, 401/402/403/404/405/410/501) benches that lane for the process while a transient one (429, 5xx, reset) benches it for 5 minutes. The bench policy is a pure function (`classifyWsFailure`) covered by [tests/pump-onchain-ws-lanes.test.js](../../tests/pump-onchain-ws-lanes.test.js). Expect at most one `ws lane benched (structural): <host>` line per lane per process instead of the storm.
- **If the storm returns:** a lane is failing in a way the classifier reads as transient when it is really permanent. Probe it directly and add its status to the structural list:

  ```sh
  curl -s -o /dev/null -w '%{http_code}\n' -m 8 \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    https://<rpc-host>
  ```

---

## 🟢 `{"stage":"index-delegations","warning":"time-budget-exceeded","elapsedMs":…,"stoppedAtBlock":…}`

- **Source:** [api/cron/\[name\].js](../../api/cron/[name].js), the delegations indexer (`IDX_TIME_BUDGET_MS`, 22 s — a conservative per-invocation budget that checkpoints the cursor well before any request timeout).
- **What it means:** the indexer hit its per-invocation time budget mid-backfill, so it **saved the cursor at `stoppedAtBlock` and returned** rather than risk a 504. The next tick resumes exactly where it stopped. This is a checkpoint, not a failure — logged as `warning` by design. A run of these back-to-back just means the indexer is draining a block backlog (cold cursor starts a day back); it stops once the cursor catches the confirmed head.
- **Resolve:** 🟢 nothing required — it self-heals as the backlog drains. If it never stops over many hours, the RPC pool is too slow to keep pace; add a faster `IDX_RPC_URLS` endpoint or shrink the per-chain block cap so each tick makes more progress.

---

## 🟢 `[cache] redis SET failed / degraded / circuit opened … memory fallback`

- **Source:** [api/_lib/cache.js](../../api/_lib/cache.js).
- **What it means:** Upstash REST SETs are timing out (a store in a region far
  from the function region is the usual cause). The cache adapter already: fails
  fast at `CACHE_REDIS_CMD_TIMEOUT_MS`, opens a **circuit breaker** after 5
  consecutive failures, adds a **SET-suppression gate** so degraded writes skip
  Redis entirely, and **throttles** every warning to one line/minute. Reads keep
  being served; nothing is on the request critical path.
- **Resolve:** 🟢 nothing required — it self-heals when Upstash recovers (you'll
  see `redis SET recovered`). 🟡 optional: move the cache to a same-region store,
  or provision a dedicated `UPSTASH_CACHE_REST_URL/TOKEN` so best-effort cache
  writes don't contend with the fail-closed rate limiter, or bump
  `CACHE_REDIS_CMD_TIMEOUT_MS` for a distant store.

---

## 🟢 `[three-holders-snapshot] refresh deferred (transient upstream): Solana error #8100002`

- **Source:** [api/cron/three-holders-snapshot.js](../../api/cron/three-holders-snapshot.js).
- **What it means:** Helius DAS returned a 429 (rate limit). The cron classifies
  it as **transient** (via `isRpcRateLimited` on the structured status code),
  logs a `warning` not an `error`, leaves the prior good snapshot intact, and
  self-heals on the next 5-minute tick. Public reads are unaffected.
- **Resolve:** 🟢 nothing required. 🟡 if it's frequent, raise the Helius plan/quota.

---

## 🟢 `[balances] helius quota/rate-limited — skipping it … using public RPC`

- **Source:** [api/_lib/balances.js](../../api/_lib/balances.js) (and the token-market path).
- **What it means:** Helius hit `max usage reached`; the code backs off Helius
  for 10 minutes (the balances module's own breaker; the shared rotating router
  probes a max-usage 429 for 30s and benches the lane for 6h only on a repeat
  failure, see [solana-rpc-lanes.md](solana-rpc-lanes.md)) and serves from the **public Solana RPC** in the meantime.
- **Resolve:** 🟢 nothing required — the public-RPC fallback is working. 🟡 raise
  the Helius quota to avoid the degraded window.
- **But do not read this line as "only Helius is affected."** It watches one
  provider; see the `rpc_lanes` section below for the whole-tier view.

---

## 🔴 Every paid Solana RPC lane exhausted at once (`rpc_lanes` degraded)

```
/api/healthz → subsystems.rpc_lanes: degraded
  "all 3 paid lanes exhausted; serving from 6 free lanes"
```

- **Source:** `checkRpcLanes()` in
  [api/_lib/ops/subsystem-health.js](../../api/_lib/ops/subsystem-health.js),
  reading `rpcLaneHealth()` from
  [api/_lib/solana/connection.js](../../api/_lib/solana/connection.js).
- **What it means:** every endpoint the platform PAYS for is parked in quota
  cooldown simultaneously, so all Solana traffic is running on free public
  nodes. The platform stays UP (that is the failover chain working), but free
  nodes are aggressively throttled, and the symptom set is diffuse and easy to
  misdiagnose: intermittent 502/503/504 on on-chain routes, `broadcast_failed`
  settles, slow balance reads, sniper and pump routes timing out.
- **Why this sensor exists.** On 2026-07-29 the Helius plan
  (`-32429 max usage reached`), QuickNode's daily cap (`-32003 daily request
  limit reached`) and Alchemy's monthly cap (`429 Monthly capacity limit
  exceeded`) were ALL exhausted at the same time, and nothing surfaced it: the
  only RPC sensor watched Helius, through per-instance memory, so a freshly
  started instance reported `premium RPC healthy` while every premium lane was
  returning errors. Verify any lane by hand with a single call:
  ```sh
  curl -s "<endpoint>" -X POST -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getBalance","params":["WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW"]}'
  ```
- **Resolve (owner, money):** top up or upgrade the exhausted plans (Helius,
  QuickNode, Alchemy). Nothing else clears a quota; the cooldowns simply expire
  and re-trip while traffic exceeds the free tiers.
- **Check for a scanner burning the quota before topping up.** Measured
  2026-10-08: `/api/cron/x402-ring-leak-scan`
  ([api/cron/x402-ring-leak-scan.js](../../api/cron/x402-ring-leak-scan.js))
  walked its full 2,006-wallet registry sequentially on every run, with no
  budget and no single-flight lock, fired both by its own Cloud Scheduler
  `*/10` job and by `economy-tick.js` every 2 minutes. Result: about 8
  overlapping full scans at all times, roughly 46,000 `getSignaturesForAddress`
  calls an hour from one read-only monitor, run latency p50 765s against a
  300s declared budget, and 504s on about 7% of runs. Recognize it with
  `gcloud logging read 'resource.type="cloud_run_revision"
  resource.labels.service_name="three-ws-api"
  httpRequest.requestUrl:"x402-ring-leak-scan"' --freshness=3h --limit=500
  --format='value(timestamp,httpRequest.status,httpRequest.latency,httpRequest.userAgent)'
  --project aerial-vehicle-466722-p5`: many overlapping entries with
  `userAgent` `threews-economy-tick/1.0` alongside `Google-Cloud-Scheduler`,
  and latencies in the hundreds of seconds. Fixed 2026-10-11: the handler now
  holds a lease (`acquireLock`), runs under a 200s wall-clock budget, scans
  role wallets plus ledger-active wallets plus an oldest-checked_at-first
  rotation instead of the whole registry every time, and was removed from
  `economy-tick.js`'s `TARGETS`. A healthy run now shows p50 under 60s with no
  `threews-economy-tick/1.0` caller in the log query above.
- **Do NOT "fix" it by promoting the reserve.** `SOLANA_RPC_LAST_RESORT_URLS`
  exists to keep a metered endpoint in reserve; naming that same URL in
  `SOLANA_RPC_URL` or `QUICKNODE_RPC_URL` makes it the primary (the chain
  dedupes to the first occurrence) and burns the reserve first. That exact
  misconfiguration was live until 2026-07-29. See
  [docs/solana.md](../solana.md) for the full priority contract.
- **Repointing the primary at a free node hides this sensor on older builds.**
  `checkRpcLanes()` counts whichever URL `SOLANA_RPC_URL` names as paid
  capacity, so pointing it at a keyless node during an outage makes the paid
  tier read healthy at the exact moment all of it is dark. Cross-check by
  probing each provider by hand with the `getBalance` call above before
  trusting a green `rpc_lanes` row.
- **Whole-tier runbook:** [solana-rpc-lanes.md](solana-rpc-lanes.md) has the
  one-sweep probe over every configured lane, the measured per-lane capability
  matrix (which free node refuses which method, and why PublicNode as primary
  silently breaks holder gating), the rotate-vs-fail classification contract,
  and the recovery commands.
- **Bonding-curve symptom:** `HTTP 502 GET /api/pump/curve` (and the v1 alias)
  answers `upstream_error` only after the read-only RPC/Jupiter fallback is
  exhausted. The monitor classifies an isolated occurrence as
  `pump-curve-rpc-unavailable` (self-healing). Escalate it only when it persists
  after `healthz.rpc_lanes` shows at least one healthy lane; no transaction was
  broadcast and retrying cannot spend user funds.
- **Holder-distribution symptom:** `HTTP 503 GET /api/crypto/holders` answers
  `upstream_unavailable` when both holder paths (Helius, then keyless
  `getTokenLargestAccounts`) fail for a mint with no last-good report cached
  yet (24h TTL), common for a mint nobody queried before during a lane
  outage. The monitor classifies this `holders-rpc-exhausted-503`
  (self-healing). Escalate only if it persists after `rpc_lanes` reads ok;
  [api/_lib/crypto-token-holders.js](../../api/_lib/crypto-token-holders.js)
  is the composition logic if it does.
- **Bonding-status symptom (2026-10-15 deep sweep):** `HTTP 503 GET
  /api/crypto/bonding` answers `upstream_unavailable` when the pump.fun feed
  is temporarily unreachable, the identical designed backoff contract
  `getBondingStatus()` documents in its own handler comment ("Never 500:
  answer 503 + Retry-After so the agent backs off and retries, per the
  free-API contract"). A single hit with no matching app-level error log line
  fell through to `investigate` every sweep before this signature was added.
  The monitor now classifies it `bonding-upstream-unavailable-503`
  (self-healing). Escalate only if it persists for the same mint after the
  pump.fun public frontend itself is reachable again;
  Since 2026-11-03 a mint the on-chain reader rules out (`not_a_pump_mint`)
  answers `400 not_pumpfun_mint` instead of this 503, so pollers stop retrying a
  foreign mint every 15s; `no_curve` stays a 503 because a graduated coin with a
  failed Jupiter read lands there too.
  [api/crypto/bonding.js](../../api/crypto/bonding.js) and
  [api/_lib/pump-bonding.js](../../api/_lib/pump-bonding.js) are the handler
  and composition logic. Regression-covered in
  [tests/gcp-triage.test.js](../../tests/gcp-triage.test.js) ("classifies a
  bonding-curve upstream outage as self-healing").

## 🟡 HTTP timeout with no cron context

```
The request has been terminated because it has reached the maximum request
timeout
```

- **Source (pre-2026-10-11):** nothing. `maxDuration` exports on
  `api/cron/*.js` handlers were a real Vercel-enforced per-function budget;
  nothing replaced that enforcement after the 2026-07-07 Cloud Run migration,
  so a hang anywhere inside a cron handler ran unbounded until Cloud Run's own
  900s ingress timeout (`--timeout 900` in
  [server/cloudbuild.yaml](../../server/cloudbuild.yaml)) killed the
  connection. That log line carries no cron name, no elapsed time, and no
  heartbeat write, which is why `/api/cron/x402-ring-leak-scan` (see the
  `rpc_lanes` entry above) looked like a blank wall until it was traced by
  hand.
- **Fixed 2026-10-11:** `wrapCron()` in
  [api/_lib/http.js](../../api/_lib/http.js) now races every cron handler
  against its own time budget (`maxDurationMs`, wired from each file's
  `export const maxDuration * 1000`, falling back to
  `DEFAULT_CRON_MAX_DURATION_MS` (120000ms) when a handler declares none). On
  timeout it answers a clean `503 { ok: false, reason: 'cron_timeout', cron:
  '<name>', budget_ms: <n> }`, writes the heartbeat
  (`cron:heartbeat:<name>`) as `{ ok: false, timed_out: true }` so uptime
  tooling sees the tick as failed rather than stalled, and fires a single
  `sendOpsAlert` deduplicated by signature `cron:timeout:<name>`. Node has no
  generic way to preempt arbitrary in-flight async work, so the handler itself
  keeps running in the background; a late settlement after the timeout has
  already answered is a no-op (it can never overwrite the `timed_out`
  heartbeat or touch the already-sent response).
- **Read it:** `gcloud logging read 'resource.type="cloud_run_revision"
  resource.labels.service_name="three-ws-api"
  textPayload:"exceeded its"' --freshness=24h --project
  aerial-vehicle-466722-p5` surfaces the new `[cron] <name> exceeded its
  <n>ms budget, answering 503 before Cloud Run's own timeout kills the
  connection` warn line with the cron name attached. A dashboard or alert
  firing on the ops-alert signature `cron:timeout:<name>` names the exact
  handler; a bare "maximum request timeout" with no matching `cron:timeout:*`
  alert is now a sign the hang is outside `wrapCron` entirely (a non-cron API
  route, or `server/index.mjs` itself), not inside a cron tick.
- **Resolve:** treat a recurring `cron:timeout:<name>` the same as any other
  cron bug: find why that handler's own work (a slow RPC lane, an unbounded
  DB scan, a Puppeteer render) is exceeding its declared `maxDuration`, not
  by raising the budget first. Raising `maxDuration` only widens the window
  before Cloud Run's 900s kill reappears if the underlying work keeps
  growing.

---

## 🟡 `[solana-rpc] https://<host> 403`, cooling 30m, failing over

- **Source:** `cooldownMsFor()` in
  [api/_lib/solana/connection.js](../../api/_lib/solana/connection.js).
- **What it means:** depends entirely on the body, and the two cases need
  opposite responses.
  - **A real credential failure** (bad or expired key). The lane is benched for
    30 minutes and stays benched. Fix the key.
  - **A refused call shape.** Some keyless nodes answer 403 to reject ONE
    request while serving everything else. PublicNode does this for
    `getTokenAccountsByOwner` filtered by `programId`:
    `{"code":-32602,"message":"Request blocked. Details: blocked parameter: params.1.programId"}`.
- **Why it mattered:** token and USDC balance readers make that call constantly,
  so when it was sized as a 30-minute auth bench, the primary evicted itself on
  its own routine traffic and every Solana call cascaded down the chain onto the
  exhausted paid lanes. Measured 2026-07-30, this was the last remaining
  `solana-rpc` line in production after the primary was repointed.
- **Resolve:** 🟢 nothing required for the blocked-call-shape case. Since
  commit `955146961` the rotating fetch recognises the refusal and demotes
  just that (lane, method) pair (`markMethodDemotion`) with no lane cooldown
  at all, so the node keeps serving every other call shape; the exported
  `markEndpointCooldown` path still sizes a shape refusal at 30 s instead of
  the 30 min auth bench. The monitor classifies the short-cooldown line as
  `solana-rpc-policy-block` (self-healing) in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs). 🔴 for the credential
  case, rotate the key on that provider.
- **Tell them apart:**
  ```sh
  npm run logs -- -s three-ws-api --grep "403" --since 1h
  ```
  A body naming `Request blocked` / `blocked parameter` is the harmless case.
  Anything else is a key problem.

---

## 🟢 `[forge] paid TRELLIS lane unavailable (N); degrading text→3D to free NVIDIA NIM` / `nim flux failed, falling back: nim flux timed out`

- **Source:** the forge generation router.
- **What it means:** the paid TRELLIS lane returned a 402/timeout, so forge fell
  back to the free NVIDIA NIM lane, and when a specific NIM model timed out it
  fell back again. Layered fallbacks — generation keeps succeeding.
- **Resolve:** 🟢 nothing required. Tied to the same Replicate billing item above
  if you want the paid high-fidelity lane back.

---

## 🔴 `SNSError: Domain has an unsupported TLD suffix` (type `UnsupportedTld`): `sns-unsupported-tld`

- **Source:** any caller of a high-level `@bonfida/spl-name-service` v4 API
  (`resolve`, `createSubdomain`, `transferSubdomain`, `createRecord`,
  `registerDomain`) that passes `"<x>.sol"` or a bare `"<x>"`.
- **What it means:** SDK v4 (adopted 2026-10-23) refuses `.sol` in those APIs
  once mainnet is past its `SOL_TLD_CUTOFF_SLOT`, which it is. Every `.sol`
  lookup on that code path fails, so this is a code bug with full user impact,
  never noise. On 2026-11-25 it had broken pay-by-name (the health pipeline
  404'd `threews.sol` every ten minutes), `/api/sns`, reverse lookups, subdomain
  claim minting, the agent `.sol` check and registration, and the
  `ens_sns_resolve` MCP tool.
- **Resolve:** route the name through `snsRegistryName()` / `resolveSnsOwner()`
  in [src/solana/sns.js](../../src/solana/sns.js): `"<x>.sol"` becomes
  `"<x>.sns"`, the classic registry that holds every `.sol` name (the same
  accounts pre-cutoff `.sol` resolution read). Cover the fix with a test that
  runs the real library over [tests/helpers/fake-sns-rpc.js](../../tests/helpers/fake-sns-rpc.js),
  which reports a slot past the cutoff.

---

## 🟢 `Error: Invalid name account provided` (at `@bonfida/spl-name-service` → `resolveName` in pay-by-name.js) — `sns-name-not-found`

- **Source:** [api/x402/pay-by-name.js](../../api/x402/pay-by-name.js) `resolveName()`,
  the `.sol` resolution branch calling `resolveSnsOwner(conn, name)`.
- **What it means:** the x402 pay-by-name resolver was asked for a `.sol` name
  that has no on-chain name account (a name that does not exist). The `await
  resolveSnsOwner(...)` call is wrapped in `try/catch` and returns `null` for a
  not-registered name (an RPC failure answers `503 sns_unavailable` instead),
  so the caller gets a clean `404 not_found` — there is **no user impact**. The
  `ERROR` line appears anyway because `@bonfida/spl-name-service` runs several
  lookup strategies in parallel: the awaited promise rejects and is caught, but a
  sibling promise also rejects and is left un-consumed, so Node surfaces the
  orphan rejection with an async stack that still points back through
  `resolveName` → `handleResolve`. It is caught chatter, not a fault.
- **Resolve:** 🟢 nothing required. It fires on a steady low cadence from callers
  probing names that are not registered. If it ever spikes, check *who* is
  resolving (request logs for `/api/x402/pay-by-name`) rather than the resolver.

---

## 🟡 HTTP 502 `{"error":"worker_error","status":404}` from a GPU/CPU worker proxy (worker-ingress-internal)

```
502 GET /api/asl-recognition       body: {"error":"worker_error","status":404}
502 POST /api/forge-stylize        (the worker's request log shows nothing at that time)
```

- **Cause:** the worker's Cloud Run ingress is `internal`, while `three-ws-api` egresses with `private-ranges-only`. The API calls the worker's public `*.run.app` URL over the internet, so Cloud Run refuses it at the front end with a 404 and the request never reaches the container. A workstation inside the VPC can still reach the worker, so a direct curl from here succeeding proves nothing.
- **Why it happens:** on 2026-12-04 the essentials-only cost plan set ingress `internal` on every worker outside the essentials (site, avatars, API, x402, Forge). That is how those workers are kept off at $0. `model-trellis` and `three-ws-multiplayer` stay `all`.
- **Resolve:** a worker that is off must not have its URL on the API, so the feature answers its designed `unconfigured`/`unavailable` response (and env-gated Forge and avatar lanes fall through to the next configured lane) instead of an opaque 502. On 2026-12-08 the 24 URLs pointing at internal workers were removed from `three-ws-api` (revision 00576): every `GCP_*_URL` for asl-recognition, garment-forge, hunyuan3d, pointcloud-ingest, product-shot, avatar-reconstruction, rembg, remesh, segment, stylize, synthetic-data, text2motion, three-live, triposg, twin-optimizer, unirig, usd-check, usd-export, video2motion, plus `MODEL_PIXAL3D_URL`, `MODEL_TRIPOSPLAT_URL`, `LIQUIDATION_COLLECTOR_URL`, `PULSE_URL` and `COSMOS_WORKER_URL`. With no Replicate token set, avatar reconstruct now runs on the free Hugging Face lane. Find any new mismatch with `gcloud run services list --region us-central1 --format="value(metadata.name,metadata.annotations['run.googleapis.com/ingress'])"` against the `*.run.app` values in the API env.
- **Bringing a worker back** is an owner decision (it costs compute). Do both halves: `gcloud run services update <worker> --region us-central1 --ingress all`, then `gcloud run services update three-ws-api --region us-central1 --update-env-vars <VAR>=https://<worker>-lp642k3kpa-uc.a.run.app`. The worker still requires `GCP_RECONSTRUCTION_KEY` as a bearer token. Never switch the API to `--vpc-egress all-traffic` for this: every internet call would then need Cloud NAT.

---

## 🟢 HTTP 503 `/api/coin/liquidations`: `collector_offline` (liquidation-collector-offline-503)

- **Source:** [api/coin/liquidations.js](../../api/coin/liquidations.js). It proxies the liquidation collector at `LIQUIDATION_COLLECTOR_URL` and answers a designed `503 collector_offline` when the variable is unset or the collector does not answer. It never serves fabricated data.
- **What it means:** the 2026-12-03 essentials-only cost plan switched the liquidation collector off, so the feed is quiet on purpose. The pulse dashboard and other pollers see the 503 and retry.
- **Resolve:** nothing to fix in code. Restoring the feed is an owner decision: redeploy the collector, then `gcloud run services update three-ws-api --region us-central1 --update-env-vars LIQUIDATION_COLLECTOR_URL=<url>`.

---

## 🟢 HTTP 503 `/api/community/*`, `/api/clash*` — `cc_unconfigured` (cc-unconfigured-503)

```
HTTP 503 GET /api/community/worlds   body: {"error":"cc_unconfigured","error_description":"CoinCommunities is not configured"}
```

- **Source:** every `api/community/*` and `api/clash/*` handler throws the
  designed `UnconfiguredError` 503 from [api/_lib/coin-communities.js](../../api/_lib/coin-communities.js)
  because `CC_API_KEY` is not set. Re-swept 2026-08-08: the key still exists
  nowhere, not on the Cloud Run service (checked all 200 env vars), not in
  `.env`/`.env.local`, not in Secret Manager. Nothing is crashing, and every
  surface has a designed answer for it:
  - `/worlds` fails over to the live pump.fun trending feed and tags the
    response `source: "pump-trending"`, so the world picker stays populated.
  - `/messages` renders the town's unavailable state and a locked composer
    ("Posting opens soon"); the live feed stays open.
  - `/holder-pass` drives the Play holders gate to its `unavailable` state
    ("Holder check is offline") with a working one-click path into the coin's
    open world. Before 2026-08-08 this was the one dead end: the gate showed
    the raw upstream string with retry-only actions that could never succeed.
  - `/clash/state` and `/clash/leaderboard` fail over to the same trending
    feed (since 2026-10-08), with the roster frozen per round, so the arena
    stays playable. They answer `cc_unconfigured` only when trending is down
    too, and the page then pins the battle tabs on a human message and stops
    the 5s poll.
- **Resolve (owner, credential):** provision a CoinCommunities API key
  (api.coin-communities.xyz), then:
  `gcloud run services update three-ws-api --region us-central1 --update-env-vars CC_API_KEY=<key>`.
- **Monitor signature:** `cc-unconfigured-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🟢 HTTP 503 `/api/galaxy` — `watsonx_unavailable` (watsonx-unconfigured-503)

- **Source:** [api/galaxy.js](../../api/galaxy.js). The Agent Galaxy positions
  its stars with IBM Granite embeddings on watsonx.ai; without credentials there
  is no semantic space to place anything in, so it answers a designed 503 rather
  than inventing coordinates.
- **What it means:** `WATSONX_API_KEY` and `WATSONX_PROJECT_ID` (or
  `WATSONX_SPACE_ID`) exist **nowhere** — not on the Cloud Run service, not in
  `.env`, not in Secret Manager (swept 2026-07-29).
- **No broken user path.** [src/galaxy.js](../../src/galaxy.js) matches this
  exact error and renders a designed empty state ("IBM Granite isn't connected …
  once watsonx credentials are configured, the universe lights up here"), so the
  `/galaxy` page explains itself instead of failing. Nothing to fix in code.
- **Resolve (owner, credential):** provision watsonx credentials at
  `cloud.ibm.com`, then:
  `gcloud run services update three-ws-api --region us-central1 --update-env-vars WATSONX_API_KEY=<key>,WATSONX_PROJECT_ID=<id>`.
- **Monitor signature:** `watsonx-unconfigured-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🟢 HTTP 503 `/health` on a model worker, UA `Google-Cloud-Scheduler` — `worker-coldstart-health-503`

- **Source:** the keep-warm Cloud Scheduler probe hitting a GPU/model worker
  (model-text2motion, model-hunyuan3d-21, model-rig, ...) while the instance is
  cold-booting. These workers stream hundreds of MB of weights before their
  server reports ready, so a probe landing in that 30-60s window gets a 503.
- **What it means:** nothing is wrong; the probe exists precisely to absorb
  this cold start so a user never pays it. Verified 2026-07-26 on
  model-text2motion: 503 at 21:xx, "text2motion ready" logged 30 seconds later.
- **Resolve:** 🟢 nothing required. Investigate only if the SAME service shows
  this across several consecutive sweeps, which means it is crash-looping
  instead of finishing boot (`npm run logs -- -s <service> --since 1h`).
- **Monitor signature:** `worker-coldstart-health-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`.

---

## 🟢 `[pump/launch-agent] send failed ... pre-broadcast simulation failed` — `pump-launch-sim-rejected`

```
ERROR  502 POST /api/pump/launch-agent
[pump/launch-agent] send failed Error: pre-broadcast simulation failed: {"InstructionError":[1,{"Custom":6015}]}
```

- **Source:** [api/pump/[action].js](../../api/pump/[action].js), action `launch-agent`. The
  handler simulates every launch transaction before broadcasting it.
- **What it means:** the simulation REFUSED a launch that would have failed
  on-chain (pump program custom errors: curve state raced another buyer,
  slippage moved, metadata rejected). That refusal protects the user's fees;
  the caller gets a clean 502 and a retry lands (2026-07-26 case: the same
  user's 201 followed within a minute).
- **Resolve:** 🟢 nothing required for isolated occurrences. Investigate if
  the 502 group on `/api/pump/launch-agent` becomes sustained or one wallet
  repeats the failure many times (then decode the specific custom error code
  against the pump program's IDL).
- **Monitor signature:** `pump-launch-sim-rejected` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`.

---

## 🟢 `Error: seat reservation expired.` (Colyseus, three-ws-multiplayer) — `colyseus-seat-expired`

- **Source:** `@colyseus/ws-transport` `WebSocketServer.onConnection`, on the
  `three-ws-multiplayer` service.
- **What it means:** matchmaking handed the client a seat, and the client did
  not complete the WebSocket upgrade within the reservation TTL (slow network,
  a closed tab, a mobile browser backgrounding the page mid-join). The server
  correctly refuses the stale ticket; the client's next join request gets a
  fresh seat. Observed cadence is a handful per week, which is normal churn
  for public rooms.
- **Resolve:** 🟢 nothing required. Investigate only if it spikes together
  with real "can't join" reports (then suspect load-balancer or WebSocket
  upgrade latency in front of the service, not Colyseus itself).
- **Monitor signature:** `colyseus-seat-expired` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`.

---

## 🟢 `Uncaught signal: 10, pid=…, tid=…, fault_addr=0.` (three-ws-redis-proxy ONLY) — `redis-proxy-srh-crash`

- **Source:** the pinned third-party image `hiett/serverless-redis-http:0.0.10`
  (SRH, the Upstash-protocol HTTP proxy in front of Redis) running as
  `three-ws-redis-proxy`.
- **What it means:** the SRH runtime aborts sporadically (observed ~3x/day) and
  Cloud Run restarts the instance. `minScale 2` keeps a warm sibling serving
  during the restart, and the API's cache layer rides the blip via its circuit
  breaker + in-memory fallback (see §cache above) — healthz `cache` stays `ok`
  through these events, so there is no user impact at the observed rate.
- **Resolve:** 🟢 nothing required day-to-day. The durable fix is bumping the
  SRH image tag on `three-ws-redis-proxy`, which changes a running binary and
  therefore waits for owner approval like any deploy. Investigate only if the
  crash rate climbs to many per hour or healthz `cache` degrades.
- **Scope note:** the monitor classifies this **only** for
  `three-ws-redis-proxy`. An identical `Uncaught signal` line from any other
  service stays `investigate` — do not generalize this signature.
- **Monitor signature:** `redis-proxy-srh-crash` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`
  (service-scoped via its `services` field).

---

## 🟢 `Truncated response body. Usually implies that the request timed out...` (cryptocurrency-cv ONLY): `ccv-sse-stream-timeout`

- **Source:** Cloud Run itself (`run.googleapis.com/varlog/system`), on the
  `cryptocurrency-cv` service. The service's source lives in its own
  repository, `nirholas/cryptocurrency.cv`.
- **What it means:** `/api/news/stream` is a Server-Sent Events feed. A client
  holds it open until Cloud Run's 300 s request timeout closes the response,
  and Cloud Run logs every response it closes that way. Measured 2026-10-08:
  12 of 12 sampled lines joined by `trace` to a `GET /api/news/stream` request
  that ran 300.99 to 301.00 s, about one every two minutes. Browsers'
  `EventSource` reconnects on its own, so the reader sees an unbroken feed.
- **Resolve:** 🟢 nothing required. To confirm a line, join it to its request:
  `gcloud logging read 'trace="<trace from the warning>" httpRequest:*' --freshness=24h --format='value(httpRequest.requestUrl,httpRequest.latency)'`.
  Investigate only if a trace lands on a route that is not a stream.
- **Scope note:** classified **only** for `cryptocurrency-cv`. The same line
  from any other service stays `investigate`, because there it can mean a
  handler that never finished its response.
- **Monitor signature:** `ccv-sse-stream-timeout` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`
  (service-scoped via its `services` field).

---

## 🟢 `[fees] pump.fun unavailable (...); answering from the cluster` (pumpfun-creator-rewards ONLY): `creator-rewards-onchain-fallback` (§creator-rewards-onchain-fallback)

```
[fees] pump.fun unavailable (pump.fun returned a Cloudflare bot challenge (403)); answering from the cluster
```

- **Source:** `lib/pump.js` in the separate `nirholas/pumpfun-creator-rewards`
  repository (commit d95d680). pump.fun's Cloudflare bot challenge answers
  every pump.fun API host with a 403 "Just a moment..." page, from Cloud Run
  and from developer machines alike.
- **What it means:** `/api/fees` answered from the Solana cluster instead:
  the creator comes from the bonding curve account, unclaimed fees from the
  creator vault balance above rent plus the PumpSwap WSOL vault, and name,
  symbol, image and market cap from DexScreener. Claimed and total-earned show
  as unavailable. Same upstream family as `pump-coin-lookup-upstream-502`.
- **Investigate only if:** `/api/fees` itself answers 5xx for a mint or wallet
  query. A username query has no on-chain fallback and answers a one-line 503
  with `Retry-After: 30`, which is expected.
- **Added:** 2026-11-10, replacing a 502 that copied the challenge HTML into
  the error body.

---

## 🟢 HTTP 503 on `/api/fees`, `/api/earnings` (pumpfun-creator-rewards ONLY): `creator-rewards-username-blocked-503` (§creator-rewards-onchain-fallback)

```
HTTP 503 GET /api/fees?q=<username>   {"error":"pump.fun APIs unavailable: ... usernames and social handles cannot be resolved without pump.fun, retry shortly ..."}
```

- **Source:** `api/fees.js` and `api/earnings.js` in the separate
  `nirholas/pumpfun-creator-rewards` repository. While pump.fun's Cloudflare
  challenge is up, a username or social-handle lookup cannot be resolved (only
  mints and wallets have the on-chain fallback above), so the handler answers
  its designed 503 with `Retry-After: 30`.
- **A crawler's literal docs placeholder** (`q=<mint|wallet|username>`, seen
  2026-11-15) used to land here too, which read as an outage. It is not an
  identifier, so since commit `5a784dc` of that repository both handlers answer
  400 without any upstream call (`invalidLookupQuery` in `lib/pump.js`).
  That commit is local until the repository is pushed and the service
  redeployed; until then the placeholder keeps 503ing.
- **Investigate only if:** a mint or wallet query answers 503, or username 503s
  persist after `curl -sI https://frontend-api-v3.pump.fun/users/x | grep
  cf-mitigated` stops showing `challenge`. Only status 503 matches; a 502 or
  500 stays loud.
- **Monitor signature:** `creator-rewards-username-blocked-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`.

---

## 🟢 `Container terminated on signal 11.` on `model-triposg` (triposg-teardown-sigsegv)

```
INFO     Finished server process [1]
         malloc_consolidate(): unaligned fastbin chunk detected
WARNING  [model-triposg] Container terminated on signal 11.
```

- **What it means:** the server already drained and exited ("Application
  shutdown complete", "Finished server process"); one to three seconds later a
  native heap abort in interpreter teardown (the GPU worker's torch/CUDA
  extension destructors) kills the process. Cloud Run is scaling the instance
  in, so no job is in flight. Measured 2026-11-15: 50 occurrences in 14 days
  (9, 22, 18, 1 per day for 2026-11-12 through 2026-11-15), all revision
  `model-triposg-00009-z8b`, every one preceded by the same four shutdown
  lines. Not a job crash, so it is not the `gpu-worker-sigkill` OOM.
- **Investigate only if:** the signal-11 line is NOT preceded by "Finished
  server process" on the same instance (that would be a crash inside a job), or
  a job record is orphaned right after it.
- **Optional hardening (not done, needs a worker rebuild):** call `os._exit(0)`
  at the end of the app lifespan shutdown so teardown never reaches the
  allocator abort.
- **Monitor signature:** `triposg-teardown-sigsegv` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`,
  scoped to `model-triposg`.

---

## 🟢 `[news] <feed> unavailable: ...` (crypto-data-aggregator ONLY): `cda-news-feed-unavailable` (§cda-news-feed-unavailable)

```
[news] PANews unavailable: timeout after 8000ms (serving 20 last-good items)
```

- **Source:** `src/lib/rss-fetch.ts` in the separate crypto-data-aggregator
  repository (commit 81ca589), used by `crypto-news.ts` and
  `international-sources.ts`. Every feed fetch has a deadline; a failure logs
  this one line and serves that feed's last good items for up to six hours.
- **What it means:** one publisher's feed was slow or down. Before the fix the
  edge sandbox logged a full `TypeError: fetch failed` stack per failed feed
  per request, and six feeds (8btc, jinse, odaily, coindeskjapan, and the jp and
  es cointelegraph feeds) were permanently gone.
- **Investigate only if:** the same feed name repeats across sweeps for more
  than a day. The publisher has probably retired it; replace its URL in
  `src/lib/crypto-news.ts` or `src/lib/international-sources.ts`.
- **Added:** 2026-11-10.

---

## 🟢 `Truncated response body. Usually implies that the request timed out...` (clink-fun ONLY): `clink-mcp-stream-timeout`

- **Source:** Cloud Run itself (`run.googleapis.com/varlog/system`), on the
  `clink-fun` service (serves https://paired.exchange). Its image
  (`clink/web`) builds from its own repository, not this one.
- **What it means:** `/mcp` is an MCP streamable-HTTP endpoint. A client holds
  the connection open until Cloud Run's 300 s request timeout closes the
  response, and Cloud Run logs every response it closes that way. Measured
  2026-10-11: 4 of 4 sampled lines joined by `trace` to a `GET /mcp` request
  that ran 300.99 to 301.00 s, status 200, user agent `rokmcp-collector/0.2`.
  MCP clients reconnect on their own, so this is not a dropped session.
- **Resolve:** 🟢 nothing required. To confirm a line, join it to its request:
  `gcloud logging read 'trace="<trace from the warning>" httpRequest:*' --freshness=24h --format='value(httpRequest.requestUrl,httpRequest.latency)'`.
  Investigate only if a trace lands on a route that is not `/mcp`.
- **Scope note:** classified **only** for `clink-fun`. The same line from any
  other service stays `investigate`, because there it can mean a handler that
  never finished its response.
- **Monitor signature:** `clink-mcp-stream-timeout` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`
  (service-scoped via its `services` field).

---

## 🔴 5xx fan-out across `/api/forge`, `/api/gpt-forge`, `/api/glb`, avatars, `/api/3d/inspect`, `/api/print/quote`, `/cdn/*`, `/api/render/*`, `/api/animations/clips/<id>`, `/api/avatar/render`, `/api/avatar/capabilities`: `r2-downstream-5xx` (§r2-downstream)

- **Source:** every route that reads or writes through
  [api/_lib/r2.js](../../api/_lib/r2.js) (`api/forge.js`, `api/gpt-forge.js`,
  `api/objects/library.js`, `api/avatars/[id].js`), the entire `/cdn/*`
  namespace (routed by `vercel.json`'s single `/cdn/(.+)` catch-all to
  [api/cdn-object.js](../../api/cdn-object.js), which always reads R2; no
  subpath is an exception), two generic caller-supplied-URL fetch tools
  (`api/print/quote.js`, `api/3d/inspect.js`, 502 `fetch_failed`) that happen
  to be fetching R2-hosted GLBs in practice because forge/gpt-forge persist
  generated models there, and (added 2026-10-12) the avatar-render family that
  fetches an avatar's own `model_url` through `fetchModel`/`getObjectBuffer`
  instead of `api/_lib/r2.js`: `api/render/animate.js` (502 `render_failed`),
  `api/render/glb.js` and `api/render/avatar-clip.js` (502, same lib), and
  GET `api/animations/[id].js` (`/api/animations/clips/<id>`, 502
  `storage_error` from `getObjectBuffer`). Added 2026-10-25: `api/avatar/render.js`
  (502 `render_failed` from `avatar-render.js`'s `renderAvatarImage`) and
  `api/avatar/capabilities.js` (502 `fetch_failed` from
  `avatar-capabilities.js`'s `inspectGlbCapabilities`), the same
  avatar.model_url fetch pattern under two more public route names.
- **What it means:** Cloudflare R2 unreachable (healthz `object_storage`
  `down`/`degraded`, tracked at
  [production-100-OWNER-ACTIONS.md](../../prompts/finish/_context/production-100-OWNER-ACTIONS.md)
  row 36) fans out into 5xx on this whole family at once with zero matching
  app-level crash logs, because each handler returns a clean upstream-failure
  status rather than throwing. Triage-lane sweep 2026-10-11 saw all nine
  original routes fire together inside the same window; the 2026-10-12 sweep
  reproduced it live for `/api/render/animate` by curling the failing
  avatar's own `model_url` (`https://pub-<account>.r2.dev/u/<owner>/<slug>.glb`)
  directly and getting the same `403` Cloudflare answers for every other
  route in this family. 2026-10-13 (order 400): this was previously described
  as a flap (many `RESOLVED` events minutes apart); re-measurement found a
  35-plus-hour unbroken `DOWN` streak since the last resolve at
  2026-10-11T06:55:05Z (60-plus hours and still ongoing by the time this note
  was written), with the public `*.r2.dev` fallback domain also edge-blocked
  (Cloudflare-branded 403) and `/cdn/*`'s own signed-read-then-public-fallback
  therefore 502ing on both legs at once. Treat a live recurrence as a
  sustained outage, not a flap, until row 36 says otherwise. Order 400 also
  added one bounded retry (200-500ms backoff, inside a single
  `gatherObjectStorageHealth()` call) so a single transient blip no longer
  pages as `DOWN`, and routed most generated thumbnail/GLB URLs returned by
  the API through `/cdn/` instead of a raw `*.r2.dev` URL, so a future
  single-leg flap (only the signed path or only the public domain degraded)
  gets `/cdn/`'s existing failover instead of no protection at all.
- **Resolve:** check healthz first:
  `curl -s https://three.ws/api/healthz | jq '.subsystems.subsystems[] | select(.name=="object_storage")'`.
  `down`/`degraded` confirms this family and the fix is the owner-side
  Cloudflare dashboard check in row 36. If `object_storage` reads `ok`,
  stop treating this as one signature and read the specific route's handler:
  the R2-direct routes point at a real credential/bucket problem, the
  fetch-tool and avatar-render routes point at whatever host the sample URL
  actually names (confirm it is really `.r2.dev` before blaming R2).
- **Monitor signature:** `r2-downstream-5xx` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.
  Regression-covered in
  [tests/gcp-triage.test.js](../../tests/gcp-triage.test.js) ("classifies an
  animated-render R2 fetch failure..." / "...a clip-detail R2 fetch
  failure..." / "...an avatar-render R2 fetch failure..." / "...an
  avatar-capabilities R2 fetch failure...").
- **Worker-side app-log variant (same outage, different shape):** a GPU/mesh
  worker that routes a caller-supplied model URL through
  `worker_security.py`'s `fetch_remote_bytes` (`remesh-service` confirmed
  2026-10-15; any worker vendoring that module can hit it) logs a Python
  traceback ending in `httpx.HTTPStatusError: Client error '403 Forbidden'
  for url 'https://pub-<account>.r2.dev/...'` when the fetched model lives on
  R2's public `.r2.dev` domain during the flap. The worker already catches
  this cleanly (`safe_error` marks the task `failed` with an opaque message;
  the traceback is logged for operators only, not an unhandled crash). This
  also exposed a real bug in the monitor itself: `buildFindings` was cutting
  its app-log classification sample to the first 400 bytes of the message, so
  the one line that names the fault in a multi-frame traceback (always last)
  never reached `classify()`, and every such hit fell through to
  `investigate` instead of this already-tracked `owner` signature. Fixed
  2026-10-15 with a `headTail()` helper that keeps both ends of an
  over-budget message. Regression-covered in
  [tests/gcp-triage.test.js](../../tests/gcp-triage.test.js) ("classifies a
  GPU worker R2 .r2.dev 403 traceback as the r2-downstream family").

---

## 🟢 HTTP 503 `/api/trenches`: `pulse-not-deployed-503` (§pulse-not-deployed)

- **Source:** [api/trenches.js](../../api/trenches.js), a read-only proxy to
  the `services/pulse` market-intelligence service over `PULSE_URL`.
- **What it means:** `pulse` has never been deployed (`gcloud run services
  list` has no `pulse` entry, `PULSE_URL` is unset), so every request answers
  the designed 503 `pulse_offline` ("Pulse is not configured on this
  deployment"). Nothing in code is broken.
- **Resolve (owner, deploy):** stand up the `pulse` Cloud Run service (its own
  Cloud SQL `DATABASE_URL`, dedicated `SOLANA_WS_URLS`) per the "Deploy
  (owner-gated)" section of [docs/trenches.md](../trenches.md). Until then,
  🟢 nothing required.
- **Monitor signature:** `pulse-not-deployed-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🟡 HTTP 503 `/api/health`: `wallet-rollup-503` (§wallet-rollup)

- **Source:** [api/health.js](../../api/health.js) via
  [api/_lib/health-probes.js](../../api/_lib/health-probes.js)'s
  `gatherHealth()`, which folds exactly four probes (`database`, `rpc`,
  `worker`, `wallet`) and answers 503 on the worst one.
- **What it means:** read the body
  (`curl -s https://three.ws/api/health`) to see which probe is `down`. If it
  is `wallet` with `three_token_rail` down, that is
  `THREE_TREASURY_WALLET` or `THREE_QUOTE_SECRET` unset on the service (row
  23). Holder rewards and buybacks are closed products, so no rewards wallet
  is needed. If it is `rpc`, that is the
  paid Solana RPC lane exhaustion (row 24, see "Every paid Solana RPC lane
  exhausted at once" above).
- **Resolve:** nothing to fix in code unless a probe other than
  `wallet`/`rpc` is the one reporting `down`; those two are both pre-existing
  owner decisions.
- **Monitor signature:** `wallet-rollup-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🔴 5xx on `/api/vision`, `/api/tts/synthesize`, `/api/v1/ai/text-to-3d`: `three-ws-ai-providers-unavailable-5xx` (§three-ws-ai-providers-unavailable)

- **Source:** `/api/vision`, `/api/tts/synthesize` and `/api/v1/ai/text-to-3d`
  each walk a provider chain (NVIDIA, then Vertex Gemini, then OpenAI) and
  answer an honest 502/503 when every rung fails. Mirrors
  `ccv-ai-providers-unavailable-503` above, for this repository's own AI
  routes. `/api/v1/ai/text-to-3d` pins the NVIDIA NVCF TRELLIS rung
  specifically (added 2026-10-15 after a deep sweep found 3 `lane_error` 502s
  with no app-level crash log, matching this family).
- **What it means:** the GCP billing hold ("Lightning dunning decision is
  deny") on `aerial-vehicle-466722-p5` blocks the Vertex/Gemini rung (row 20)
  and the OpenAI key is dead (row 6), leaving only the NVIDIA rung, which the
  `forge_generation` health sensor shows intermittently failing on free-tier
  NVCF capacity.
- **Resolve (owner, billing/credential):** restoring either billing-held
  provider clears this family. Nothing to fix in code: same pattern as
  `ccv-ai-providers-unavailable-503`, just a different repository's routes.
- **Monitor signature:** `three-ws-ai-providers-unavailable-5xx` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🔴 HTTP 503 `/api/chat`: `chat-fallback-chain-exhausted-503` (§chat-fallback-chain-exhausted)

- **Source:** `/api/chat`'s failover chain (groq, then every openrouter
  sibling, then nvidia, then the `vertex-gemini` anchor) answers 503
  `rate_limited` only once every rung including the anchor has failed
  ([api/chat.js](../../api/chat.js), the final branch around line 936). The
  `vertex-gemini` anchor is deliberately exempt from the fallback cooldown and
  the `MAX_FALLBACK_ATTEMPTS` cap specifically so a healthy anchor should never
  let chat 503 (see `buildFallbackChain` in the same file).
- **What it means:** added 2026-10-24 after a deep sweep found 21 `/api/chat`
  503s in 6h. Traced one occurrence end to end via `npm run logs`: groq 429,
  every openrouter sibling 429, nvidia 404 ("Function ... Not found for
  account"), then the vertex-gemini anchor 403 on the same GCP billing dunning
  hold ("Lightning dunning decision is deny" on `aerial-vehicle-466722-p5`,
  row 20) that blocks the anchor for `three-ws-ai-providers-unavailable-5xx`
  above. With the anchor itself billing-blocked there is nothing left to fail
  over to. The nvidia 404 is a separate, narrower signal: that `NVIDIA_API_KEY`
  account has lost access to the configured NIM function server-side (not a
  stale model id in this repo; the model string is unchanged and groq's prior
  429 already shows free-tier demand, not a routing bug, is the bottleneck).
- **Resolve (owner, billing/credential):** restoring the Vertex billing hold
  (row 20) clears this family the same way it clears
  `three-ws-ai-providers-unavailable-5xx`. Separately, check the NVIDIA NIM
  account behind `NVIDIA_API_KEY` at the build.nvidia.com console if the 404
  "Not found for account" line persists; that is an upstream account-state
  check, not a code fix. Nothing to fix in code unless a *new* rung (not
  groq/openrouter/nvidia/vertex-gemini) is the one failing.
- **Monitor signature:** `chat-fallback-chain-exhausted-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🔴 HTTP 502 `/api/3d/generate`: `forge-image-ladder-exhausted-502` (§forge-image-ladder-exhausted)

- **Source:** `/api/3d/generate` self-calls `/api/forge`, whose reference-image
  step ([api/_lib/forge-reference-image.js](../../api/_lib/forge-reference-image.js))
  tries Vertex (model id from [api/_lib/image-model.js](../../api/_lib/image-model.js):
  `gemini-3.1-flash-image`, with `gemini-2.5-flash-image` tried only when Vertex
  says the primary is not served), then falls through to the text-to-image ladder
  ([api/_mcp3d/text-to-image.js](../../api/_mcp3d/text-to-image.js)): NIM FLUX,
  HF fal-ai, HF WaveSpeed (nscale until 2026-11-25), keyless Pollinations,
  Replicate. A 502 means every rung the request reached failed.
- **What it means:** root-caused on 2026-10-12. Vertex 403s on the GCP billing
  dunning hold (row 20); HF fal-ai and HF nscale both 402 "no remaining
  credits" (a separate credit pool from the LLM lanes' `HF_TOKEN` usage in
  row 6, needs its own funding, see OWNER-ACTIONS). Before the 2026-10-12 fix
  ("stop the Vertex billing hold and HF credit exhaustion from re-paying their
  own timeout on every image request"), none of those three dead lanes had a
  circuit breaker, so every request re-paid their full timeouts before ever
  reaching Pollinations, often blowing the shared ladder budget before
  Pollinations ran at all, which is what turned an owner-gated billing/credit
  issue into a request-killing 502 storm instead of a quiet fallback to the
  free lane.
- **Resolve (owner, billing/credential):** fund the Vertex billing hold (row
  20) and/or top up the HF Inference Providers credit balance (fal-ai,
  nscale). Either one clears most of this family; both together clear it.
  Nothing further to fix in code unless a *new* rung fails, or Pollinations
  itself starts failing with no paid Replicate token configured as a backstop:
  check `npm run logs -- -s three-ws-api --app --since 1h --grep "falling
  back"` for which rung is actually down before assuming it is the same two
  causes above.
- **2026-12-20, HF credit cleared:** the owner bought HF PRO for the
  `three-ws` account and prod's `HF_TOKEN` was switched to that account's
  token (it had been a token of a free account). The router answered 200 for
  WaveSpeed on the same day, after 178 consecutive 402s on that rung. If the
  HF rungs 402 again, the PRO monthly included credit is spent: check the
  token's account first (`whoami-v2`: `name` `three-ws`, `isPro` true), then
  the usage on huggingface.co/settings/billing.
- **Monitor signature:** `forge-image-ladder-exhausted-502` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🟢 HTTP 502 `/api/kol/trades`: `kol-trades-upstream-502` (§solana-rpc)

`api/kol/trades.js` answers a designed 502 with `Retry-After: 15` when `fetchKolTrades()` fails and no last-good copy exists for the mint. It fires in the same bursts as the holders 503 while every Solana RPC lane cools down (healthz `rpc_lanes`). No action; investigate only if it persists after `rpc_lanes` reads ok.

## 🟢 HTTP 502 `/api/social/sentiment-pulse`: `sentiment-pulse-pumpfun-502` (§pump-trending-upstreams)

By design (`api/social/sentiment-pulse.js`): a pump.fun outage with no caller-supplied texts answers 502 `upstream_unavailable`. Recovers when pump.fun answers.

## 🟢 HTTP 5xx on `three-ws-redis-proxy`: `redis-proxy-upstash-timeout` (§redis-proxy)

2026-10-23 22:33Z burst: the proxy's `GenServer.call` to Upstash timed out (`SET rpccool:v1`). The API's cache and rate limiter fall back to Postgres/in-memory and healthz `cache` stays ok, so nothing user-facing breaks. Investigate only if it outlasts a burst. See also `redis-proxy-srh-crash` and the optional dedicated cache store in the owner checklist.

## 🟢 HTTP 503 `/api/agents/<id>/solana/networth`: `agent-networth-rpc-unavailable-503` (§solana-rpc)

- **Source:** `handleNetWorth()` in
  [api/agents/solana-wallet.js](../../api/agents/solana-wallet.js). Its
  hold-last-state contract serves a stale last-known-good snapshot when a
  live balance read fails; this 503 fires only when there is no snapshot to
  fall back to yet, meaning every RPC path is down for a wallet this endpoint
  has never read successfully.
- **What it means:** same root cause as `holders-rpc-exhausted-503` above
  (see "Every paid Solana RPC lane exhausted at once"), a different route
  hitting the same quota exhaustion (row 24). The handler returns 503 with
  `Retry-After: 15` rather than inventing a balance.
- **Resolve:** check healthz `rpc_lanes`/`helius` first; this fires in the
  same bursts as `holders-rpc-exhausted-503` while every paid Solana RPC lane
  cools down. Investigate only if it persists after `rpc_lanes` reads `ok`.
- **Monitor signature:** `agent-networth-rpc-unavailable-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), `self-healing`.

---

## 🟡 HTTP 5xx `cryptocurrency-cv` `/api/whales`: `ccv-whales-500` (§cryptocurrency-cv-separate-repo)

- **Source:** `cryptocurrency-cv`'s `/api/whales`. Its source lives in its own
  repository (`nirholas/cryptocurrency.cv`), not this one, so a crash there
  cannot be fixed from this checkout regardless of root cause.
- **What it means:** root-cause with
  `npm run logs -- -s cryptocurrency-cv --errors --app --since 6h`. If the
  cause matches the already-tracked AI-provider billing hold (see
  §ccv-ai-providers-unavailable above), no further action here; otherwise
  file it against the `cryptocurrency.cv` repository.
- **Resolve:** out of scope for this repository by design. Scoped to
  `status >= 500` only; a 429 on the same route falls back to the default
  `self-healing` classification, not this signature.
- **Monitor signature:** `ccv-whales-500` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.

---

## 🟢 WARNING `invalid_permit2_spender` on `sperax-x402-facilitator`: `sperax-facilitator-invalid-permit2-spender`

- **Source:** `sperax-x402-facilitator`, a third-party-operated Cloud Run
  service in this GCP project. `gcloud run services describe
  sperax-x402-facilitator` shows `creator`/`lastModifier` `nich@sperax.io` and
  an image built outside `three-ws-build@`; its source is not in this
  repository.
- **What it means:** a caller presented a Permit2 spender address the
  facilitator does not recognize for the asset/network pair, a client-side
  integration mismatch. The facilitator answers the caller with the
  verify-failed result itself; this is not a crash and needs no retry on our
  side.
- **Resolve:** 🟢 nothing required here. If x402 settle volume through this
  facilitator drops, forward the sample payload to `nich@sperax.io`.
- **Monitor signature:** `sperax-facilitator-invalid-permit2-spender` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`,
  scoped to `sperax-x402-facilitator`.

---

## 🟡 `alerts_push` degraded, `[alerts] <channel> delivery failed`, `[alerts] digest email failed`

- **Source:** [api/_lib/alerts.js](../../api/_lib/alerts.js) (routing and
  transports), [api/_lib/alert-channels.js](../../api/_lib/alert-channels.js)
  (channel config), the `alerts_push` row of `/api/healthz` `subsystems`, and
  the hourly digest cron [api/cron/ops-alerts-digest.js](../../api/cron/ops-alerts-digest.js).
- **How alerts travel:** every `sendOpsAlert()` upserts one `ops_alerts` row per
  signature (always on). Push is by severity:

  | Severity | Telegram | Email |
  |---|---|---|
  | `critical` (🚨, CRITICAL, LEAK, COMPROMISED, halted) | every time it fires | every time it fires |
  | `warn` (everything else) | once per signature per hour | in the hourly digest only |
  | `info` (ℹ️) | never | never |

  Each channel has its own 20-per-hour ceiling, then one "throttled" notice, so
  a Telegram storm never silences email. The digest runs at minute 7, groups
  the last hour's unacknowledged warn rows by title with counts, and names the
  oldest unresolved non-info row; it sends at most once per clock hour, and a
  failed send is retried by the next tick.
- **What `alerts_push` degraded means:** production has neither
  `OPS_ALERT_EMAILS` (with `RESEND_API_KEY`) nor `TELEGRAM_BOT_TOKEN` +
  `TELEGRAM_ALERTS_CHAT_ID`. Alerts are recorded but reach nobody until someone
  queries `ops_alerts`. The row's `missing` lists the exact vars and `hint` the
  exact command. Entries in `OPS_ALERT_EMAILS` that are not addresses are named
  in the detail and dropped.
- **What `[alerts] <channel> delivery failed: …` means:** the provider rejected
  or never answered one push (Telegram after fetchUpstream's retry, or Resend's
  error, e.g. `resend: API key is invalid`). The alert is still in
  `ops_alerts`. `[alerts] digest email failed` is the same for the digest; the
  cron answers `{ sent: false, reason: "send_failed" }` and retries next hour.
- **Resolve:**

  ```bash
  gcloud run services update three-ws-api --region us-central1 \
    --project aerial-vehicle-466722-p5 --update-env-vars OPS_ALERT_EMAILS=<ops address>[,<another>]
  # then prove real delivery (fixed, labelled test title; nothing written to ops_alerts):
  node --env-file=.env scripts/alerts-self-test.mjs            # every configured channel
  node --env-file=.env scripts/alerts-self-test.mjs --dry-run  # config only
  ```

  Never `--set-env-vars`: it replaces the whole env set.
- **Read the open alerts:**
  `select title, severity, count, first_seen, last_seen from ops_alerts where acknowledged_at is null order by last_seen desc;`

---

## The owner runbook — every fix as an exact command

Everything red/yellow above, condensed to the actions only the owner can take,
each reduced to a copy-paste command. Nothing here is a code change — the code
paths behind every line are already hardened and covered by tests
([tests/x402-ring-invariants.test.js](../../tests/x402-ring-invariants.test.js),
[tests/cache-circuit-breaker.test.js](../../tests/cache-circuit-breaker.test.js),
[tests/cache-store-routing.test.js](../../tests/cache-store-routing.test.js),
[tests/cron-storage-backoff.test.js](../../tests/cron-storage-backoff.test.js)).
Apply the env writes to the `three-ws-api` Cloud Run service with
`gcloud run services update`; each write rolls out a new revision, so they take
effect as soon as that revision is serving traffic.

### 1. 🔴 World — stop every visitor having build rights (do this first)

The fail-closed patch ([deploy/world/patches/0003-fail-closed-without-admin-code.patch](../../deploy/world/patches/0003-fail-closed-without-admin-code.patch))
is already in the repo; it just isn't live on the running revision. One script
generates the secret, rebuilds, redeploys, and polls `/status` until it reports
`protected:true` (needs Cloud Run / Secret Manager / Cloud Build on project
`aerial-vehicle-466722-p5`):

```bash
bash deploy/world/apply-hardening.sh   # prints the admin code once — store it in a password manager
```

### 2. 🔴 x402 ring — pause cleanly, or finish arming

```bash
# Pause quietly (recommended unless you're actively going live) — kills the hourly guard alert:
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 --update-env-vars X402_AUTONOMOUS_ENABLED=false
# …or finish arming (moves real USDC) per docs/x402-ring-economy.md guard-env section.
```

### 3. 🟡 Neon — stop the write-crons preflight-skipping at the storage cap

DB sat at 593 MB vs the 470 MB high-water in the 2026-07-05 export, so
`launcher-tick`, `coin-intel-observe`, `smart-money-rollup`, `recompute-reputation`,
and `intel-learn` were skipping. Pick the lever that matches your Neon plan:

```bash
# (a) If your branch's real cap is well above 470 MB, raise the high-water to match
#     (must stay under the real Neon cap):
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 --update-env-vars DB_RETENTION_HIGH_WATER_MB=900
# (b) …or shed the pump.fun firehose faster (keeps the branch smaller):
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 \
  --update-env-vars PUMP_INTEL_RETENTION_DAYS=7,PUMP_INTEL_MIN_RETENTION_DAYS=2
# (c) Best durable fix: bump the Neon compute/storage plan in the Neon dashboard.
```

### 4. 🟡 Replicate — restore the paid forge lane (clears the two 502s)

Add credit at `replicate.com/account/billing`. The free NVIDIA NIM + HF lanes
keep serving meanwhile; paid credit brings back the high-fidelity TRELLIS lane.

### 5. 🟡 Upstash / Helius — kill the redis-timeout and 429 warnings (optional)

```bash
# A same-region dedicated cache store ends the 'redis SET failed' flood:
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 \
  --update-env-vars UPSTASH_CACHE_REST_URL=<url>,UPSTASH_CACHE_REST_TOKEN=<token>
# …or just give a distant store more headroom:
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 --update-env-vars CACHE_REDIS_CMD_TIMEOUT_MS=5000
# Helius 429s: raise the plan/quota in the Helius dashboard (public-RPC fallback covers the gap).
```

---

## 🟢 HTTP 503 `/api/crypto/due-diligence` - `due-diligence-rpc-exhausted-503` (§due-diligence-503)

```
HTTP 503 GET /api/crypto/due-diligence?address=<mint>   body: {"error":"upstream_unavailable","retry_after":15}
```

- **Source:** [api/crypto/due-diligence.js](../../api/crypto/due-diligence.js) answers
  its designed `503 upstream_unavailable` + `Retry-After: 15` when
  `getTokenDueDiligence()` returns a non-`ok` status, meaning the chain reads
  failed outright. It never returns a partial or invented report.
- **What it means:** every paid Solana RPC lane is cooling (healthz `rpc_lanes`
  degraded; see "Every paid Solana RPC lane exhausted at once" above). Seen
  2026-11-19, 18 hits over 44 minutes from one paper-trading client
  (`memedesk-paper-sim/1.0`), with no matching app log line because the handler
  answers it deliberately instead of throwing. Same family as the holders and
  bonding routes.
- **Resolve:** 🟢 nothing in code. Investigate only if it persists after
  `rpc_lanes` reads ok.
- **Monitor signature:** `due-diligence-rpc-exhausted-503` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `self-healing`.

---

## 🟢 HTTP 503 `/api/sdp/*` - `sdp-unconfigured-503` (§sdp-unconfigured)

```
HTTP 503 GET /api/sdp/v1/wallets   body: {"error":"not_configured"}
```

- **Source:** [api/_lib/sdp.js](../../api/_lib/sdp.js) `sdpRequest()` fails closed
  with a 503 when `SDP_API_KEY` is unset (never a fake success), and
  [api/sdp/[...path].js](../../api/sdp/%5B...path%5D.js) turns it into a designed
  `503 not_configured`. Before 2026-11-19 it escaped as an `[api] unhandled`
  stack trace and a Sentry event per request.
- **What it means:** the key was never provisioned on `three-ws-api`. The surface is
  admin-only (`requireAdmin`), so no user path is broken. Seen 2026-11-19 20:33 UTC
  from an admin curl probe of `/wallets`, `/wallets/configs`, `/wallets/aggregate`
  and `/projects`.
- **Resolve (owner, credential):** provision an SDP key, then
  `gcloud run services update three-ws-api --region us-central1 --update-env-vars SDP_API_KEY=<key>`.
- **Monitor signature:** `sdp-unconfigured-503`, classified `owner`.

---

## 🟢 HTTP 503 `/api/cad` - `cad-unconfigured-503` (§cad-unconfigured)

```
HTTP 503 POST /api/cad   body: {"error":"cad_unavailable"}
```

- **Source:** [api/cad.js](../../api/cad.js) `handleGenerate` throws the designed
  `CadForgeError('cad_unavailable', ..., 503)` when `cadAvailable()` is false:
  `GCP_CAD_FORGE_URL` plus a worker key (`CAD_FORGE_KEY` or
  `GCP_RECONSTRUCTION_KEY`), and database plus object storage, must all be
  configured. `GCP_CAD_FORGE_URL` is not set on the Cloud Run service (checked
  2026-11-19), so the builder is off by deployment, not by fault. A design is
  never fabricated.
- **Resolve (owner):** deploy `workers/cad-forge`, then set `GCP_CAD_FORGE_URL` and
  its key with `--update-env-vars`.
- **Monitor signature:** `cad-unconfigured-503`, classified `owner`.

---

## 🔴 model-rig `HTTPStatusError: Client error '404 Not Found' for url 'https://pub-*.r2.dev/...'` - `worker-r2-public-404` (§worker-r2-public-404)

```
File "/app/main.py", line 212, in _run_task
    mesh_bytes = await fetch_remote_bytes_async(client, mesh_gcs_url)
httpx.HTTPStatusError: Client error '404 Not Found' for url 'https://pub-<account>.r2.dev/u/<owner>/draft-<slug>/<file>.glb'
```

- **Source:** the rerig request handed the worker a raw public-bucket URL. While
  the R2 credential is rejected, writes divert to the GCS fallback bucket, where
  that URL does not exist (and the raw `.r2.dev` domain no longer serves objects
  anyway), so the worker's fetch 404s and the task is marked failed cleanly.
  Seen 2026-11-19 16:21 and 20:47 UTC.
- **Code fix (done):** `4513b59b2` adds `workerReadableUrl()` in
  [api/_lib/r2.js](../../api/_lib/r2.js) and applies it to every worker request
  body in [api/_providers/gcp.js](../../api/_providers/gcp.js), rewriting bucket
  URLs to the first-party `/cdn/<key>` proxy that reads the fallback. Production
  ran `559f73663`, which predates it.
- **Resolve:** deploy a build containing `4513b59b2`, and restore the R2
  credential (see the r2-credential section). A recurrence after that deploy is a
  regression: find the caller that bypasses the gcp.js provider.
- **Monitor signature:** `worker-r2-public-404` in
  [scripts/gcp-triage.mjs](../../scripts/gcp-triage.mjs), classified `owner`.
