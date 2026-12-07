"""Unit tests for the durable job-queue policy (job_queue.py): pure dict rules,
no GCS, no FastAPI. Runs locally and as a Docker build gate:

    python3 workers/garment-forge/test_job_queue.py

These pin the behaviour that fixes the 2026-07-26 batch loss, where 12 of 22
jobs died in a reclaimed instance's in-memory queue while their durable records
sat at "queued" until a watchdog buried them.
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone

from job_queue import (catalog_add, catalog_remove, claim_fields, claimable,
                       fresher_record, is_published, review_action_error,
                       stale_action)

STALE_S = 2700.0
MAX_ATTEMPTS = 3
NOW = datetime(2026, 7, 27, 12, 0, 0, tzinfo=timezone.utc)

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def job(**fields) -> dict:
    base = {
        "job_id": "j1",
        "status": "queued",
        "stage": "queued",
        "attempts": 0,
        "updated_at": NOW.isoformat(),
    }
    base.update(fields)
    return base


def aged(seconds: float, **fields) -> dict:
    return job(updated_at=(NOW - timedelta(seconds=seconds)).isoformat(), **fields)


# ── claimable ───────────────────────────────────────────────────────────────

# The core of the fix: a job left queued by a reclaimed instance is claimable
# by ANY live instance, immediately, without waiting out the stale window.
check("fresh queued job is claimable",
      claimable(job(), NOW, STALE_S, MAX_ATTEMPTS))
check("old queued job is claimable",
      claimable(aged(9999), NOW, STALE_S, MAX_ATTEMPTS))

# A job actively advancing on another instance must never be stolen: that
# would run the same pipeline twice and publish duplicate catalog entries.
check("running job inside the stale window is NOT claimable",
      not claimable(job(status="running", stage="mesh"), NOW, STALE_S, MAX_ATTEMPTS))
check("running job just under the window is NOT claimable",
      not claimable(aged(STALE_S - 1, status="running", stage="mesh"),
                    NOW, STALE_S, MAX_ATTEMPTS))
check("running job past the window IS claimable (its instance is gone)",
      claimable(aged(STALE_S + 1, status="running", stage="mesh"),
                NOW, STALE_S, MAX_ATTEMPTS))

# Terminal jobs are never re-run: a published garment must not be republished.
for terminal in ("done", "failed"):
    check(f"{terminal} job is not claimable",
          not claimable(job(status=terminal), NOW, STALE_S, MAX_ATTEMPTS))

# Runaway protection: a job that keeps killing its instance stops consuming
# capacity instead of looping forever.
check("job at max attempts is not claimable",
      not claimable(job(attempts=MAX_ATTEMPTS), NOW, STALE_S, MAX_ATTEMPTS))
check("job one below max attempts is still claimable",
      claimable(job(attempts=MAX_ATTEMPTS - 1), NOW, STALE_S, MAX_ATTEMPTS))

# An undateable record must not pin a job forever.
check("running job with unparseable timestamp is claimable",
      claimable(job(status="running", updated_at="not-a-date"),
                NOW, STALE_S, MAX_ATTEMPTS))

# Records written before this feature shipped carry no `attempts` key.
check("legacy record without attempts is claimable",
      claimable({"job_id": "old", "status": "queued", "updated_at": NOW.isoformat()},
                NOW, STALE_S, MAX_ATTEMPTS))

# ── claim_fields ────────────────────────────────────────────────────────────

fields = claim_fields(job(attempts=1), "rev-7:abc", NOW)
check("claim marks running", fields["status"] == "running", str(fields))
check("claim counts the attempt", fields["attempts"] == 2, str(fields))
check("claim records the owner", fields["owner"] == "rev-7:abc", str(fields))
check("claim stamps the time", fields["updated_at"] == NOW.isoformat(), str(fields))
check("claim of a legacy record starts attempts at 1",
      claim_fields({"job_id": "old"}, "o", NOW)["attempts"] == 1)

# ── stale_action ────────────────────────────────────────────────────────────

check("healthy running job needs no action",
      stale_action(job(status="running"), NOW, STALE_S, MAX_ATTEMPTS) is None)
check("done job needs no action",
      stale_action(job(status="done"), NOW, STALE_S, MAX_ATTEMPTS) is None)
# The behaviour change: losing an instance requeues rather than buries.
check("stale job with attempts left is requeued, not failed",
      stale_action(aged(STALE_S + 1, status="running", attempts=1),
                   NOW, STALE_S, MAX_ATTEMPTS) == "requeue")
check("stale job out of attempts fails terminally",
      stale_action(aged(STALE_S + 1, status="running", attempts=MAX_ATTEMPTS),
                   NOW, STALE_S, MAX_ATTEMPTS) == "fail")
check("a queued job that never got picked up is requeued (harmless no-op)",
      stale_action(aged(STALE_S + 1), NOW, STALE_S, MAX_ATTEMPTS) == "requeue")

# Naive timestamps (no tzinfo) must not raise; they are read as UTC.
check("naive timestamp is treated as UTC, not a crash",
      stale_action({"job_id": "n", "status": "running", "attempts": 0,
                    "updated_at": (NOW - timedelta(seconds=STALE_S + 1))
                    .replace(tzinfo=None).isoformat()},
                   NOW, STALE_S, MAX_ATTEMPTS) == "requeue")

# ── staged review: publish / discard / unpublish ────────────────────────────
# A garment made for a person is STAGED: its files exist, the catalog does not
# list it, and only that person may list it, throw it away, or unlist it.

def staged(**fields) -> dict:
    record = {"status": "done", "stage": "done", "published": False,
              "requester": "user-1", "owner": "rev-7:abc", "slot": "top",
              "garment_id": "navy-tee-0b2c3d", "version": 1,
              "manifest": {"id": "navy-tee-0b2c3d", "slot": "top", "version": 1}}
    record.update(fields)
    return job(**record)

check("a staged job is not published", not is_published(staged()))
check("a published job is published", is_published(staged(published=True)))
check("a done job from before staging (no field) counts as published",
      is_published({k: v for k, v in staged().items() if k != "published"}))
check("a discarded job is never published",
      not is_published(staged(published=True, discarded=True)))
check("a failed job is never published", not is_published(job(status="failed")))

check("the requester may publish a staged garment",
      review_action_error(staged(), "publish", "user-1") is None)
check("the requester may discard a staged garment",
      review_action_error(staged(), "discard", "user-1") is None)
check("the requester may unpublish a published garment",
      review_action_error(staged(published=True), "unpublish", "user-1") is None)

err = review_action_error(staged(), "publish", "someone-else")
check("someone else may not publish", err is not None and err[0] == 403, str(err))
# `owner` is the claiming INSTANCE (claim_fields); it must never pass as a person.
err = review_action_error(staged(), "publish", "rev-7:abc")
check("the claiming instance id is not the requester", err is not None and err[0] == 403, str(err))
err = review_action_error({k: v for k, v in staged().items() if k != "requester"}, "publish", "user-1")
check("a job with no requester cannot be managed by anyone", err is not None and err[0] == 403, str(err))
err = review_action_error(staged(), "publish", "")
check("an empty requester is refused", err is not None and err[0] == 403, str(err))

err = review_action_error(staged(status="running", stage="rig"), "publish", "user-1")
check("an unfinished job cannot be published", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(status="failed"), "publish", "user-1")
check("a failed job (fit check refused it) cannot be published", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(published=True), "publish", "user-1")
check("publishing twice is refused", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(published=True), "discard", "user-1")
check("a published garment is removed, not discarded", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(), "unpublish", "user-1")
check("a staged garment cannot be unpublished", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(discarded=True), "publish", "user-1")
check("a discarded garment cannot be published", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(manifest=None), "publish", "user-1")
check("a staged job without its manifest cannot be published", err is not None and err[0] == 409, str(err))
err = review_action_error(staged(), "explode", "user-1")
check("an unknown action is refused", err is not None and err[0] == 400, str(err))

# ── catalog edits (applied inside the generation-match loop) ────────────────

A = {"id": "a", "slot": "top", "version": 1}
B = {"id": "b", "slot": "top", "version": 1}
B2 = {"id": "b", "slot": "top", "version": 2}
check("catalog_add appends", catalog_add([A], B) == [A, B])
check("catalog_add of an entry already listed is a no-op (a retried publish never duplicates)",
      catalog_add([A, B], dict(B)) == [A, B])
check("catalog_add keeps other versions of the same garment", catalog_add([A, B], B2) == [A, B, B2])
check("catalog_add does not mutate its input", (lambda c: (catalog_add(c, B), c == [A])[1])([A]))
check("catalog_remove drops exactly that slot/id/version",
      catalog_remove([A, B, B2], "top", "b", 2) == [A, B])
check("catalog_remove of an absent entry changes nothing",
      catalog_remove([A], "top", "zzz", 1) == [A])
check("catalog_remove matches on slot too",
      catalog_remove([A], "bottom", "a", 1) == [A])

# ── which copy of a record a poll serves ────────────────────────────────────
# An instance caches every record it has read. A job driven (or published) by
# ANOTHER instance moves on in GCS, so a poll must not keep serving the copy it
# cached first: that froze pollers at "mesh" and hid a publish.

cached = aged(600, status="running", stage="mesh")
durable = job(status="done", stage="done", published=True)
check("the durable record wins when it is newer", fresher_record(cached, durable) is durable)
check("this instance's newer copy wins over a lagging read",
      fresher_record(durable, cached) is durable)
check("no durable copy falls back to the cache", fresher_record(cached, None) is cached)
check("no cached copy uses the durable one", fresher_record(None, durable) is durable)
check("an undateable durable copy does not beat a dated cache",
      fresher_record(cached, job(updated_at="garbage")) is cached)

print(f"\nall {PASS} checks passed")
