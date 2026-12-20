"""Service settings, all from environment variables (see docs/configuration.md)."""

from __future__ import annotations

import json
import os
import secrets
from dataclasses import dataclass, field


def _env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


def _env_float(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


@dataclass
class ApiKey:
    key_id: str
    sha256: str
    jobs_per_hour: int = 120
    label: str = ""


@dataclass
class Settings:
    data_dir: str
    public_url: str
    secret: bytes
    result_ttl_s: float
    upload_ttl_s: float
    queue_cap: int
    workers: int
    free_jobs_per_hour: int  # per MCP session / client
    ip_jobs_per_hour: int  # backstop per IP: generous, agent platforms share IPs
    key_jobs_per_hour: int
    global_jobs_per_hour: int
    max_input_bytes: int  # a video fetched from a link
    max_upload_bytes: int  # a video PUT to an upload URL (Cloudflare caps request bodies at 100 MB on Free/Pro)
    max_avatar_bytes: int
    max_open_uploads: int  # upload URLs open at once, service-wide (disk guard)
    max_active_per_client: int  # jobs waiting or running per MCP session / API key
    max_active_per_ip: int  # jobs waiting or running per IP (IPv6: per /64); generous, platforms share IPs
    sessions_per_ip_per_min: int  # new MCP sessions per IP per minute
    max_sessions: int
    session_idle_s: float
    uploads_per_hour: int  # upload URLs per client
    fetch_total_timeout_s: float
    max_redirects: int
    model: str
    job_timeout_s: float
    worker_mem_bytes: int
    api_keys: list[ApiKey] = field(default_factory=list)
    fetch_allow_hosts: frozenset[str] = frozenset()  # TESTS ONLY: host:port pairs allowed over http/loopback
    trust_proxy: bool = False

    @classmethod
    def from_env(cls) -> Settings:
        data = os.path.abspath(os.environ.get("V2M_DATA", "data"))
        os.makedirs(data, mode=0o700, exist_ok=True)
        keys = []
        kf = os.environ.get("V2M_API_KEYS_FILE")
        if kf and os.path.exists(kf):
            with open(kf) as f:
                loaded = json.load(f)
            for k in loaded:
                keys.append(ApiKey(k["id"], k["sha256"].lower(), int(k.get("jobs_per_hour", _env_int("V2M_KEY_JOBS_PER_HOUR", 120))),
                                  k.get("label", "")))
        allow = frozenset(h.strip() for h in os.environ.get("V2M_FETCH_ALLOW_HOSTS", "").split(",") if h.strip())
        return cls(
            data_dir=data,
            public_url=os.environ.get("V2M_PUBLIC_URL", "http://127.0.0.1:8080").rstrip("/"),
            secret=_load_secret(data),
            result_ttl_s=_env_float("V2M_RESULT_TTL_HOURS", 24.0) * 3600,
            upload_ttl_s=_env_float("V2M_UPLOAD_TTL_MINUTES", 15.0) * 60,
            queue_cap=_env_int("V2M_QUEUE_CAP", 20),
            workers=_env_int("V2M_WORKERS", 1),
            free_jobs_per_hour=_env_int("V2M_FREE_JOBS_PER_HOUR", 10),
            ip_jobs_per_hour=_env_int("V2M_IP_JOBS_PER_HOUR", 120),
            key_jobs_per_hour=_env_int("V2M_KEY_JOBS_PER_HOUR", 120),
            global_jobs_per_hour=_env_int("V2M_GLOBAL_JOBS_PER_HOUR", 600),
            max_input_bytes=_env_int("V2M_MAX_INPUT_MB", 200) * 1024 * 1024,
            max_upload_bytes=_env_int("V2M_MAX_UPLOAD_MB", 95) * 1024 * 1024,
            max_avatar_bytes=_env_int("V2M_MAX_AVATAR_MB", 64) * 1024 * 1024,
            max_open_uploads=_env_int("V2M_MAX_OPEN_UPLOADS", 20),
            max_active_per_client=_env_int("V2M_MAX_ACTIVE_PER_CLIENT", 3),
            max_active_per_ip=_env_int("V2M_MAX_ACTIVE_PER_IP", 10),
            sessions_per_ip_per_min=_env_int("V2M_SESSIONS_PER_IP_PER_MIN", 60),
            max_sessions=_env_int("V2M_MAX_SESSIONS", 2000),
            session_idle_s=_env_float("V2M_SESSION_IDLE_S", 600.0),
            uploads_per_hour=_env_int("V2M_UPLOADS_PER_HOUR", 20),
            fetch_total_timeout_s=_env_float("V2M_FETCH_TIMEOUT_S", 120.0),
            max_redirects=_env_int("V2M_MAX_REDIRECTS", 3),
            model=os.environ.get("V2M_MODEL", "heavy"),
            job_timeout_s=_env_float("V2M_JOB_TIMEOUT_S", 900.0),
            worker_mem_bytes=_env_int("V2M_WORKER_MEM_MB", 2560) * 1024 * 1024,
            api_keys=keys,
            fetch_allow_hosts=allow,
            trust_proxy=os.environ.get("V2M_TRUST_PROXY", "0") == "1",
        )


def _load_secret(data_dir: str) -> bytes:
    env = os.environ.get("V2M_SECRET")
    if env:
        secret = env.strip().encode()
    else:
        path = os.environ.get("V2M_SECRET_FILE") or os.path.join(data_dir, "signing.key")
        if not os.path.exists(path):
            # Write a complete key to a private temp file, then link it into place: another process starting at the
            # same moment either wins the link (and we read its key) or sees no file, never a half-written one.
            tmp = f"{path}.{os.getpid()}.{secrets.token_hex(4)}.tmp"
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write(secrets.token_hex(32))
            try:
                os.link(tmp, path)
            except FileExistsError:
                pass
            finally:
                os.remove(tmp)
        with open(path) as f:
            secret = f.read().strip().encode()
    if len(secret) < 32:
        raise RuntimeError("the URL-signing secret is shorter than 32 bytes; refusing to start")
    return secret
