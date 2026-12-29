"""SQLite state: idempotency, the inbox, the durable job queue, quotas, spend and follow-ups.

One connection guarded by a lock (WAL mode) is plenty for a single bot process. Nothing here
stores message text or images: images live as short-lived files under DATA_DIR/tmp and are
referenced by path until they are purged.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS seen_events (
    conversation_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    seen_at REAL NOT NULL,
    PRIMARY KEY (conversation_id, event_id)
);
CREATE TABLE IF NOT EXISTS cursors (
    conversation_id TEXT PRIMARY KEY,
    bootstrapped INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at REAL NOT NULL,
    UNIQUE (conversation_id, event_id)
);
CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    conversation_id TEXT,
    welcomed INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'idle',
    state_data TEXT NOT NULL DEFAULT '{}',
    refusals TEXT NOT NULL DEFAULT '[]',
    cooldown_until REAL NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS usage (
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    idem_key TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    next_run_at REAL NOT NULL,
    lease_until REAL NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    checkpoint TEXT NOT NULL DEFAULT '{}',
    error TEXT,
    reserved_usd REAL NOT NULL DEFAULT 0,
    counted INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL,
    finished_at REAL
);
CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(status, next_run_at);
CREATE TABLE IF NOT EXISTS spend (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    job_id TEXT,
    provider TEXT NOT NULL,
    item TEXT NOT NULL,
    usd REAL NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS spend_day ON spend(day);
CREATE TABLE IF NOT EXISTS alerts (
    day TEXT NOT NULL,
    threshold INTEGER NOT NULL,
    PRIMARY KEY (day, threshold)
);
CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
    user_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    data TEXT NOT NULL,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS metrics (
    day TEXT NOT NULL,
    name TEXT NOT NULL,
    value REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (day, name)
);
DROP TABLE IF EXISTS watched;  -- a list of threads by user id that older versions kept and nothing read
"""


PENDING_TTL_S = 2 * 3600


def utc_day(ts: float | None = None) -> str:
    return datetime.fromtimestamp(ts if ts is not None else time.time(), tz=timezone.utc).strftime("%Y-%m-%d")


class Store:
    def __init__(self, path: Path | str, clock=time.time) -> None:
        self.path = Path(path)
        if str(path) != ":memory:":
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self.clock = clock
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(SCHEMA)
        self._hash_conversations()

    # -- plumbing -----------------------------------------------------------------------

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield self._conn
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise
            else:
                self._conn.execute("COMMIT")

    def _one(self, sql: str, args: tuple = ()) -> sqlite3.Row | None:
        with self._lock:
            return self._conn.execute(sql, args).fetchone()

    def _all(self, sql: str, args: tuple = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn.execute(sql, args).fetchall()

    def _exec(self, sql: str, args: tuple = ()) -> int:
        with self._lock:
            return self._conn.execute(sql, args).rowcount

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # -- delivery bookkeeping -------------------------------------------------------------
    # A 1:1 conversation id is made of the two user ids, so these tables only hold its keyed hash. What was
    # already handled can then outlive /delete (a deleted person's old messages are not answered again), and so
    # can the thread's cursor (it is not new again, so every message sent after /delete is read).

    def _hash_conversations(self) -> None:
        """Rows written before conversation ids were hashed."""
        with self.tx() as c:
            for table in ("seen_events", "cursors"):
                for row in c.execute(
                    f"SELECT DISTINCT conversation_id FROM {table} WHERE conversation_id NOT LIKE 'h:%'"  # noqa: S608
                ).fetchall():
                    c.execute(f"UPDATE OR REPLACE {table} SET conversation_id=? WHERE conversation_id=?",  # noqa: S608
                              (self._carry_key(row["conversation_id"]), row["conversation_id"]))

    def seen(self, conversation_id: str, event_id: str) -> bool:
        return self._one(
            "SELECT 1 FROM seen_events WHERE conversation_id=? AND event_id=?",
            (self._carry_key(conversation_id), event_id),
        ) is not None

    def mark_seen(self, conversation_id: str, event_id: str) -> None:
        self._exec(
            "INSERT OR IGNORE INTO seen_events(conversation_id, event_id, seen_at) VALUES (?,?,?)",
            (self._carry_key(conversation_id), event_id, self.clock()),
        )

    def bootstrapped(self, conversation_id: str) -> bool:
        row = self._one("SELECT bootstrapped FROM cursors WHERE conversation_id=?", (self._carry_key(conversation_id),))
        return bool(row and row["bootstrapped"])

    def set_bootstrapped(self, conversation_id: str) -> None:
        self._exec(
            "INSERT INTO cursors(conversation_id, bootstrapped) VALUES (?,1) "
            "ON CONFLICT(conversation_id) DO UPDATE SET bootstrapped=1",
            (self._carry_key(conversation_id),),
        )

    # -- inbox: inbound messages are recorded before they are acknowledged ----------------

    def inbox_add(self, conversation_id: str, event_id: str, sender_id: str, payload: dict[str, Any]) -> bool:
        """Record an inbound message once. False when this event was already recorded."""
        with self.tx() as c:
            cur = c.execute(
                "INSERT OR IGNORE INTO inbox(conversation_id, event_id, sender_id, payload, created_at) "
                "VALUES (?,?,?,?,?)",
                (conversation_id, event_id, sender_id, json.dumps(payload), self.clock()),
            )
            c.execute(
                "INSERT OR IGNORE INTO seen_events(conversation_id, event_id, seen_at) VALUES (?,?,?)",
                (self._carry_key(conversation_id), event_id, self.clock()),
            )
            return cur.rowcount == 1

    def inbox_pending(self, limit: int = 100) -> list[dict[str, Any]]:
        rows = self._all("SELECT * FROM inbox WHERE status='pending' ORDER BY id LIMIT ?", (limit,))
        return [
            {
                "id": r["id"],
                "conversation_id": r["conversation_id"],
                "event_id": r["event_id"],
                "sender_id": r["sender_id"],
                "payload": json.loads(r["payload"]),
            }
            for r in rows
        ]

    def inbox_done(self, row_id: int) -> None:
        # The payload can name temp files; drop it once handled.
        self._exec("UPDATE inbox SET status='done', payload='{}' WHERE id=?", (row_id,))

    # -- users ----------------------------------------------------------------------------

    def user(self, user_id: str) -> dict[str, Any]:
        row = self._one("SELECT * FROM users WHERE user_id=?", (user_id,))
        if row is None:
            return {
                "user_id": user_id,
                "conversation_id": None,
                "welcomed": False,
                "state": "idle",
                "state_data": {},
                "refusals": [],
                "cooldown_until": 0.0,
                "exists": False,
            }
        return {
            "user_id": row["user_id"],
            "conversation_id": row["conversation_id"],
            "welcomed": bool(row["welcomed"]),
            "state": row["state"],
            "state_data": json.loads(row["state_data"]),
            "refusals": json.loads(row["refusals"]),
            "cooldown_until": float(row["cooldown_until"]),
            "exists": True,
        }

    def save_user(self, user: dict[str, Any]) -> None:
        data = user.get("state_data") or {}
        if user.get("state", "idle") != "idle" and "since" not in data:
            data["since"] = self.clock()  # pending-answer expiry counts from here, not from later saves
            user["state_data"] = data
        self._exec(
            "INSERT INTO users(user_id, conversation_id, welcomed, state, state_data, refusals, cooldown_until, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET "
            "conversation_id=excluded.conversation_id, welcomed=excluded.welcomed, state=excluded.state, "
            "state_data=excluded.state_data, refusals=excluded.refusals, cooldown_until=excluded.cooldown_until, "
            "updated_at=excluded.updated_at",
            (
                user["user_id"],
                user.get("conversation_id"),
                int(bool(user.get("welcomed"))),
                user.get("state", "idle"),
                json.dumps(user.get("state_data") or {}),
                json.dumps(user.get("refusals") or []),
                float(user.get("cooldown_until") or 0),
                self.clock(),
            ),
        )

    def delete_user(self, user_id: str) -> dict[str, Any]:
        """Erase everything tied to a user. Returns the file paths the caller must unlink."""
        paths: list[str] = []
        # Limits outlive /delete under a keyed hash, so /delete can't reset a quota or a cooldown.
        today = utc_day(self.clock())
        counts = (user_id, f"{user_id}#triage", f"{user_id}#triage_told")
        carry = {self._carry_key(k): self.usage(k) for k in counts}
        cooldown = max(self.user(user_id)["cooldown_until"], self.carried_cooldown(user_id))
        cooldown_key = "cooldown:" + self._carry_key(user_id)
        with self.tx() as c:
            pending = c.execute("SELECT state_data FROM users WHERE user_id=?", (user_id,)).fetchone()
            if pending:
                path = json.loads(pending["state_data"]).get("image_path")
                if path:
                    paths.append(path)
            asset = c.execute("SELECT data FROM assets WHERE user_id=?", (user_id,)).fetchone()
            if asset:
                paths.extend(p for p in json.loads(asset["data"]).get("paths", []) if p)
            for row in c.execute("SELECT data FROM links WHERE user_id=?", (user_id,)).fetchall():
                path = json.loads(row["data"]).get("path")
                if path:
                    paths.append(path)
            for row in c.execute(
                "SELECT payload, checkpoint FROM jobs WHERE user_id=? AND status IN ('queued','running')", (user_id,)
            ).fetchall():
                for blob in (row["payload"], row["checkpoint"]):
                    paths.extend(p for p in json.loads(blob).get("paths", []) if p)
            for row in c.execute(
                "SELECT payload FROM inbox WHERE sender_id=? AND status='pending'", (user_id,)
            ).fetchall():
                paths.extend(p for p in json.loads(row["payload"]).get("images", []) if p)
            jobs = c.execute(
                "UPDATE jobs SET status='cancelled', payload='{}', checkpoint='{}', finished_at=? "
                "WHERE user_id=? AND status IN ('queued','running')",
                (self.clock(), user_id),
            ).rowcount
            c.execute("UPDATE jobs SET payload='{}', checkpoint='{}' WHERE user_id=?", (user_id,))
            c.execute("DELETE FROM assets WHERE user_id=?", (user_id,))
            c.execute("DELETE FROM links WHERE user_id=?", (user_id,))
            c.execute("DELETE FROM usage WHERE user_id IN (?, ?, ?)", counts)
            c.execute("UPDATE inbox SET status='done', payload='{}' WHERE sender_id=?", (user_id,))
            c.execute("DELETE FROM users WHERE user_id=?", (user_id,))
            # Job rows keep counts for /stats but lose the link to the person.
            c.execute("UPDATE jobs SET user_id='deleted', conversation_id='', idem_key='deleted:' || id WHERE user_id=?",
                      (user_id,))
            c.execute("DELETE FROM inbox WHERE sender_id=?", (user_id,))
            for key, count in carry.items():
                c.execute("DELETE FROM usage WHERE user_id=?", (key,))
                if count:
                    c.execute("INSERT INTO usage(user_id, day, count) VALUES (?,?,?)", (key, today, count))
            if cooldown > self.clock():
                c.execute("INSERT INTO kv(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                          (cooldown_key, str(cooldown)))
        return {"paths": paths, "cancelled_jobs": jobs}

    # -- quotas ---------------------------------------------------------------------------

    def _carry_key(self, key: str) -> str:
        """A keyed hash standing in for a user or conversation id (limits survive /delete, the id does not)."""
        secret = self.get_kv("carry_secret")
        if not secret:
            secret = secrets.token_hex(32)
            self.set_kv("carry_secret", secret)
        user_id, _, suffix = key.partition("#")
        digest = hmac.new(bytes.fromhex(secret), user_id.encode(), hashlib.sha256).hexdigest()[:32]
        return f"h:{digest}" + (f"#{suffix}" if suffix else "")

    def usage(self, user_id: str, day: str | None = None) -> int:
        day = day or utc_day(self.clock())
        total = 0
        for key in (user_id, self._carry_key(user_id)):
            row = self._one("SELECT count FROM usage WHERE user_id=? AND day=?", (key, day))
            total += int(row["count"]) if row else 0
        return total

    def carried_cooldown(self, user_id: str) -> float:
        raw = self.get_kv("cooldown:" + self._carry_key(user_id))
        return float(raw) if raw else 0.0

    def add_usage(self, user_id: str, delta: int, day: str | None = None) -> None:
        if delta < 0:  # only takes back what is there: a refund after /delete must not write the id again
            self._exec("UPDATE usage SET count=MAX(0, count + ?) WHERE user_id=? AND day=?",
                       (delta, user_id, day or utc_day(self.clock())))
            return
        self._exec(
            "INSERT INTO usage(user_id, day, count) VALUES (?,?,?) "
            "ON CONFLICT(user_id, day) DO UPDATE SET count=usage.count + excluded.count",
            (user_id, day or utc_day(self.clock()), delta),
        )

    # -- spend ----------------------------------------------------------------------------

    def record_spend(self, job_id: str | None, provider: str, item: str, usd: float) -> None:
        self._exec(
            "INSERT INTO spend(day, job_id, provider, item, usd, created_at) VALUES (?,?,?,?,?,?)",
            (utc_day(self.clock()), job_id, provider, item, float(usd), self.clock()),
        )

    def spent(self, day: str | None = None) -> float:
        row = self._one("SELECT COALESCE(SUM(usd),0) AS s FROM spend WHERE day=?", (day or utc_day(self.clock()),))
        return float(row["s"]) if row else 0.0

    def job_spend(self, job_id: str) -> float:
        row = self._one("SELECT COALESCE(SUM(usd),0) AS s FROM spend WHERE job_id=?", (job_id,))
        return float(row["s"]) if row else 0.0

    def reserved(self) -> float:
        row = self._one(
            "SELECT COALESCE(SUM(reserved_usd),0) AS s FROM jobs WHERE status IN ('queued','running')"
        )
        return float(row["s"]) if row else 0.0

    def spend_breakdown(self, day: str | None = None) -> list[dict[str, Any]]:
        rows = self._all(
            "SELECT provider, item, COUNT(*) AS n, SUM(usd) AS usd FROM spend WHERE day=? GROUP BY provider, item",
            (day or utc_day(self.clock()),),
        )
        return [dict(r) for r in rows]

    def alert_once(self, threshold: int, day: str | None = None) -> bool:
        return self._exec(
            "INSERT OR IGNORE INTO alerts(day, threshold) VALUES (?,?)", (day or utc_day(self.clock()), threshold)
        ) == 1

    # -- metrics (counts only) ------------------------------------------------------------

    def bump(self, name: str, delta: float = 1, day: str | None = None) -> None:
        self._exec(
            "INSERT INTO metrics(day, name, value) VALUES (?,?,?) "
            "ON CONFLICT(day, name) DO UPDATE SET value = metrics.value + ?",
            (day or utc_day(self.clock()), name, delta, delta),
        )

    def metrics(self, day: str | None = None) -> dict[str, float]:
        rows = self._all("SELECT name, value FROM metrics WHERE day=?", (day or utc_day(self.clock()),))
        return {r["name"]: r["value"] for r in rows}

    # -- kv -------------------------------------------------------------------------------

    def get_kv(self, key: str, default: str = "") -> str:
        row = self._one("SELECT value FROM kv WHERE key=?", (key,))
        return str(row["value"]) if row else default

    def set_kv(self, key: str, value: str) -> None:
        self._exec(
            "INSERT INTO kv(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value)
        )

    # -- durable job queue ----------------------------------------------------------------

    def enqueue(
        self,
        idem_key: str,
        user_id: str,
        conversation_id: str,
        kind: str,
        payload: dict[str, Any],
        *,
        reserved_usd: float = 0.0,
        max_attempts: int = 3,
        counted: bool = False,
    ) -> tuple[str, bool]:
        """Add a job once per idempotency key. Returns (job id, created)."""
        now = self.clock()
        job_id = uuid.uuid4().hex
        with self.tx() as c:
            existing = c.execute("SELECT id FROM jobs WHERE idem_key=?", (idem_key,)).fetchone()
            if existing:
                return str(existing["id"]), False
            c.execute(
                "INSERT INTO jobs(id, idem_key, user_id, conversation_id, kind, status, attempts, max_attempts, "
                "next_run_at, payload, reserved_usd, counted, created_at, updated_at) "
                "VALUES (?,?,?,?,?,'queued',0,?,?,?,?,?,?,?)",
                (
                    job_id, idem_key, user_id, conversation_id, kind, max_attempts, now,
                    json.dumps(payload), reserved_usd, int(counted), now, now,
                ),
            )
        return job_id, True

    def claim(self, lease_s: float) -> dict[str, Any] | None:
        """Take the next ready job and lease it. Expired leases (a crash mid-job) are reclaimed."""
        now = self.clock()
        with self.tx() as c:
            row = c.execute(
                "SELECT * FROM jobs WHERE (status='queued' AND next_run_at<=?) "
                "OR (status='running' AND lease_until<?) ORDER BY next_run_at, created_at LIMIT 1",
                (now, now),
            ).fetchone()
            if row is None:
                return None
            c.execute(
                "UPDATE jobs SET status='running', attempts=attempts+1, lease_until=?, updated_at=? WHERE id=?",
                (now + lease_s, now, row["id"]),
            )
        job = self._job(row)
        job["attempts"] += 1
        job["status"] = "running"
        return job

    def _job(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "idem_key": row["idem_key"],
            "user_id": row["user_id"],
            "conversation_id": row["conversation_id"],
            "kind": row["kind"],
            "status": row["status"],
            "attempts": int(row["attempts"]),
            "max_attempts": int(row["max_attempts"]),
            "payload": json.loads(row["payload"]),
            "checkpoint": json.loads(row["checkpoint"]),
            "error": row["error"],
            "reserved_usd": float(row["reserved_usd"]),
            "counted": bool(row["counted"]),
            "created_at": float(row["created_at"]),
        }

    def job(self, job_id: str) -> dict[str, Any] | None:
        row = self._one("SELECT * FROM jobs WHERE id=?", (job_id,))
        return self._job(row) if row else None

    def checkpoint(self, job_id: str, data: dict[str, Any], lease_s: float | None = None) -> None:
        """Save a running job's progress. A job cancelled meanwhile keeps its cleared row: the paths name the person."""
        now = self.clock()
        if lease_s is None:
            self._exec("UPDATE jobs SET checkpoint=?, updated_at=? WHERE id=? AND status='running'",
                       (json.dumps(data), now, job_id))
        else:
            self._exec(
                "UPDATE jobs SET checkpoint=?, lease_until=?, updated_at=? WHERE id=? AND status='running'",
                (json.dumps(data), now + lease_s, now, job_id),
            )

    def finish(self, job_id: str, status: str, error: str | None = None) -> None:
        now = self.clock()
        self._exec(
            "UPDATE jobs SET status=?, error=?, reserved_usd=0, lease_until=0, finished_at=?, updated_at=?, "
            "payload='{}', checkpoint='{}' WHERE id=? AND status IN ('queued','running')",
            (status, error, now, now, job_id),
        )

    def retry_later(self, job_id: str, delay_s: float, error: str) -> None:
        now = self.clock()
        self._exec(
            "UPDATE jobs SET status='queued', next_run_at=?, lease_until=0, error=?, updated_at=? "
            "WHERE id=? AND status='running'",
            (now + delay_s, error, now, job_id),
        )

    def job_status(self, job_id: str) -> str | None:
        row = self._one("SELECT status FROM jobs WHERE id=?", (job_id,))
        return str(row["status"]) if row else None

    def queue_depth(self) -> dict[str, int]:
        rows = self._all("SELECT status, COUNT(*) AS n FROM jobs WHERE status IN ('queued','running') GROUP BY status")
        out = {"queued": 0, "running": 0}
        for r in rows:
            out[r["status"]] = int(r["n"])
        return out

    def active_jobs(self, user_id: str) -> int:
        row = self._one(
            "SELECT COUNT(*) AS n FROM jobs WHERE user_id=? AND status IN ('queued','running')", (user_id,)
        )
        return int(row["n"]) if row else 0

    def active_job_id(self, user_id: str) -> str | None:
        """A queued or running job of this person, if any (the oldest)."""
        row = self._one(
            "SELECT id FROM jobs WHERE user_id=? AND status IN ('queued','running') ORDER BY created_at, id LIMIT 1",
            (user_id,),
        )
        return str(row["id"]) if row else None

    def jobs_finished(self, day: str | None = None) -> dict[str, int]:
        day = day or utc_day(self.clock())
        start = datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
        rows = self._all(
            "SELECT kind, status, COUNT(*) AS n FROM jobs WHERE finished_at>=? AND finished_at<? GROUP BY kind, status",
            (start, start + 86400),
        )
        out: dict[str, int] = {}
        for r in rows:
            out[f"{r['kind']}:{r['status']}"] = int(r["n"])
        return out

    # -- follow-up assets and links -------------------------------------------------------

    def set_assets(self, user_id: str, data: dict[str, Any], ttl_s: float) -> list[str]:
        """Replace a user's follow-up assets. Returns the paths of the replaced set to unlink."""
        with self.tx() as c:
            old = c.execute("SELECT data FROM assets WHERE user_id=?", (user_id,)).fetchone()
            c.execute(
                "INSERT INTO assets(user_id, data, expires_at) VALUES (?,?,?) "
                "ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, expires_at=excluded.expires_at",
                (user_id, json.dumps(data), self.clock() + ttl_s),
            )
        if not old:
            return []
        keep = set(data.get("paths", []))
        return [p for p in json.loads(old["data"]).get("paths", []) if p and p not in keep]

    def update_assets(self, user_id: str, data: dict[str, Any]) -> None:
        """Change follow-up data without extending how long it is kept."""
        self._exec("UPDATE assets SET data=? WHERE user_id=?", (json.dumps(data), user_id))

    def assets(self, user_id: str) -> dict[str, Any] | None:
        row = self._one("SELECT data, expires_at FROM assets WHERE user_id=?", (user_id,))
        if row is None or float(row["expires_at"]) < self.clock():
            return None
        return json.loads(row["data"])

    def add_link(self, token: str, user_id: str, data: dict[str, Any], ttl_s: float) -> None:
        self._exec(
            "INSERT INTO links(token, user_id, data, expires_at) VALUES (?,?,?,?)",
            (token, user_id, json.dumps(data), self.clock() + ttl_s),
        )

    def link(self, token: str) -> dict[str, Any] | None:
        row = self._one("SELECT data, expires_at FROM links WHERE token=?", (token,))
        if row is None or float(row["expires_at"]) < self.clock():
            return None
        return json.loads(row["data"])

    def expired(self) -> list[str]:
        """Delete expired assets and links and return their file paths for unlinking."""
        now = self.clock()
        paths: list[str] = []
        with self.tx() as c:
            for row in c.execute("SELECT data FROM assets WHERE expires_at<?", (now,)).fetchall():
                paths.extend(p for p in json.loads(row["data"]).get("paths", []) if p)
            for row in c.execute("SELECT data FROM links WHERE expires_at<?", (now,)).fetchall():
                path = json.loads(row["data"]).get("path")
                if path:
                    paths.append(path)
            c.execute("DELETE FROM assets WHERE expires_at<?", (now,))
            c.execute("DELETE FROM links WHERE expires_at<?", (now,))
            # A photo or description waiting for a style or consent answer expires after 2 hours.
            for row in c.execute(
                "SELECT state_data FROM users WHERE state!='idle' "
                "AND COALESCE(json_extract(state_data, '$.since'), updated_at)<?", (now - PENDING_TTL_S,)
            ).fetchall():
                path = json.loads(row["state_data"]).get("image_path")
                if path and not json.loads(row["state_data"]).get("keep_image"):
                    paths.append(path)
            c.execute(
                "UPDATE users SET state='idle', state_data='{}' WHERE state!='idle' "
                "AND COALESCE(json_extract(state_data, '$.since'), updated_at)<?",
                (now - PENDING_TTL_S,),
            )
            # Delivery bookkeeping older than 30 days is no longer needed for idempotency.
            c.execute("DELETE FROM seen_events WHERE seen_at<?", (now - 30 * 86400,))
            c.execute("DELETE FROM inbox WHERE status='done' AND created_at<?", (now - 7 * 86400,))
            for row in c.execute("SELECT key, value FROM kv WHERE key LIKE 'cooldown:%'").fetchall():
                if float(row["value"]) < now:
                    c.execute("DELETE FROM kv WHERE key=?", (row["key"],))
            # Per-user daily counts are only needed for today's quota.
            c.execute("DELETE FROM usage WHERE day<?", (utc_day(now - 2 * 86400),))
            # Finished job rows (ids, kind, status, timing; no content) are kept 30 days for /stats.
            c.execute("DELETE FROM jobs WHERE finished_at IS NOT NULL AND finished_at<?", (now - 30 * 86400,))
        return paths

    def live_paths(self) -> set[str]:
        """Every temp path some live row still references (so the sweeper keeps it)."""
        out: set[str] = set()
        for row in self._all("SELECT data FROM assets"):
            out.update(p for p in json.loads(row["data"]).get("paths", []) if p)
        for row in self._all("SELECT data FROM links"):
            path = json.loads(row["data"]).get("path")
            if path:
                out.add(path)
        for row in self._all("SELECT payload, checkpoint FROM jobs WHERE status IN ('queued','running')"):
            for blob in (row["payload"], row["checkpoint"]):
                out.update(p for p in json.loads(blob).get("paths", []) if p)
        for row in self._all("SELECT state_data FROM users WHERE state!='idle'"):
            path = json.loads(row["state_data"]).get("image_path")
            if path:
                out.add(path)  # a photo waiting for a consent or style answer
        for row in self._all("SELECT payload FROM inbox WHERE status='pending'"):
            out.update(p for p in json.loads(row["payload"]).get("images", []) if p)
        return out
