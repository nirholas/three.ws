"""Fields written on every avatar_reconstruction_jobs document.

A job document can hold biometric shape parameters (the `shape_fit` report), so
it expires. Firestore TTL deletes a document once the named timestamp is in the
past, so the policy goes on `expires_at`, which every write pushes to
JOB_RETENTION after the write. A policy on `updated_at` would delete every job,
running ones included, within a day of its last update.
"""

from datetime import datetime, timedelta

# Matches the site's own window for terminal reconstruction jobs and their
# photos (api/cron/db-retention.js).
JOB_RETENTION = timedelta(days=30)


def job_fields(data: dict, now: datetime) -> dict:
    return {**data, "updated_at": now, "expires_at": now + JOB_RETENTION}
