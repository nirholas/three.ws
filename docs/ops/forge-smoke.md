# Forge smoke run

`GET /api/cron/forge-smoke` walks Forge's front door the way a stranger does, twice a day, and tells a human when it breaks. Operators read what it saw at `GET /api/ops/forge-smoke`.

Code: [api/cron/forge-smoke.js](../../api/cron/forge-smoke.js) (the requests), [api/_lib/forge-smoke-outcome.js](../../api/_lib/forge-smoke-outcome.js) (what each answer means, pure), [api/_lib/forge-smoke-runs.js](../../api/_lib/forge-smoke-runs.js) (history, lock, crash markers, cleanup), [api/ops/forge-smoke.js](../../api/ops/forge-smoke.js) (the operator view). Tests: [tests/api/forge-smoke-outcomes.test.js](../../tests/api/forge-smoke-outcomes.test.js), [tests/api/forge-smoke-tagging.test.js](../../tests/api/forge-smoke-tagging.test.js), [tests/api/forge-smoke-ops-endpoint.test.js](../../tests/api/forge-smoke-ops-endpoint.test.js), [tests/cron-forge-lane-guards.test.js](../../tests/cron-forge-lane-guards.test.js).

## Why it was rebuilt (2026-12-08)

On 2026-11-26 text prompts failed at the reference-image step for hours (Vertex 403 on a billing hold, both Hugging Face image providers 402, the NVIDIA FLUX rung timing out, no Replicate token) and the smoke run stayed green. Its only bar was "a GLB came back". When the reference ladder fails, `/api/forge` falls through to NVIDIA's text-to-mesh lane, which needs no image and answered 200 with a real model. Every user on every other lane was failing; the smoke run saw a pass.

## Schedule and cost

One cron entry in `vercel.json`, `30 9,21 * * *`. The UTC hour picks the slot; `?leg=text` or `?leg=rotate` picks it by hand.

- **09:30 UTC, text slot.** The text leg, plus the checks that ran before: `/api/forge?health`, the agent payment surfaces, the LLM chain and the Redis quota burn.
- **21:30 UTC, rotate slot.** The photo leg and the editing leg, alternating by UTC day, both working on what the morning's text leg made.

Daily cost: one GPU text generation with one reference image every day, one GPU photo reconstruction every other day, and one in-process Simplify (CPU, no GPU) on the days between. That is 1.5 GPU generations and one reference image a day on average.

## What each leg does

**Text leg.** `POST /api/forge { prompt, tier: 'draft', force_regenerate: true, progress_id }`, exactly the body `/forge` sends, with the platform seed token and `x-forge-background: smoke`. The request runs the director pass, the reference image ladder and the 3D lane. Then:

1. A non-200, non-throttle answer is a failure. The progress crumbs (`GET /api/forge?progress=<id>`) name the step the request died in: no `directed` crumb means the submit itself, `directed` with no `reference` means the reference step, `reference` with no `views` means the views step, later crumbs mean reconstruct.
2. A 200 without `text_to_image_model`, or one served by `nvidia`, is a failure **at the reference step**. This is the 2026-11-26 case.
3. A 200 served from the result cache is a failure: `force_regenerate` stopped being honoured, so nothing was generated.
4. Otherwise the job is polled (`GET /api/forge?job=`) to `done` and the GLB is fetched and checked for glTF magic bytes. Failures there name `poll`, `reconstruct` or `glb`.

The model label names the rung that painted the reference image (`vertex-ai/...` is vertex, `xai/...` xai, the NIM FLUX model nim, `hf/<provider>/...` the Hugging Face providers, `pollinations/flux` pollinations, any other `owner/name` Replicate, `selfhost/...` the self-hosted image worker). On a reference failure the record also lists the ladder rungs `/api/forge?health` reports with an open or half-open breaker, with their last failure class and status.

**Photo leg.** `POST /api/forge { image_url }` with the morning's reference image, the image-to-3D path a photo upload takes, polled and fetched the same way.

**Editing leg.** `POST /api/forge-remesh { mesh_url, operation: 'simplify', target_faces: 2000 }` on the morning's model, then the result GLB is fetched and checked.

The evening legs record `skipped` with the reason when the morning run made nothing to work on.

## Outcomes

Every run ends in exactly one outcome, stored in the run history:

- **passed**: the front door answered on its first-choice path.
- **passed_fallback**: it answered on a named fallback. `fallbacks` says which: `reference image from pollinations (pollinations/flux)`, `prompt direction skipped (the chat model chain did not answer)`. `last_fallback` is true when the image came from the bottom of the ladder (pollinations, Replicate, the self-hosted image worker), one outage away from no image at all.
- **throttled**: a provider or the waiting line said "not now" (429 `provider_busy`, 429 `forge_queued`, 503 `forge_yielding` or `forge_full`, the editing tools' 429 `tool_hourly`). Recorded with the stated wait, never a failure, never retried inside the wait.
- **failed**: names the `step`, the `provider` and the `response` (status, error, message, ref).
- **skipped**: the run did not start, with its reason: another run held the lock, a stated wait was still running, or the evening leg had nothing to work on.

## What it reports for each 2026-11-26 failure

- **Image ladder down to one rung.** The text leg passes as `passed_fallback` with `last_fallback: true` and `reference image from pollinations (pollinations/flux)`, and pages `FORGE SMOKE: text leg passed on the last fallback`. If that rung fails too, the text leg is `failed` at step `reference`, with the ladder rungs whose breakers are open, and pages `FORGE SMOKE FAILED: text leg at the reference step`.
- **A provider throttle.** `throttled` with the provider's stated wait. A manual re-run inside the wait records `skipped`. Three throttled runs of one leg in a row page, because "throttled every time" means the run never reaches a generation.
- **LLM chain down.** The text leg passes as `passed_fallback` with `prompt direction skipped`, and the LLM check beside it pages `FORGE SMOKE: LLM completion path down`.
- **A lane with no jobs.** Every record names the `backend` that served. A configured first-choice lane that never appears there is not serving; the per-lane job counts live in `/api/nvidia/stats` and the `nvidia-lane-probes` cron, which the smoke run does not replace.

## Alerts

Through `sendOpsAlert` (`api/_lib/alerts.js`): recorded to the ops dashboard and pushed to Telegram and email by severity. One signature per leg and kind, so a channel collapses repeats:

- `forge-smoke:<leg>:failed` on every failure.
- `forge-smoke:<leg>:last-fallback` on every last-fallback pass.
- `forge-smoke:<leg>:throttled` once a leg has been throttled three runs in a row.
- `forge-smoke:<leg>:recovered:<time>` on the first pass after a failure (throttled runs in between do not count).
- `forge-smoke:health`, `forge-smoke:agent-surfaces`, `forge-smoke:llm` for the checks beside the text leg, and `forge-smoke:recovered:<time>` when they all recover.

## Good citizenship

- **Yields to users.** `x-forge-background: smoke` makes the run a background job: it gives the reference rung to people waiting and is told `forge_yielding` when the line is busy, which it records as throttled.
- **Honors stated waits.** A throttle's `retry_after` is stored (`forge-smoke:wait:<leg>`); a run of that leg started inside it records `skipped` instead of asking again.
- **Tagged.** The header is honoured only beside the platform seed token, so a browser cannot hide its own generations. The row is `source = 'smoke'`, `internal`, `unlisted`, whatever the body asked, and a failover successor copies the tag from the row it replaces (the poll path and `forge-finalize`). Smoke rows are left out of the showcase, the archive and the recent feed, the rolling generation counters (start, done, failed), the submit-outcome funnel, and the `/api/nvidia/stats` lane success numbers that decide which lanes are protected ([forge-protected-lanes.md](forge-protected-lanes.md)).
- **Cleans up.** After each run every smoke row except the model the evening leg still needs is deleted with `deleteCreation` (files another live model shares are kept), along with the editing leg's stored outputs (`forge/optimized/<id>.glb` and `.json`). A row still generating is left alone for two hours. Cleanup never fails a run; its result is in the response.

## Overlap and crashes

- **Lock.** `forge-smoke:lock`, taken with set-if-absent for 360 s (longer than the 330 s the scheduler tick gives a cron child). A run that finds it held records `skipped` naming the holder.
- **Crashes.** Each run writes `forge-smoke:inflight:<slot>` before it starts and clears it when it finishes. The next run, holding the lock, turns any marker older than the lock into a `failed` record at step `crash` and pages. A run that throws is recorded as `failed` at step `crash` before it answers.

## Reading it

```bash
curl -s https://three.ws/api/ops/forge-smoke -H "x-ops-secret: $OPS_SECRET" | jq '.summary'
```

`summary.healthy` is false when the latest real result (passed, passed on a fallback, or failed; throttled and skipped runs do not change it) of any leg is a failure. `summary.failing` and `summary.on_last_fallback` name the legs. `runs` is the history, newest first (`?limit=1..60`, default 20). `inflight`, `lock` and `subject` show a run in progress, its lock and the model the evening legs work on. `schedule` states the slots and the daily cost.

## Cache keys

All under `forge-smoke:` (listed in [redis.md](redis.md)): `runs` (the last 60 runs, 90 days), `lock`, `inflight:<slot>`, `wait:<leg>`, `subject` (36 h), `edit-outputs`, and `last` (the text slot's combined result, used for the checks' recovery alert).

## Turning it on in production

Production's cron profile is `essentials`, which holds this cron off. After a deploy (`npm run deploy:gcp:full`), add `forge-smoke` to `CRON_EXTRA`, keeping any names already there:

```bash
node scripts/read-service-env.mjs '^CRON_EXTRA$'
gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --update-env-vars CRON_EXTRA=forge-smoke
```

If `CRON_EXTRA` already holds names, pass them all, comma separated, and change gcloud's own delimiter so the commas survive: `--update-env-vars '^|^CRON_EXTRA=<existing names>,forge-smoke'`. The scheduler tick reads the new `30 9,21 * * *` schedule from `vercel.json` on its own; no Cloud Scheduler job changes.
