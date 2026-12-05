"""Retention fields on the Firestore job document.

The job document can carry biometric shape parameters (order 896), so it must
expire. A Firestore TTL policy deletes a document once the named timestamp is
in the past, so the TTL field has to be a future expiry, never `updated_at`
(a TTL on `updated_at` deletes every job, running ones included, within a day).
"""

from datetime import datetime, timedelta, timezone

from job_doc import job_fields

RETENTION = timedelta(days=30)


NOW = datetime(2026, 12, 5, 23, 40, tzinfo=timezone.utc)


def test_expires_at_is_the_retention_window_after_the_write():
    doc = job_fields({"status": "running"}, NOW)
    assert doc["updated_at"] == NOW
    assert doc["expires_at"] == NOW + RETENTION


def test_expires_at_is_in_the_future_so_a_ttl_on_it_keeps_live_jobs():
    doc = job_fields({"status": "done"}, NOW)
    assert doc["expires_at"] > NOW


def test_every_write_pushes_the_expiry_forward():
    first = job_fields({"status": "queued"}, NOW)
    later = job_fields({"status": "done"}, NOW + timedelta(minutes=3))
    assert later["expires_at"] - first["expires_at"] == timedelta(minutes=3)


def test_caller_fields_are_kept_and_cannot_override_the_clock():
    doc = job_fields({"status": "failed", "error": "no face", "updated_at": "stale", "expires_at": "stale"}, NOW)
    assert doc["status"] == "failed" and doc["error"] == "no face"
    assert doc["updated_at"] == NOW
    assert doc["expires_at"] == NOW + RETENTION
