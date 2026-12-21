# Background generation and completion notifications

Forge generations are server-tracked to completion. You can start a generation
on [/forge](https://three.ws/forge), close the tab, and the platform finishes
the job, saves the model to your gallery, and tells you when it's ready.

## What the user experiences

- **Leave any time.** The generating panel says so explicitly. Navigating away
  or closing the tab does not lose the job.
- **Come back, pick up where you left off.** Returning to `/forge` within 50
  minutes resumes the live progress view for the in-flight job (honest elapsed
  timer included), even if you left while the request was still being sent. A
  job that finished while you were away opens on the result with a "Finished
  while you were away" chip. The finished model also appears in the on-page
  gallery on any later visit, on any device signed in to the same account.
- **One click, one generation.** A double click, a held Enter, an Enter pressed
  again mid-run, or a second tab submitting the same request all join the one
  generation already running instead of starting (and charging) a second.
- **A dropped connection is not a failure.** Going offline, a tunnel, or a
  sleeping phone pauses the page with an "offline" note; it picks the same job
  back up when the network returns.
- **Get notified.** Signed-in creators receive a notification when a
  generation finishes unattended: the bell inbox and Web Push fire with a link
  straight to the model, and an email goes out with a preview image. Failures
  notify on the same channels, email included, with a **Try again** link that
  opens the Forge with the prompt and tier filled back in. Each outcome is
  announced once per channel, however many times the finalizer reports it.
  Every channel has its own switch under the **Creations** category in the
  notification preference center, and every email carries a one-click
  unsubscribe for that category. Making a model needs an account, so every
  generation has a signed-in owner to notify.
  The browser also resumes the job from local storage, and the finished model
  is waiting in the gallery.

Attended completions never notify. If the result appeared on your screen, the
platform does not also push, email, or badge you about it.

## How it works

Three cooperating pieces:

1. **Client resume and submit-once** ([src/forge.js](../src/forge.js),
   [src/forge-inflight.js](../src/forge-inflight.js)): the `forge:inflight`
   record in `localStorage` is written **before** the generation POST, holding
   the request body and a fresh `Idempotency-Key`, then upgraded with the signed
   job token once the POST answers. On page load:

   - a record still in its submitting phase replays the same POST under the same
     key. The server (`withForgeIdempotency`,
     [api/_lib/forge-idempotency.js](../api/_lib/forge-idempotency.js)) answers
     the stored job once the first call finished (`idempotent-replayed: true`),
     or `409 idempotency_in_progress` with `retry_after` while it is still
     running, which the page waits out and retries. A reload in the middle of
     the request therefore never creates a second job.
   - a record holding a job token resumes polling it.
   - a record older than `RESUME_WINDOW_MS` (the 45-minute server deadline plus
     a 5-minute margin, so 50 minutes) is dropped: by then the server has
     settled the job either way and it is in the gallery.

   A second tab reads the same record and sends the same key, so two tabs
   submitting the same request get one job. Inside one tab a run gate
   (`createRunGate`) is taken before the first `await`, so a second click or
   key press while a run is starting finds the tab busy, a held key's
   auto-repeat is ignored, and only the run holding the gate clears the busy
   state. The automatic lane hop hands the gate over instead of racing it, and
   Cancel frees it at once.

   The poll loop is built on
   [src/shared/resilient-poll.js](../src/shared/resilient-poll.js), because a
   generation runs for minutes and on a phone the tab is backgrounded, the radio
   drops, and the edge answers the odd 502, none of which mean the job died:

   - its budget is foreground time and outlasts the server deadline
     (`MAX_POLL_MS = RESUME_WINDOW_MS`), and a `queued` answer resets it.
   - a tab hidden for 60 seconds stops polling entirely (`hiddenStreakMs`) and
     parks on `waitUntilVisible()`, then polls at once when the tab is shown or
     focused again. A hidden tab costs no requests.
   - a lost connection keeps backing off (capped at 20 seconds on `/forge`, 30
     in Studio) with no hard failure. The page first says the network is patchy;
     after 90 seconds without a reply it says it is offline, and it clears the
     note on the first answer.
   - the loop stops at `done` or `failed`. The record clears on completion,
     terminal failure, or Cancel, and is **kept** on anything else, so reopening
     `/forge` always finds the job.

   A job that becomes terminal while the user is away (the tab was hidden, or
   the page resumed it on a later visit) shows the result with the "Finished
   while you were away" chip rather than appearing silently.

   A poll answers only for the signed job handle it was given: a wrong or
   tampered token, or another account's job id, reveals nothing
   (`tests/api/forge-poll-privacy.test.js`). A poll for a job past its
   allowance answers `failed` with a reason instead of `running` forever
   (`decideStalledPoll` in
   [api/_lib/forge-job-deadline.js](../api/_lib/forge-job-deadline.js),
   `tests/api/forge-poll-terminal.test.js`).

   Forge Studio ([src/forge-studio/forge.js](../src/forge-studio/forge.js))
   shares all of it: the record written before the POST (under its own key,
   `forge-studio:inflight`, so each page resumes only what it started), the
   once-only POST, the resume on load, the run gate, the hidden-tab pause and
   the transport-aware poll, for the same 50 minutes. When either page's own
   budget runs out it says the model is still being made and keeps the record
   (`stillBeingMadeError`), and Try again checks on that job instead of sending
   a second one. `tests/forge-studio-parity.test.js` pins both pages to the
   resume, the sign-in round trip, the lazy wallet and the touch cinema exit;
   `tests/forge-submit-once-wiring.test.js` pins both pages to the shared
   modules, and `node scripts/forge-duplicate-submit-check.mjs` (against
   `npx vite --port 4186 --strictPort`) proves it in a real browser: a double
   click and an Enter plus a click each send one `POST /api/forge`, and leaving
   and coming back resends only under the same key and body. Every `/api/forge`
   call in that script is answered inside the browser, so it starts no
   generation.

   The homepage chamber ([src/home-forge.js](../src/home-forge.js)) keeps the
   same record under its own key, `forge-home:inflight`: written before the
   POST with an `Idempotency-Key`, upgraded with the job once the POST
   answers, resent under the same key or polled on the next load, with the
   elapsed timer counting from the real start. Its Try again after a lost
   connection or a long run picks that job back up instead of sending a second
   generation, a page that stopped waiting says the model is still being made,
   and Cancel forgets the record (the job still finishes into My creations).
   A signed-out load leaves the record alone and sends nothing.
   `tests/home-forge-resume.test.js` covers each of these against the real
   chamber markup.

   **The rules the key follows on the server**
   ([api/_lib/forge-idempotency.js](../api/_lib/forge-idempotency.js),
   `tests/api/forge-idempotency-race.test.js`):

   - a key belongs to one account (the signed-in user, or the network address
     for an anonymous caller). The same key from another account is its own
     request. A service account acting for X users
     ([Acting for X users](./3d-api.md#acting-for-x-users-service-credentials))
     gets one key space per X user.
   - the same key with a different body is refused with `422
     idempotency_key_reused`, never answered with the other request's job.
   - two sends with one key at the same instant start one job and charge the
     allowance once, including while the first is still painting its reference
     image. The loser of the claim is answered `409 idempotency_in_progress`,
     or the stored answer once it lands.
   - an answer that is not 2xx (a refusal, a 502 before any job existed)
     releases the key, so a retry under it runs.
   - a replay returns the stored answer with `idempotent-replayed: true` and
     never touches the allowance or the GPU again.
   - if the key store itself fails the request still runs (fails open), so an
     outage of the store never blocks generation.

   **Every create endpoint is behind it**, each under its own scope so one
   key cannot collide across tools:

   - `POST /api/forge` (generate and rig) and the developer API
     `POST /api/3d/generate`.
   - the GPU tools: `/api/forge-remesh`, `-stylize`, `-segment`, `-rembg`,
     `-motion`, `-holopart`, `-splat`, `-scene-objects` and `-gameready`
     (`withToolIdempotency`, scope `tool:<name>`,
     `tests/api/forge-tool-idempotency.test.js`).
   - Iterate (`/api/forge-iterate`, scope `iterate`): the inner `/api/forge`
     submit carries a key derived from the caller's own and a seed fixed by it,
     so a resend collects the job the first send started. Both Iterate panels
     key each change through
     [src/shared/iterate-request.js](../src/shared/iterate-request.js): the
     Retry button resends the same key, every new press (Iterate anyway,
     Rebuild the shape, Try again) gets a new one, and a send that meets `409`
     waits as told and collects the result.
   - batch items (`/api/forge-batch`): each item submits under its own key,
     kept across a timed-out submit, a stated wait and an overlapping poll, and
     replaced only when the item is retried after its job ran and failed.
     Starting a second batch while one is open is already refused
     (`409 batch_in_progress`).
   - the ChatGPT clone (`/api/gpt-forge`, scopes `gpt-generate` and
     `gpt-rig`), and the studio MCP client's own timeout resend, which reuses
     the key of the attempt it repeats.

2. **Server-side finalizer** ([api/cron/forge-finalize.js](../api/cron/forge-finalize.js),
   every minute, scheduled in `vercel.json` and fired by
   `/api/cron/scheduler-tick`): the only thing that finishes a job nobody is
   watching. It runs only where something calls that tick. The current production
   server does not call it yet (see Open items in
   [ops/oracle-production.md](./ops/oracle-production.md)), so until it does, an
   unwatched job settles when its creator comes back and the page polls it. The next section follows one such job
   from start to finish; the short version is that every lane that can leave a
   job in progress is polled through its own status call, a finished job is
   completed exactly as the creator's own poll would have completed it, a
   failed one is failed over or failed with a reason, and a job past its
   lane's measured limit is failed with that reason.

   Failures do not dead-end: a failed worker job past the attended polling
   window (13 minutes, so a live browser's own failover is never raced) is
   redispatched unattended to the next healthy lane under the same hop cap as
   the attended path, and an expired NVCF request is resubmitted from the
   inputs stored on the row. NVIDIA NIM is the only text-to-3D lane, so a
   stalled NVCF poll has nowhere to fail over to: once the row is past the
   same 13-minute window it gets exactly one unattended resubmit
   (`decideNvidiaStall`), and an in-flight marker is written before the paid
   submission so a tick cut off mid-flight is never re-fired. A failed
   resubmit raises an ops alert. A redispatched attempt is linked to its
   successor row (`forge_creations.superseded_by`, migration
   `20260814200000_forge_failover_supersede.sql`), so the outcome ledger
   records a recovery rather than a loss. Only a job with nothing left to try
   is marked failed, and the finalizer logs that it declined the failover
   (every alternative lane already attempted or cooling) rather than failing
   silently.

### The life of a job nobody is polling

Take a photo-to-3D job on a GPU worker lane whose creator closes the tab ten
seconds after pressing Generate.

1. **Submit.** `POST /api/forge` writes a `forge_creations` row at
   `status='generating'` with the lane (`backend`), tier, path, the owner, and
   the handle the lane's status call needs (`replicate_job_id`, see the
   coverage list below). The browser's `forge:inflight` record is the only
   other trace of the job, and it stays on that one device.
2. **Grace.** For its first 2 minutes the row belongs to the creator's own
   poll: most generations still finish attended, and the cron does not touch
   a row that young.
3. **Every minute after that**, one tick runs (a Redis lock,
   `forge-finalize:tick`, makes a second overlapping tick skip with
   `skipped: 'overlap'`):
   - **Reap first.** One bulk SQL update (`reapExpiredRows`) fails every
     `generating` row older than its lane's limit (the table below), writing
     `generation timed out after N minutes: <reason>`. It runs before and
     independently of the live-poll batch, so no backlog can keep a dead row
     alive. Each reaped row's owner gets one failure notification, and a
     reaped NVIDIA row also cools the NIM submit breaker.
   - **Pick a fair batch.** At most 25 rows (`FORGE_FINALIZE_BATCH`), and
     lanes take turns: every lane's oldest row comes before any lane's second,
     so 200 stuck rows on one sick lane cannot keep another lane's finished
     job waiting.
   - **Poll each row on its own lane**, 8 at a time
     (`FORGE_FINALIZE_CONCURRENCY`). A row that throws is counted and the
     rest carry on. No new row starts after 40 seconds; the rows not reached
     lead the next tick, which keeps the tick inside its 60-second budget.
4. **The lane says done.** The row is re-read; if an open tab already
   finished it, nothing happens. Otherwise `completeRow` does what the
   attended poll does: the same writer (`materializeCreation`) with the
   options the creator chose at submit (compression, PBR, LODs, bounding box,
   read back by the job handle), quality scoring, the worker's own timings for
   the lane stats, and the result cache. The writer copies the model to
   durable storage, flips the row to `done`, and records the `done` event and
   serving worker for the lane stats, the physics grade, the content
   credential, the IndexNow announcement, the description queue, the
   phone-sized and LOD variants, the streak and first-creation badge, and the
   `forge.completed` webhook. The thumbnail backfill cron and the content
   safety sweep read `done` rows whoever completed them, so the public
   listing gate runs on a background completion exactly as on an attended
   one. Then the owner gets the one completion notification.
5. **The lane says done but serves something that is not a model** (an HTML
   error page, a truncated file). The cron applies the same check the
   attended poll does (`rejectInvalidModel`): nothing is stored, and the job
   is handled as that lane failing, below. The protected lanes
   (`trellis_selfhost`, `nvidia`, `triposg`,
   [forge-protected-lanes.md](./ops/forge-protected-lanes.md)) are completed
   exactly as they were measured, without this check
   (`PROTECTED_COMPLETION_LANES`).
6. **The lane says failed.** Inside the 13-minute attended window the row is
   left alone, because an open page may be about to fail it over itself.
   After it, the lane is marked unhealthy, the job is redispatched to the
   next healthy lane when one is left (the old row is linked to its successor
   and no one is notified, since the job is still running), and otherwise the
   row is failed with the lane's error and the owner is told.
7. **The lane says nothing useful** (running, queued, a poll error): the row
   waits for the next tick, and the reap ends it at its lane's limit.
8. **The creator comes back.**
   - On the same device, `/forge` resumes the job from `forge:inflight` and
     polls it; the poll returns the stored copy (the writer's early return,
     and the store re-check when the lane no longer knows the task:
     `gcp_task_missing`, `nvcf_expired`), and the result opens with the
     "Finished while you were away" chip. A job the cron failed takes the
     poll's failure path and fails over like any other failure.
   - On another device, signed in to the same account, the "Your creations"
     strip on `/forge` lists the account's models as well as that browser's
     (`GET /api/forge-gallery` reads the session), so the model is waiting
     there; `/mine` lists it too, and the notification links straight to it.

**One result per job.** The cron and the creator's own poll can finish the
same job in the same second: both read the row as `generating`, both copy the
model (to the same storage key), and both reach the write. That write is
conditional, so only the first flip to `done` owns the completion; the second
writer gets the winner's copy back marked `settled` and skips every side
effect. A job is one stored file, one `done` event, one webhook, one
description, one streak entry, and at most one notification (none when the
poll won, since the creator was watching).
`tests/api/forge-finalize-coverage.test.js` runs both orders of that race on
real SQL.

### Lane coverage and time limits

How each lane's row is polled unattended, and how long it may stay
`generating`. Each limit is the lane's slowest real finish plus room for a
cold start, raised where a recovery step must get its turn first (measured
2026-11-27 over 30 days of finished jobs, recorded in
`LANE_TIME_LIMITS`). GPU workers declare a lost task orphaned at 30 minutes
and that verdict is what lets the cron redispatch, so worker lanes stop at 35.
A synchronous lane's row belongs to one request, and Cloud Run ends a request
at 15 minutes, so those stop at 20.

| Lane (`backend`) | Handle stored | Polled unattended by | Limit | Measured basis |
| --- | --- | --- | --- | --- |
| `trellis_selfhost` | worker envelope | GPU worker status | 45 min | protected; limit and message unchanged |
| `pixal3d`, `triposg`, `hunyuan3d`, `trellis2`, `modly`, `modly_hunyuan`, `anigen`, `partcrafter` and every other GCP worker lane | worker envelope | GPU worker status | 35 min | slowest pixal3d 16.4, triposg 10.3 |
| auto-rig on the GPU worker (no backend) | worker envelope | GPU worker status | 35 min | slowest rerig 17.0 |
| auto-rig on Replicate (no backend) | Replicate prediction id | platform Replicate token | 45 min | no finished job to measure |
| `nvidia` (TRELLIS on NVIDIA NIM) | bare NVCF id, or a signed token (x402) | NVCF status, one automatic resubmit | 35 min | slowest 14.7; 13 + 15 + margin |
| `trellis` (Replicate-hosted) | Replicate prediction id | platform Replicate token | 45 min | no finished job to measure |
| `replicate_byok`, `meshy`, `tripo` | provider task id | the creator's saved key (Tripo's house key) | 45 min | no finished job to measure |
| `huggingface`, `stability` | none pollable | not pollable (synchronous) | 20 min | request ceiling 15 + 5 |
| `rodin` | per-job key the page held | not pollable | 45 min | only finishes while `/forge` is open |

A key typed into the page for one request is never stored, so such a BYOK job
can only finish while the page is open; the tick counts it as `unpollable`
and the reap ends it with its reason. Every lane in `BACKENDS` is covered by
`tests/api/forge-finalize-coverage.test.js`, which also proves each limit
fails the row with its reason on real SQL and leaves a younger row alone.

3. **Notifications** ([api/_lib/forge-notify.js](../api/_lib/forge-notify.js)):
   the finalizer, and only the finalizer, notifies. `forge_complete` and
   `forge_failed` are standard notification types in the `creations`
   preference category (defaults: in-app, push, email and the on-page
   companion avatar on; Telegram off). The
   `avatar` channel is delivered client-side by the corner companion
   (`src/notification-herald.js`), which walks on and says it out loud while
   the user is on the site; it can be muted per browser from its bubble.
   Email delivery uses the platform Resend pipeline and skips undeliverable
   placeholder addresses.

   - **Once per outcome.** Two cron ticks can overlap, and a row can be reaped
     while a lane failure for it is being recorded, so the same outcome can be
     reported twice. The first report claims `forge-notice:<complete|failed>:<id>`
     (an atomic Redis `SET NX`, seven days) and every later one stands down. A
     failure is also checked against the row first: a row that finished is
     never announced as failed.
   - **What it says.** The model is named by its prompt, cut to 80 characters
     on one line with control and bidi characters removed (`modelLabel`); each
     renderer escapes it for its own medium, and that short label (not the full
     prompt) is what the notification row stores. A completion links to
     `/forge?share=<id>`; a failure links to `forgeRetryLink()`:
     `/forge?prompt=...&tier=...` for a text job, `/forge?mode=image` for a
     photo job. Pushes are tagged per creation, so two models finishing a
     minute apart both stay on the device.
   - **Opened signed out.** A private model answers only its maker, so a
     completion link opened on a device without a session shows **Sign in to
     open this model** with a Sign in button that returns to the same link
     (`src/forge-shared-miss.js`), instead of saying the model is gone.
   - **Unsubscribe.** Both emails carry a signed one-click unsubscribe link and
     the RFC 8058 `List-Unsubscribe` / `List-Unsubscribe-Post` headers, served by
     [`api/notifications/unsubscribe.js`](../api/notifications/unsubscribe.js).
     It turns off only the Creations email; the bell and push stay as set.

   **Developer webhooks are the one channel that ignores the attended /
   unattended split.** `forge.completed` fires from `materializeCreation`, the
   universal completion writer, so an API integrator learns every outcome
   whether or not a browser was watching. `forge.failed` fires from
   `notifyForgeFailed` instead, because this is the only place that can tell a
   terminal failure from a failover that is still running: `markFailed` also runs
   on the redispatch path, and telling a subscriber the job died while it is
   still running would be a lie. Both events carry a deterministic event id
   (`evt_forge_completed_<id>`, `evt_forge_failed_<id>`), so a second raise of
   the same outcome is dropped by the delivery queue instead of reaching the
   receiver twice. See [api-reference.md](api-reference.md).

## Self-host poll recovery (the "task not found" grace)

A self-host worker poll (`/tasks/:id` or `/jobs/:id`) can 404 when the durable
task record is not yet visible to the instance the poll load-balanced to: the
brief post-submit cross-instance window (workers run at high concurrency with no
session affinity), or a completion write racing the poll. The worker persists
each task's `queued` state to GCS before returning its 202 and re-reads GCS for
non-terminal records, so a 404 is almost never a real loss.

The router used to treat that first 404 as terminal, which made
`task not found on gcp service` the platform's single largest generation-failure
class (image→3D). Recovery now mirrors the NVCF path (never dead-end on a
recoverable signal): the GCP provider tags a 404 with `code: 'gcp_task_missing'`
([api/_providers/gcp.js](../api/_providers/gcp.js)) and the poll handler runs a
pure decision ([api/_lib/forge-selfhost-recovery.js](../api/_lib/forge-selfhost-recovery.js)):

1. **Store re-check**: if the creation row already materialized (`done` + a
   glb), a racing poll or the completion write beat us; resolve as complete.
2. **Grace window**: a job younger than `GCP_TASK_MISSING_GRACE_MS` (90s)
   reports `running` so the client keeps polling; the durable record resolves
   within seconds.
3. **Terminal**: past the window a still-missing task is genuinely orphaned;
   the failure surfaces and the existing lane failover redispatches to a healthy
   lane. Nothing here disables failover, it just stops firing it on transient
   404s.

## Generation success-rate health

Lane liveness ("can a worker serve right now?") is not the same as outcome
health ("are generations succeeding?"). A warm lane can still fail half its
jobs: the 404 burst above ran ~48% failure for days while every liveness probe
read healthy. The **Forge 3D generation** subsystem
([api/_lib/ops/forge-health-sensor.js](../api/_lib/ops/forge-health-sensor.js))
closes that: it reads `forge_creations` outcomes over a 6h window and reports the
success rate (`done / (done + failed)`; running/queued excluded, and so are
attempts that were re-dispatched to another lane, `superseded_by` set, so the
failover machinery working is never counted as loss), naming the
worst backend/path and top error class so a page is actionable. It rolls into
`/api/healthz`, `/status`, and the uptime-cron escalation. States: `ok` ≥ 85%,
`degraded` 60 to 85%, `down` < 60%, `unknown` below 15 finished generations
in-window. This is the forge twin of the x402 settlement-success sensor.

The rate can only judge generations that got far enough to write a
`forge_creations` row, so `classifyForgeStall` answers the other question: has
the forge stopped **starting** generations? A failure upstream of that row (on
2026-09-07, object storage rejecting the reference-image upload every lane
needs) writes no rows at all, and no rows otherwise reads as a quiet hour. A
lane averaging at least 3 starts an hour that has started nothing for 45 minutes
reports `down` with the hint to check `object_storage` in the same payload
first, because that shape is a shared dependency rather than a lane fault.

## Operational notes

- The finalizer needs `CRON_SECRET` (the shared fail-closed cron gate,
  `api/_lib/cron-auth.js`), `DATABASE_URL`, the
  R2 `S3_*` storage vars, `GCP_RECONSTRUCTION_KEY` to poll workers, the NIM
  key for NVIDIA rows and the platform Replicate token for Replicate rows. A
  lane whose key is missing is not polled, and the reap still ends its rows.
- Batch size is 25 per tick (`FORGE_FINALIZE_BATCH` overrides), shared fairly
  across lanes and swept 8 rows at a time (`FORGE_FINALIZE_CONCURRENCY`) so one
  slow lane costs the tick its slowest poll, not the sum of them. One tick runs
  at a time (`forge-finalize:tick`, a Redis lock that outlives the 60-second
  budget by 5 seconds), and no new row starts past 40 seconds.
- Cron handlers run under `wrapCron`'s time budget (60 s here, 120 s for the
  web-variant cron): past it the request answers `503 { reason: 'cron_timeout' }`,
  writes the heartbeat as timed out and raises one deduplicated ops alert,
  instead of hanging until Cloud Run's 900 s kill.
- The response body reports `{ enabled, reaped, swept, done, failed, failed_over,
  resubmitted, timed_out, still_running, unpollable, already_final, deferred,
  elapsed_ms }` per tick, so a quick manual hit shows queue health at a glance.
  `already_final` counts rows another writer finished while the tick was
  polling them, `deferred` rows left for the next tick by the 40-second soft
  deadline, and `unpollable` rows with no server-side status call (plus any row
  whose sweep threw). A tick that found another one running answers
  `{ enabled: true, skipped: 'overlap' }`.
- A finished mesh also gets a phone-sized delivery variant (`buildWebVariant`,
  meshopt geometry plus WebP textures capped at 2048 px) written straight after
  materialization, to a second key, so the stored original is never touched and
  `download` and every API consumer keep the full-resolution mesh. Meshes forged
  before 2026-09-04 are backfilled newest-first by
  [api/cron/forge-web-variants.js](../api/cron/forge-web-variants.js) (every 10
  minutes, `FORGE_WEB_VARIANT_BATCH` meshes per tick, default 6). A row whose
  variant would not be smaller keeps `web_glb_url` null, and every reader already
  treats null as "serve `glb_url`".

Related: [3d-pipeline.md](3d-pipeline.md) for the generation lanes themselves,
and the notification preference model in
[api/_lib/notify-prefs.js](../api/_lib/notify-prefs.js).
