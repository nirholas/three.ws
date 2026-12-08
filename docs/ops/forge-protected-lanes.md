# Forge protected lanes: keep what works, fix everything else

Owner directive, 2026-11-26: **a Forge lane that is measurably working is not switched, reordered, re-tuned, swapped or redeployed while fixing something else. Everything that is not working gets fixed.**

Forge turns a prompt, a photo or a sketch into a 3D model by passing the request down a chain of engines ("lanes"). Most of the traffic lands on one lane that works well. The cheapest way to make Forge worse is to "improve" that lane while chasing a bug somewhere else. This page says which lanes are protected, how that is measured, and what a protected lane does and does not allow.

## The rule

1. **Measure before you touch anything.** Run the command under "Re-measure" below. A status line in a doc, a prompt or a commit message is not a measurement.
2. **A lane is protected when** the last 7 days on `GET https://three.ws/api/nvidia/stats` show at least 20 finished jobs (`done + failed`) and `success_pct` of 85 or more. The rule reads `lanes[]` and `other_lanes[]` together (every lane that can serve, each under its own id) and only these fields: `id`, `jobs["7d"].done`, `jobs["7d"].failed` and `jobs["7d"].success_pct`. A test in `tests/nvidia-stats.test.js` pins them; never rename or remove them. `failed` includes abandoned jobs, and jobs still in progress count nowhere ([definitions](./forge-error-triage.md#what-the-health-and-stats-payloads-promise)). `trellis_selfhost` is also protected by name, whatever a single bad day shows.
3. **A rung that is the only one serving its step is protected in position.** Fix bugs inside it. Do not remove it, reorder it, or put an unproven rung in front of it.
4. **A feature that passes your live test is protected.** If you exercised it on production and it worked, its code path is not yours to restructure in the same session.
5. **Everything else is open.** A lane that fails more than it succeeds, a rung that is down, a feature that errors: diagnose it, fix it test-first, and add a fallback behind it.

## What "protected" forbids

For `trellis_selfhost` this means, concretely:

- No edits to the worker: [workers/model-trellis/](../../workers/model-trellis/) (code, Dockerfile, Cloud Build files, requirements).
- No change to its Cloud Run service (image, GPU, concurrency, memory, timeouts, env, min or max instances). The 2026-11-25 spend cut also stands: instance floors are never raised without an owner yes.
- No change to its place in the chain or its definition in [api/_lib/forge-tiers.js](../../api/_lib/forge-tiers.js): the `trellis_selfhost` backend entry, its position in `FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, the `FORGE_SELFHOST_PRIMARY` behavior, and the default table `DEFAULT_BACKEND_FOR_PATH`.
- No change to its sampler settings, `SELFHOST_TRELLIS_QUALITY`, or the request body the API sends to it.
- No change to the shape of what it returns or how its job is polled and finalized.
- No promoting another lane ahead of it, and no demoting it behind a lane with worse numbers.

## What "protected" still allows

- Tests that pin its current behavior, so a later change cannot move it by accident.
- Logging and metrics that read what it does without changing what it does.
- A fallback placed **behind** it, taken only when it has already failed.
- Fixes in the steps before it (prompt direction, the reference image, uploads) and after it (the viewer, exports, the editing tools), as long as the request that reaches the lane is unchanged for inputs that worked before.
- A real bug fix inside a protected lane **only** with a failing test that reproduces the bug, a diff limited to that bug, and the owner's explicit yes before it is committed. Report it; do not gate the rest of your work on it.

## Measured state, 2026-12-05 19:50 UTC

Source: `npm run forge:lanes` (reads `/api/nvidia/stats` on production). Re-measure before relying on any line here.

Protected:

- **`trellis_selfhost`** (Microsoft TRELLIS `trellis-image-large` on our own NVIDIA L4, us-central1): 3229 done and 9 failed in 7 days, 99.7%. Protected by name as well as by measurement.
- **`trellis_nvcf`** (TRELLIS hosted by NVIDIA): 348 done and 50 failed in 7 days, 87.4%. Newly protected by measurement on this date.
- **`triposg`** (sketch to 3D, and the last photo failover rung): 22 done and 2 failed in 7 days, 91.7%. Newly protected by measurement on this date.
- **The keyless text-to-image rung** in [api/_mcp3d/text-to-image.js](../../api/_mcp3d/text-to-image.js): protected in position (measured as the only producing rung on 2026-11-26).

Not protected (broken or unproven; fix these):

- `pixal3d` ("Match my photo"): no finished jobs in 7 days.
- `trellis2`: no jobs in 7 days. `MODEL_TRELLIS2_URL` is not set on `three-ws-api`, so the lane is skipped without a network call ([trellis2-lane-decision.md](./trellis2-lane-decision.md)).
- `hunyuan3d`: no jobs in 7 days. Too few to call working.

History: on 2026-11-26 only `trellis_selfhost` (93.3%) and the keyless rung qualified; `triposg` read 41.7% because photo failover jobs that landed on it were counted with sketch jobs, and its input guards were fixed on 2026-11-27 (see [forge-pipeline.md](../forge-pipeline.md), Sketch to 3D).

These percentages cover only jobs that reached a lane. A text prompt that fails while its reference image is being made never creates a job, so it appears in no lane's failure count.

## Re-measure

```bash
npm run forge:lanes              # every Forge lane, last 7 days, PROTECTED or open, from live production stats
npm run forge:lanes -- --check   # also compares with the "Measured state" list above; exits 1 when they disagree
npm run forge:lanes -- --json    # the same rows, machine-readable
curl -s 'https://three.ws/api/forge?health=1' | head -c 2000
```

The script ([scripts/forge-protected-lanes.mjs](../../scripts/forge-protected-lanes.mjs)) reads the public, read-only `GET https://three.ws/api/nvidia/stats` and applies the rule above. Point it at another server with `FORGE_STATS_ORIGIN`, for example `FORGE_STATS_ORIGIN=http://localhost:3000 npm run forge:lanes`. Exit code 2 means the stats could not be read or this page's "Measured state" section could not be parsed, so keep the `## Measured state, <date>` heading and the `Protected:` list in their current form.

When the measurement changes which lanes are protected, update the "Measured state" section and its date in the same change.

## The tests that hold it in place

[tests/api/forge-protected-lanes.test.js](../../tests/api/forge-protected-lanes.test.js) pins everything listed under "What protected forbids" for `trellis_selfhost`, and the keyless rung's position:

- the backend entry, its slot in `FREE_FALLBACK_FOR_PATH`, `SELF_HOST_IMAGE_LANES`, `DEFAULT_BACKEND_FOR_PATH` and the self-host lane chain;
- production routing (photo and text, every tier, with and without `FORGE_SELFHOST_PRIMARY`, health-aware routing);
- every value in `SELFHOST_TRELLIS_QUALITY` and the ETA it produces;
- the exact request the API sends the worker for a fixed photo (default options, draft with a seed, turnaround views, high tier), with only the outbound fetch stubbed;
- the poll and status contract (`/tasks/:id`, status mapping, the missing-task grace window);
- the text-to-image ladder order, with the keyless rung after every keyed rung and ahead of Replicate.

Every failure message points back to this page and says the owner's yes is required. If one goes red, you moved a protected lane: undo the change, or bring the owner a failing test that shows the real bug.

```bash
npx vitest run tests/api/forge-protected-lanes.test.js
```

## Background jobs yield to people, 2026-12-08

Background generation is work the platform starts for itself: the showcase seed cron ([api/cron/forge-seed-cron.js](../../api/cron/forge-seed-cron.js)) and its vision judge ([api/cron/forge-seed-vision-cron.js](../../api/cron/forge-seed-vision-cron.js)), plus two CPU-only crons (thumbnail backfill, web variants). The seed cron shares the reference-image rung and the single-L4 `trellis_selfhost` GPU with people. At one tick a minute it could attempt 60 jobs an hour, against a rung that paces about 80 images an hour (one every 45 seconds) and a GPU that finishes about 21 jobs an hour (p50 168 seconds, measured 2026-12-08).

What holds it back, all in [api/_lib/forge-background-budget.js](../../api/_lib/forge-background-budget.js):

- **People first.** A background job starts only when nobody is in the reference line, nobody was refused at the reference step or a lane submit in the newest three five-minute buckets, and no person's job is generating. An unreadable signal counts as busy.
- **An hourly share.** `FORGE_BACKGROUND_SHARE` (default 0.2, at most 0.5) of each shared resource per clock hour: 16 reference images, 4 GPU jobs and 120 judge calls at the defaults. GPU and judge capacity come from `FORGE_GPU_JOBS_PER_HOUR` (21) and `FORGE_LLM_CALLS_PER_HOUR` (600); the reference capacity is read from the line's live pace. The reference share is zero while the image ladder has one healthy rung or none.
- **Stated waits are honoured.** A 503 `forge_yielding` or a 429 with `retry_after` holds that resource for the stated time (capped at an hour). It ends the tick's batch and is not counted as a circuit failure, so nothing retries into a wait.
- **One switch.** `FORGE_BACKGROUND=off` holds all four crons on their next tick, no redeploy needed (`gcloud run services update three-ws-api --region us-central1 --update-env-vars FORGE_BACKGROUND=off`). The seed cron keeps polling and rigging jobs it already started. The daily smoke run is not background work under this switch: it is the lanes' health check.
- **Health says which.** `GET /api/forge?health=1` carries `background.state` (`on`, `off` or `yielding`), the reasons, and each resource's `used` and `limit` for the hour. It never moves the overall verdict.
- **Kept out of the lane numbers.** `/api/nvidia/stats` (and so `npm run forge:lanes`) counts only people's jobs in `done`, `failed`, `success_pct` and the latency percentiles. Rows marked `internal` (seed token, no person behind them) show as `background.done` and `background.failed` per window ([forge-job-rates.js](../../api/_lib/forge-job-rates.js), `JOB_COUNTING.background`).
- **A slower schedule.** Both seed crons run `*/5 * * * *` in `vercel.json` (from every minute), which takes effect at the next deploy.

The size of the stats change on production was not measured on this date. Read it with this query, then re-run `npm run forge:lanes -- --check` after the deploy:

```sql
select backend, internal is true as background,
  count(*) filter (where status = 'done') as done,
  count(*) filter (where status = 'failed') as failed
from forge_creations
where created_at > now() - interval '7 days' and source is distinct from 'smoke'
  and backend in ('trellis_selfhost', 'trellis_nvcf', 'triposg')
group by 1, 2 order by 1, 2;
```

Tests: [tests/api/forge-background-budget.test.js](../../tests/api/forge-background-budget.test.js) (the budget, the stated wait, the switch on all four crons) and [tests/api/forge-smoke-tagging.test.js](../../tests/api/forge-smoke-tagging.test.js) (background rows counted apart in the lane stats).
