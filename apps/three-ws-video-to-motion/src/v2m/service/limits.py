"""Rate limits, client identity and signed URLs."""

from __future__ import annotations

import hashlib
import hmac
import threading
import time
from collections import deque
from dataclasses import dataclass

from .config import ApiKey, Settings


@dataclass
class Client:
    """Who is calling. ``kind`` is key | session | ip; ``id`` is never logged raw."""

    kind: str
    id: str
    ip: str
    key: ApiKey | None = None

    def tag(self, secret: bytes) -> str:
        """Stable pseudonymous identifier (HMAC), safe to store and log."""
        return f"{self.kind}:" + hmac.new(secret, f"{self.kind}:{self.id}".encode(), hashlib.sha256).hexdigest()[:20]


def identify(headers: dict[str, str], ip: str, settings: Settings) -> Client | None:
    """API key (Authorization: Bearer or X-API-Key) > MCP session > IP. Returns None for an invalid key."""
    h = {k.lower(): v for k, v in headers.items()}
    token = h.get("x-api-key") or ""
    auth = h.get("authorization", "")
    if not token and auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    if token:
        digest = hashlib.sha256(token.encode()).hexdigest()
        for k in settings.api_keys:
            if hmac.compare_digest(k.sha256, digest):
                return Client("key", k.key_id, ip, k)
        return None
    sid = h.get("mcp-session-id")
    if sid and 8 <= len(sid) <= 200:
        return Client("session", sid, ip)
    return Client("ip", ip, ip)


class SlidingWindow:
    """In-memory sliding-window counters (the API runs as one process)."""

    def __init__(self, max_window_s: float = 3600.0) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._max_window_s = max_window_s
        self._pruned = 0.0

    def _prune(self, now: float) -> None:
        """Forget every key with no hit inside the longest window (so IPs and session ids are held at most that long)."""
        if now - self._pruned < 60.0:
            return
        self._pruned = now
        for k in [k for k, q in self._hits.items() if not q or q[-1] <= now - self._max_window_s]:
            del self._hits[k]

    def prune(self, now: float | None = None) -> None:
        """Called every minute by the API's janitor, so nothing outlives the window even when traffic stops."""
        with self._lock:
            self._pruned = 0.0
            self._prune(time.time() if now is None else now)

    def check(self, key: str, limit: int, window_s: float, now: float | None = None) -> tuple[bool, float]:
        """Record a hit if allowed. Returns (allowed, retry_after_seconds)."""
        now = time.time() if now is None else now
        with self._lock:
            self._prune(now)
            q = self._hits.setdefault(key, deque())
            while q and q[0] <= now - window_s:
                q.popleft()
            if len(q) >= limit:
                return False, max(1.0, q[0] + window_s - now)
            q.append(now)
            return True, 0.0

    def peek(self, key: str, limit: int, window_s: float, now: float | None = None) -> tuple[bool, float]:
        now = time.time() if now is None else now
        with self._lock:
            q = self._hits.get(key, deque())
            live = [t for t in q if t > now - window_s]
            if len(live) >= limit:
                return False, max(1.0, live[0] + window_s - now)
            return True, 0.0


class JobLimiter:
    """Jobs per hour: per client (session or key), per IP (generous backstop) and globally."""

    def __init__(self, settings: Settings) -> None:
        self.s = settings
        self.win = SlidingWindow()

    def allow(self, client: Client, now: float | None = None) -> tuple[bool, float, str]:
        hour = 3600.0
        checks: list[tuple[str, int]] = []
        if client.key is not None:
            checks.append((f"key:{client.id}", client.key.jobs_per_hour))
        else:
            # Free tier: a low limit per MCP session (or per IP when there is no session), plus a
            # generous per-IP backstop, because agent platforms send many users from shared IPs.
            checks.append((f"{client.kind}:{client.id}", self.s.free_jobs_per_hour))
            checks.append((f"ipall:{client.ip}", self.s.ip_jobs_per_hour))
        checks.append(("global", self.s.global_jobs_per_hour))
        for key, limit in checks:
            ok, retry = self.win.peek(key, limit, hour, now)
            if not ok:
                return False, retry, key.split(":", 1)[0]
        for key, limit in checks:
            self.win.check(key, limit, hour, now)
        return True, 0.0, ""


    def allow_upload(self, client: Client, now: float | None = None) -> tuple[bool, float, str]:
        """Upload URLs per hour: per client (key, session or IP) and per IP."""
        hour = 3600.0
        checks = [(f"up:{client.kind}:{client.id}", self.s.uploads_per_hour)]
        if client.key is None:
            checks.append((f"upip:{client.ip}", max(self.s.uploads_per_hour, self.s.ip_jobs_per_hour)))
        for key, limit in checks:
            ok, retry = self.win.peek(key, limit, hour, now)
            if not ok:
                return False, retry, "uploads"
        for key, limit in checks:
            self.win.check(key, limit, hour, now)
        return True, 0.0, ""


def sign(secret: bytes, path: str, expires: int) -> str:
    return hmac.new(secret, f"{path}\n{expires}".encode(), hashlib.sha256).hexdigest()[:32]


def signed_url(base: str, secret: bytes, path: str, expires: int) -> str:
    return f"{base}{path}?exp={expires}&sig={sign(secret, path, expires)}"


def verify(secret: bytes, path: str, exp: str | None, sig: str | None, now: float | None = None) -> bool:
    if not exp or not sig or not exp.isdigit():
        return False
    if int(exp) < (time.time() if now is None else now):
        return False
    return hmac.compare_digest(sign(secret, path, int(exp)), sig)
