"""Durable job queue and result storage on SQLite (WAL) plus a data directory.

The API process and the worker process share one database file on a shared
volume. Every state change is a single transaction; workers claim jobs with
``BEGIN IMMEDIATE`` and hold a lease they renew while working, so a crashed
worker's job is retried (with backoff) instead of being lost.

Retention (the README's privacy section must match this file):
* input videos and avatars: deleted as soon as the job that uses them ends;
  orphans older than ``ORPHAN_INPUT_S`` are swept;
* results: deleted ``result_ttl_s`` after the job was created (default 24 h),
  and the job row with them;
* uploads that were never used: deleted when their upload window closes.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import shutil
import sqlite3
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass

ORPHAN_INPUT_S = 3600.0
UPLOAD_GRACE_S = 3600.0
# pending_input: created, its uploaded file is being moved into the inbox; not claimable yet.
ACTIVE = ("pending_input", "fetch_pending", "fetching", "queued", "running")

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  params TEXT NOT NULL,
  client TEXT NOT NULL,
  idem_key TEXT,
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_attempt_at REAL NOT NULL DEFAULT 0,
  lease_until REAL NOT NULL DEFAULT 0,
  worker TEXT,
  progress REAL NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT '',
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  result TEXT,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL,
  started_at REAL,
  finished_at REAL,
  expires_at REAL NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_idem ON jobs(client, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status, priority, created_at);
CREATE INDEX IF NOT EXISTS jobs_expiry ON jobs(expires_at);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL,
  expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS metrics (
  name TEXT NOT NULL,
  labels TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (name, labels)
);
"""


def new_id(prefix: str) -> str:
    """128 random bits, URL-safe: unguessable, so IDs cannot be enumerated."""
    return f"{prefix}_{secrets.token_urlsafe(16)}"


@dataclass
class Job:
    id: str
    kind: str
    status: str
    params: dict
    client: str
    idem_key: str | None
    priority: int
    attempts: int
    max_attempts: int
    next_attempt_at: float
    lease_until: float
    worker: str | None
    progress: float
    stage: str
    cancel_requested: bool
    error_code: str | None
    error_message: str | None
    result: dict | None
    created_at: float
    updated_at: float
    started_at: float | None
    finished_at: float | None
    expires_at: float

    @classmethod
    def from_row(cls, r: sqlite3.Row) -> Job:
        d = dict(r)
        d["params"] = json.loads(d["params"])
        d["result"] = json.loads(d["result"]) if d["result"] else None
        d["cancel_requested"] = bool(d["cancel_requested"])
        return cls(**d)


class Store:
    def __init__(self, data_dir: str, result_ttl_s: float = 86400.0):
        self.data_dir = data_dir
        self.result_ttl_s = result_ttl_s
        for sub in ("inbox", "jobs", "uploads"):
            os.makedirs(os.path.join(data_dir, sub), mode=0o700, exist_ok=True)
        self.path = os.path.join(data_dir, "v2m.sqlite3")
        with self._conn() as c:
            c.executescript(SCHEMA)

    # -- plumbing ---------------------------------------------------------
    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        c = sqlite3.connect(self.path, timeout=30.0, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA busy_timeout=30000")
        try:
            yield c
        finally:
            c.close()

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        with self._conn() as c:
            c.execute("BEGIN IMMEDIATE")
            try:
                yield c
                c.execute("COMMIT")
            except BaseException:
                c.execute("ROLLBACK")
                raise

    def job_dir(self, job_id: str) -> str:
        if "/" in job_id or ".." in job_id or not job_id.replace("_", "").replace("-", "").isalnum():
            raise ValueError("bad job id")
        return os.path.join(self.data_dir, "jobs", job_id)

    def inbox_path(self, job_id: str, suffix: str = "video") -> str:
        self.job_dir(job_id)  # validates
        return os.path.join(self.data_dir, "inbox", f"{job_id}.{suffix}")

    def upload_path(self, upload_id: str) -> str:
        if not upload_id.startswith("upl_") or not upload_id[4:].replace("_", "").replace("-", "").isalnum():
            raise ValueError("bad upload id")
        return os.path.join(self.data_dir, "uploads", upload_id)

    # -- jobs -------------------------------------------------------------
    def create_job(self, kind: str, params: dict, client: str, *, status: str = "queued", idem_key: str | None = None,
                   priority: int = 0, job_id: str | None = None, max_attempts: int = 3,
                   expires_at: float | None = None) -> tuple[Job, bool]:
        """Insert a job. Returns (job, created); an existing job with the same idempotency key is returned as-is.

        ``expires_at`` can only shorten the normal retention (a job derived from another expires with it)."""
        now = time.time()
        jid = job_id or new_id("job")
        expiry = now + self.result_ttl_s if expires_at is None else min(now + self.result_ttl_s, expires_at)
        with self._tx() as c:
            if idem_key:
                row = c.execute("SELECT * FROM jobs WHERE client=? AND idem_key=?", (client, idem_key)).fetchone()
                if row is not None:
                    return Job.from_row(row), False
            c.execute(
                "INSERT INTO jobs (id, kind, status, params, client, idem_key, priority, max_attempts, created_at, updated_at, expires_at)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (jid, kind, status, json.dumps(params), client, idem_key, priority, max_attempts, now, now, expiry),
            )
            row = c.execute("SELECT * FROM jobs WHERE id=?", (jid,)).fetchone()
        return Job.from_row(row), True

    def find_idem(self, client: str, idem_key: str | None) -> Job | None:
        """The live job this client already created with this idempotency key, if any."""
        if not idem_key:
            return None
        with self._conn() as c:
            row = c.execute("SELECT * FROM jobs WHERE client=? AND idem_key=?", (client, idem_key)).fetchone()
        if row is None:
            return None
        job = Job.from_row(row)
        return None if job.expires_at < time.time() else job

    def get(self, job_id: str) -> Job | None:
        with self._conn() as c:
            row = c.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row is None:
            return None
        job = Job.from_row(row)
        return None if job.expires_at < time.time() else job

    def counts(self) -> dict[str, int]:
        with self._conn() as c:
            rows = c.execute("SELECT status, COUNT(*) n FROM jobs GROUP BY status").fetchall()
        return {r["status"]: r["n"] for r in rows}

    def active_for_client(self, client: str) -> int:
        with self._conn() as c:
            q = ",".join("?" * len(ACTIVE))
            return int(c.execute(f"SELECT COUNT(*) FROM jobs WHERE client=? AND status IN ({q})",  # noqa: S608 - placeholders only
                                 (client, *ACTIVE)).fetchone()[0])

    def still_active(self, job_ids: list[str]) -> set[str]:
        if not job_ids:
            return set()
        with self._conn() as c:
            q, a = ",".join("?" * len(job_ids)), ",".join("?" * len(ACTIVE))
            rows = c.execute(f"SELECT id FROM jobs WHERE id IN ({q}) AND status IN ({a})",  # noqa: S608 - placeholders only
                             (*job_ids, *ACTIVE)).fetchall()
        return {r["id"] for r in rows}

    def active_count(self) -> int:
        with self._conn() as c:
            return int(c.execute(f"SELECT COUNT(*) FROM jobs WHERE status IN {ACTIVE}").fetchone()[0])  # noqa: S608 - interpolates code constants/column names only; values are bound

    def ahead_of(self, job: Job) -> int:
        with self._conn() as c:
            return int(c.execute(
                "SELECT COUNT(*) FROM jobs WHERE status IN ('fetch_pending','queued','running','fetching') AND id != ? AND "
                "(status='running' OR priority > ? OR (priority = ? AND created_at < ?))",
                (job.id, job.priority, job.priority, job.created_at)).fetchone()[0])

    def jobs_ahead(self, job: Job) -> list[Job]:
        """The unfinished jobs that will be handled before this one (running ones included)."""
        with self._conn() as c:
            rows = c.execute(
                "SELECT * FROM jobs WHERE status IN ('fetch_pending','queued','running','fetching') AND id != ? AND "
                "(status='running' OR priority > ? OR (priority = ? AND created_at < ?))",
                (job.id, job.priority, job.priority, job.created_at)).fetchall()
        return [Job.from_row(r) for r in rows]

    def capture_rate(self, default: float) -> float:
        """Recent wall seconds of capture work per second of captured motion (last 20 finished captures)."""
        with self._conn() as c:
            rows = c.execute("SELECT finished_at - started_at AS took, result FROM jobs WHERE kind='capture' AND "
                             "status='done' AND started_at IS NOT NULL ORDER BY finished_at DESC LIMIT 20").fetchall()
        rates = []
        for r in rows:
            res = json.loads(r["result"]) if r["result"] else {}
            dur = res.get("processed_s") or res.get("duration_s") or 0
            if dur >= 1.0 and r["took"]:
                rates.append(float(r["took"]) / float(dur))
        return sum(rates) / len(rates) if rates else default

    def claim(self, worker: str, lease_s: float, statuses: tuple[str, ...] = ("queued",)) -> Job | None:
        now = time.time()
        with self._tx() as c:
            q = ",".join("?" * len(statuses))
            row = c.execute(
                f"SELECT id FROM jobs WHERE status IN ({q}) AND next_attempt_at <= ? AND cancel_requested = 0"  # noqa: S608 - interpolates code constants/column names only; values are bound
                " ORDER BY priority DESC, created_at ASC LIMIT 1", (*statuses, now)).fetchone()
            if row is None:
                return None
            new_status = "running" if "queued" in statuses else "fetching"
            c.execute("UPDATE jobs SET status=?, worker=?, lease_until=?, attempts=attempts+1, updated_at=?,"
                      " started_at=COALESCE(started_at, ?) WHERE id=?",
                      (new_status, worker, now + lease_s, now, now, row["id"]))
            got = c.execute("SELECT * FROM jobs WHERE id=?", (row["id"],)).fetchone()
        return Job.from_row(got)

    def heartbeat(self, job_id: str, worker: str, lease_s: float, progress: float | None = None, stage: str | None = None) -> bool:
        """Renew the lease. Returns False if the job was cancelled or taken away."""
        now = time.time()
        with self._tx() as c:
            row = c.execute("SELECT worker, cancel_requested, status FROM jobs WHERE id=?", (job_id,)).fetchone()
            if row is None or row["worker"] != worker or row["status"] not in ("running", "fetching"):
                return False
            sets = ["lease_until=?", "updated_at=?"]
            vals: list = [now + lease_s, now]
            if progress is not None:
                sets.append("progress=?")
                vals.append(round(float(progress), 4))
            if stage is not None:
                sets.append("stage=?")
                vals.append(stage)
            c.execute(f"UPDATE jobs SET {', '.join(sets)} WHERE id=?", (*vals, job_id))  # noqa: S608 - interpolates code constants/column names only; values are bound
            return not row["cancel_requested"]

    def set_status(self, job_id: str, status: str, **fields) -> None:
        now = time.time()
        fields = {k: (json.dumps(v) if k in ("result", "params") and v is not None else v) for k, v in fields.items()}
        if status in ("done", "failed", "cancelled"):
            fields.setdefault("finished_at", now)
            fields.setdefault("progress", 1.0 if status == "done" else None)
            if fields.get("progress") is None:
                fields.pop("progress")
        with self._tx() as c:
            if status in ("failed", "cancelled") and "params" not in fields:
                # A job that ends without a result forgets the URL it was given.
                row = c.execute("SELECT params FROM jobs WHERE id=?", (job_id,)).fetchone()
                if row is not None:
                    fields["params"] = json.dumps({k: v for k, v in json.loads(row["params"]).items() if k != "url"})
            sets = ", ".join(f"{k}=?" for k in fields)
            c.execute(f"UPDATE jobs SET status=?, updated_at=?{', ' + sets if sets else ''} WHERE id=?",  # noqa: S608 - interpolates code constants/column names only; values are bound
                      (status, now, *fields.values(), job_id))

    def finish_fetch(self, job_id: str, params: dict) -> bool:
        """A download finished: queue the job, unless it was cancelled meanwhile (then cancel it). Atomic."""
        now = time.time()
        with self._tx() as c:
            row = c.execute("SELECT cancel_requested FROM jobs WHERE id=?", (job_id,)).fetchone()
            if row is None:
                return False
            if row["cancel_requested"]:
                c.execute("UPDATE jobs SET status='cancelled', params=?, finished_at=?, updated_at=?, error_code='cancelled', "
                          "error_message='Cancelled during download.' WHERE id=?", (json.dumps(params), now, now, job_id))
                return False
            # started_at is cleared so the worker's claim records when the capture itself started.
            c.execute("UPDATE jobs SET status='queued', params=?, worker=NULL, lease_until=0, attempts=0, next_attempt_at=0, "
                      "stage='queued', error_code=NULL, error_message=NULL, started_at=NULL, updated_at=? WHERE id=?",
                      (json.dumps(params), now, job_id))
        return True

    def retry_later(self, job: Job, code: str, message: str) -> bool:
        """Schedule a retry with exponential backoff; returns False (and fails the job) when out of attempts."""
        if job.attempts >= job.max_attempts:
            self.set_status(job.id, "failed", error_code=code, error_message=message)
            return False
        delay = min(300.0, 10.0 * 2 ** (job.attempts - 1))
        back = "fetching" if job.status == "fetching" else "queued"
        self.set_status(job.id, back, next_attempt_at=time.time() + delay, worker=None, lease_until=0,
                        error_code=code, error_message=message)
        # a fetch retry waits in 'fetching' but must be claimable again
        if back == "fetching":
            with self._tx() as c:
                c.execute("UPDATE jobs SET status='fetch_pending' WHERE id=?", (job.id,))
        return True

    def request_cancel(self, job_id: str) -> Job | None:
        with self._tx() as c:
            row = c.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
            if row is None:
                return None
            if row["status"] in ("queued", "fetch_pending"):
                params = c.execute("SELECT params FROM jobs WHERE id=?", (job_id,)).fetchone()["params"]
                params = json.dumps({k: v for k, v in json.loads(params).items() if k != "url"})
                c.execute("UPDATE jobs SET status='cancelled', cancel_requested=1, finished_at=?, updated_at=?, params=?, "
                          "error_code='cancelled', error_message='Cancelled before it started.' WHERE id=?",
                          (time.time(), time.time(), params, job_id))
            elif row["status"] in ("running", "fetching", "pending_input"):
                c.execute("UPDATE jobs SET cancel_requested=1, updated_at=? WHERE id=?", (time.time(), job_id))
        job = self.get(job_id)
        if job is not None and job.status == "cancelled":
            self.delete_inputs(job_id)
        return job

    def recover_expired_leases(self) -> int:
        """Jobs whose worker vanished go back to the queue (or fail when out of attempts)."""
        now = time.time()
        n = 0
        with self._conn() as c:
            rows = c.execute("SELECT * FROM jobs WHERE status IN ('running','fetching') AND lease_until < ?", (now,)).fetchall()
        for r in rows:
            # Take the job over atomically, so the API's janitor and the worker never both re-queue it.
            with self._tx() as c:
                took = c.execute("UPDATE jobs SET lease_until=? WHERE id=? AND status=? AND lease_until < ?",
                                 (now + 60.0, r["id"], r["status"], now)).rowcount
            if not took:
                continue
            job = Job.from_row(r)
            if job.cancel_requested:
                self.set_status(job.id, "cancelled", error_code="cancelled", error_message="Cancelled.")
                self.delete_inputs(job.id)
            else:
                self.retry_later(job, "worker_lost", "The worker stopped while handling this job; it was retried.")
                if self.get(job.id) and self.get(job.id).status == "failed":  # type: ignore[union-attr]
                    self.delete_inputs(job.id)
            n += 1
        # A job cancelled in the instant it was being queued must not sit in the queue unclaimable.
        with self._tx() as c:
            stuck = [x["id"] for x in c.execute("SELECT id FROM jobs WHERE status='queued' AND cancel_requested=1").fetchall()]
            c.execute("UPDATE jobs SET status='cancelled', finished_at=?, updated_at=?, error_code='cancelled', "
                      "error_message='Cancelled.' WHERE status='queued' AND cancel_requested=1", (now, now))
        for jid in stuck:
            self.delete_inputs(jid)
        return n

    # -- uploads ----------------------------------------------------------
    def create_upload(self, client: str, kind: str, ttl_s: float) -> str:
        uid = new_id("upl")
        now = time.time()
        with self._tx() as c:
            c.execute("INSERT INTO uploads (id, client, kind, status, created_at, expires_at) VALUES (?,?,?,?,?,?)",
                      (uid, client, kind, "open", now, now + ttl_s))
        return uid

    def get_upload(self, upload_id: str) -> sqlite3.Row | None:
        with self._conn() as c:
            return c.execute("SELECT * FROM uploads WHERE id=?", (upload_id,)).fetchone()

    def begin_upload(self, upload_id: str) -> bool:
        """open -> receiving, atomically: one PUT per upload, never two interleaved."""
        with self._tx() as c:
            return c.execute("UPDATE uploads SET status='receiving' WHERE id=? AND status='open' AND expires_at >= ?",
                             (upload_id, time.time())).rowcount == 1

    def open_uploads(self) -> int:
        with self._conn() as c:
            # every upload that may still hold (or be about to hold) a file on disk
            return int(c.execute("SELECT COUNT(*) FROM uploads WHERE status IN ('open','receiving','complete') AND expires_at >= ?",
                                 (time.time(),)).fetchone()[0])

    def mark_upload(self, upload_id: str, status: str, size: int = 0, use_within_s: float | None = None) -> bool:
        """Set an upload's status. ``use_within_s``: a finished upload gets a fresh window to be used by a job."""
        with self._tx() as c:
            if use_within_s is not None:
                n = c.execute("UPDATE uploads SET status=?, bytes=?, expires_at=? WHERE id=?",
                              (status, size, time.time() + use_within_s, upload_id)).rowcount
            else:
                n = c.execute("UPDATE uploads SET status=?, bytes=? WHERE id=?", (status, size, upload_id)).rowcount
        return n == 1

    def consume_upload(self, upload_id: str, client: str) -> bool:
        """Atomically hand an uploaded file to a job (one use only)."""
        with self._tx() as c:
            row = c.execute("SELECT * FROM uploads WHERE id=?", (upload_id,)).fetchone()
            if row is None or row["status"] != "complete" or row["expires_at"] < time.time():
                return False
            c.execute("UPDATE uploads SET status='used' WHERE id=?", (upload_id,))
        return True

    # -- retention --------------------------------------------------------
    def delete_job(self, job_id: str) -> list[str]:
        """Delete a job's files, inputs and record now, and every loop or retarget made from it (they carry a copy
        of its preview video). Returns the ids deleted."""
        todo, done = [job_id], []
        while todo:
            jid = todo.pop()
            with self._conn() as c:
                todo += [r["id"] for r in c.execute("SELECT id FROM jobs WHERE json_extract(params, '$.motion_id') = ?",
                                                    (jid,)).fetchall() if r["id"] not in done]
            shutil.rmtree(self.job_dir(jid), ignore_errors=True)
            self.delete_inputs(jid)
            with self._tx() as c:
                c.execute("DELETE FROM jobs WHERE id=?", (jid,))
            done.append(jid)
        return done

    def delete_inputs(self, job_id: str) -> None:
        for suffix in ("video", "avatar", "video.part", "avatar.part"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(self.inbox_path(job_id, suffix))

    def sweep(self) -> dict[str, int]:
        """Delete expired results, expired uploads and orphaned inputs."""
        now = time.time()
        removed = {"jobs": 0, "uploads": 0, "orphans": 0}
        with self._conn() as c:
            expired = [r["id"] for r in c.execute("SELECT id FROM jobs WHERE expires_at < ?", (now,)).fetchall()]
            # A PUT still streaming in when its window closes gets the download time limit's grace (one hour).
            old_uploads = [r["id"] for r in c.execute(
                "SELECT id FROM uploads WHERE expires_at < ? AND (status != 'receiving' OR expires_at < ?)",
                (now, now - UPLOAD_GRACE_S)).fetchall()]
        for jid in expired:
            shutil.rmtree(self.job_dir(jid), ignore_errors=True)
            self.delete_inputs(jid)
            with self._tx() as c:
                c.execute("DELETE FROM jobs WHERE id=?", (jid,))
            removed["jobs"] += 1
        for uid in old_uploads:
            for suffix in ("", ".part"):
                with contextlib.suppress(FileNotFoundError):
                    os.remove(self.upload_path(uid) + suffix)
            with self._tx() as c:
                c.execute("DELETE FROM uploads WHERE id=?", (uid,))
            removed["uploads"] += 1
        # List the files first, then read which jobs are live: a file that arrives in between is not listed.
        inbox = os.path.join(self.data_dir, "inbox")
        names = os.listdir(inbox)
        uploads_dir = os.path.join(self.data_dir, "uploads")
        upload_names = os.listdir(uploads_dir)
        with self._conn() as c:
            live = {r["id"] for r in c.execute(f"SELECT id FROM jobs WHERE status IN {ACTIVE}").fetchall()}  # noqa: S608 - interpolates code constants/column names only; values are bound
            # Files of uploads whose row still exists are left alone: a 'used' one is being moved into the inbox.
            open_ups = {r["id"] for r in c.execute("SELECT id FROM uploads").fetchall()} - set(old_uploads)
        for name in upload_names:  # partial or abandoned uploads whose window has closed
            if name.split(".", 1)[0] not in open_ups:
                with contextlib.suppress(FileNotFoundError):
                    os.remove(os.path.join(uploads_dir, name))
                removed["orphans"] += 1
        for name in names:
            jid = name.split(".", 1)[0]
            p = os.path.join(inbox, name)
            try:
                if jid not in live or now - os.path.getmtime(p) > ORPHAN_INPUT_S * 3:
                    os.remove(p)
                    removed["orphans"] += 1
            except FileNotFoundError:
                pass
        jobs_root = os.path.join(self.data_dir, "jobs")
        with self._conn() as c:
            known = {r["id"] for r in c.execute("SELECT id FROM jobs").fetchall()}
        for name in os.listdir(jobs_root):
            if name not in known:
                shutil.rmtree(os.path.join(jobs_root, name), ignore_errors=True)
                removed["orphans"] += 1
        return removed

    # -- metrics ----------------------------------------------------------
    def metric_add(self, name: str, value: float = 1.0, **labels: str) -> None:
        key = json.dumps(labels, sort_keys=True)
        with self._tx() as c:
            c.execute("INSERT INTO metrics (name, labels, value) VALUES (?,?,?) "
                      "ON CONFLICT(name, labels) DO UPDATE SET value = value + excluded.value", (name, key, value))

    def metrics(self) -> list[tuple[str, dict, float]]:
        with self._conn() as c:
            rows = c.execute("SELECT * FROM metrics ORDER BY name, labels").fetchall()
        return [(r["name"], json.loads(r["labels"]), r["value"]) for r in rows]
