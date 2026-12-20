"""Validated settings. Every problem is reported at once, then the process exits.

Values come from the environment (and an optional `.env` next to the repo root, which
never overrides a variable that is already set). Secrets are never echoed in errors.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import Mapping

ROOT = Path(__file__).resolve().parent.parent

BACKENDS = ("local", "fal", "meshy", "threews", "disabled")


class ConfigError(SystemExit):
    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        lines = "\n  - ".join(problems)
        super().__init__(f"Configuration is invalid:\n  - {lines}\nSee .env.example and docs/DEPLOY.md.")


def load_dotenv(path: Path, env: dict[str, str]) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        env.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    # X / X Chat
    x_access_token: str
    x_bearer_token: str
    x_api_base: str
    bot_user_id: str
    chat_private_keys_b64: str
    chat_pin: str
    chat_signing_key_version: str
    chat_fingerprint: str
    peer_user_ids: tuple[str, ...]
    poll_interval: float
    # xAI
    xai_api_key: str
    xai_api_base: str
    xai_vision_model: str
    xai_image_model: str
    xai_video_model: str
    price_vision_call_usd: float
    price_image_usd: float
    price_video_second_usd: float
    video_seconds: int
    price_x_send_usd: float
    price_x_event_usd: float
    # 3D
    backend: str
    local3d_url: str
    local3d_token: str
    fal_key: str
    fal_model: str
    meshy_api_key: str
    threews_api_key: str
    threews_api_base: str
    price_3d_usd: float
    # Product limits
    daily_user_quota: int
    daily_spend_cap_usd: float
    max_concurrent_jobs: int
    max_queued_jobs: int
    refusal_threshold: int
    refusal_cooldown_hours: int
    rate_limit_per_min: int
    job_timeout_s: int
    followup_window_min: int
    print_enabled: bool
    print_height_mm: float
    files_in_chat: bool
    public_base_url: str
    link_ttl_min: int
    # Ops
    admin_user_id: str
    admin_alert_conversation_id: str
    data_dir: Path
    http_host: str
    http_port: int
    log_level: str
    extra: dict[str, str] = field(default_factory=dict, compare=False, repr=False)

    @property
    def db_path(self) -> Path:
        return self.data_dir / "forge.sqlite"

    @property
    def tmp_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def links_enabled(self) -> bool:
        return bool(self.public_base_url)

    @property
    def file_delivery(self) -> bool:
        """True when the bot has some way to hand over GLB/STL files."""
        return self.files_in_chat or self.links_enabled

    def redacted(self) -> dict[str, object]:
        secret = re.compile(r"token|key|pin|secret", re.I)
        out: dict[str, object] = {}
        for f in fields(self):
            if f.name == "extra":
                continue
            value = getattr(self, f.name)
            if secret.search(f.name) and "version" not in f.name and "model" not in f.name:
                value = "set" if value else ""
            out[f.name] = str(value) if isinstance(value, Path) else value
        return out

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None, *, dotenv: bool = True) -> Settings:
        env: dict[str, str] = dict(os.environ if environ is None else environ)
        if dotenv and environ is None:
            load_dotenv(ROOT / ".env", env)
        problems: list[str] = []

        def text(name: str, default: str = "") -> str:
            return env.get(name, default).strip()

        def required(name: str, why: str) -> str:
            value = text(name)
            if not value:
                problems.append(f"{name} is required ({why})")
            return value

        def number(name: str, default: float, lo: float, hi: float, *, integer: bool = False) -> float:
            raw = text(name)
            if not raw:
                return default
            try:
                value = int(raw) if integer else float(raw)
            except ValueError:
                problems.append(f"{name} must be a {'whole number' if integer else 'number'}, got {raw!r}")
                return default
            if not lo <= value <= hi:
                problems.append(f"{name} must be between {lo:g} and {hi:g}, got {raw}")
                return default
            return value

        def flag(name: str, default: bool) -> bool:
            raw = text(name).lower()
            if not raw:
                return default
            if raw in {"1", "true", "yes", "on"}:
                return True
            if raw in {"0", "false", "no", "off"}:
                return False
            problems.append(f"{name} must be true or false, got {raw!r}")
            return default

        def url(name: str, default: str, *, allow_http_local: bool = True) -> str:
            value = text(name, default).rstrip("/")
            if not value:
                return ""
            if value.startswith("https://"):
                return value
            local = re.match(r"^http://(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9_-]+)(:\d+)?(/|$)", value)
            if allow_http_local and local and (local.group(1) in ("localhost", "127.0.0.1", "[::1]") or "." not in local.group(1)):
                return value  # localhost or a docker service name
            problems.append(f"{name} must be an https:// URL (http only for localhost or a compose service)")
            return default

        def user_id(name: str) -> str:
            value = text(name)
            if value and not value.isdigit():
                problems.append(f"{name} must be a numeric X user id")
            return value

        access = required("X_ACCESS_TOKEN", "OAuth 2.0 user token of the bot account")
        blob = text("CHAT_PRIVATE_KEYS_B64")
        pin = text("CHAT_PIN")
        if not blob and not pin:
            problems.append("set CHAT_PRIVATE_KEYS_B64 (recommended) or CHAT_PIN")
        if blob and not re.fullmatch(r"[A-Za-z0-9+/=\s]+", blob):
            problems.append("CHAT_PRIVATE_KEYS_B64 is not base64")
        xai_key = required("XAI_API_KEY", "Grok vision for safety and Grok Imagine for reference images")

        backend = text("FORGE_3D_BACKEND", "local").lower()
        if backend not in BACKENDS:
            problems.append(f"FORGE_3D_BACKEND must be one of {', '.join(BACKENDS)}, got {backend!r}")
        local3d_url = url("LOCAL3D_URL", "http://triposr:8090")
        if backend == "fal" and not text("FAL_KEY"):
            problems.append("FAL_KEY is required when FORGE_3D_BACKEND=fal")
        if backend == "meshy" and not text("MESHY_API_KEY"):
            problems.append("MESHY_API_KEY is required when FORGE_3D_BACKEND=meshy")
        if backend == "threews" and not text("THREEWS_API_KEY"):
            problems.append("THREEWS_API_KEY (the three.ws service account's key) is required when FORGE_3D_BACKEND=threews")

        peers = tuple(p.strip().lstrip("@") for p in text("CHAT_PEER_USER_IDS").split(",") if p.strip())
        level = text("LOG_LEVEL", "INFO").upper()
        if level not in {"DEBUG", "INFO", "WARNING", "ERROR"}:
            problems.append(f"LOG_LEVEL must be DEBUG, INFO, WARNING or ERROR, got {level!r}")
        signing_version = text("CHAT_SIGNING_KEY_VERSION")
        if signing_version and not signing_version.isdigit():
            problems.append("CHAT_SIGNING_KEY_VERSION must be the numeric public_key_version")
        if blob and not signing_version:
            problems.append("CHAT_SIGNING_KEY_VERSION is required with CHAT_PRIVATE_KEYS_B64")

        settings = cls(
            x_access_token=access,
            x_bearer_token=text("X_BEARER_TOKEN"),
            x_api_base=url("X_API_BASE", "https://api.x.com"),
            bot_user_id=user_id("CHAT_BOT_USER_ID"),
            chat_private_keys_b64=re.sub(r"\s+", "", blob),
            chat_pin=pin,
            chat_signing_key_version=signing_version,
            chat_fingerprint=text("CHAT_FINGERPRINT"),
            peer_user_ids=peers,
            poll_interval=number("POLL_INTERVAL", 4.0, 1.0, 120.0),
            xai_api_key=xai_key,
            xai_api_base=url("XAI_API_BASE", "https://api.x.ai"),
            xai_vision_model=text("XAI_VISION_MODEL", "grok-4.3"),
            xai_image_model=text("XAI_IMAGE_MODEL", "grok-imagine-image-2.0"),
            xai_video_model=text("XAI_VIDEO_MODEL", "grok-imagine-video-1.5-lite"),
            # Reservation estimates; the ledger records xAI's own cost (usage.cost_in_usd_ticks) when it comes
            # back. Live, 2026-12-19: triage $0.001-0.004, a grok-imagine-image-2.0 edit $0.07 (a text-only
            # generation $0.04), a 6 s grok-imagine-video-1.5-lite clip $0.19. An estimate below the real price
            # lets concurrent jobs push the day past DAILY_SPEND_CAP_USD, so these sit at or above it.
            price_vision_call_usd=number("PRICE_VISION_CALL_USD", 0.005, 0, 5),
            price_image_usd=number("PRICE_IMAGE_USD", 0.07, 0, 5),
            price_video_second_usd=number("PRICE_VIDEO_SECOND_USD", 0.035, 0, 5),
            video_seconds=int(number("VIDEO_SECONDS", 6, 1, 15, integer=True)),
            price_x_send_usd=number("PRICE_X_SEND_USD", 0.015, 0, 5),
            price_x_event_usd=number("PRICE_X_EVENT_USD", 0.010, 0, 5),
            backend=backend,
            local3d_url=local3d_url,
            local3d_token=text("LOCAL3D_TOKEN"),
            fal_key=text("FAL_KEY"),
            fal_model=text("FAL_MODEL", "fal-ai/trellis"),
            meshy_api_key=text("MESHY_API_KEY"),
            threews_api_key=text("THREEWS_API_KEY"),
            threews_api_base=url("THREEWS_API_BASE", "https://three.ws", allow_http_local=True),
            price_3d_usd=number("PRICE_3D_USD", {"local": 0.0, "fal": 0.02, "meshy": 0.60}.get(backend, 0.0), 0, 20),
            daily_user_quota=int(number("DAILY_USER_QUOTA", 5, 0, 1000, integer=True)),
            daily_spend_cap_usd=number("DAILY_SPEND_CAP_USD", 20.0, 0, 100000),
            max_concurrent_jobs=int(number("MAX_CONCURRENT_JOBS", 2, 1, 64, integer=True)),
            max_queued_jobs=int(number("MAX_QUEUED_JOBS", 50, 1, 10000, integer=True)),
            refusal_threshold=int(number("REFUSAL_COOLDOWN_THRESHOLD", 3, 1, 100, integer=True)),
            refusal_cooldown_hours=int(number("REFUSAL_COOLDOWN_HOURS", 24, 1, 720, integer=True)),
            rate_limit_per_min=int(number("RATE_LIMIT_PER_MIN", 8, 0, 1000, integer=True)),
            job_timeout_s=int(number("JOB_TIMEOUT_S", 600, 30, 7200, integer=True)),
            followup_window_min=int(number("FOLLOWUP_WINDOW_MIN", 30, 0, 1440, integer=True)),
            print_enabled=flag("PRINT_ENABLED", True),
            print_height_mm=number("PRINT_HEIGHT_MM", 80.0, 10.0, 400.0),
            files_in_chat=flag("FILES_IN_CHAT", True),
            public_base_url=url("PUBLIC_BASE_URL", "", allow_http_local=True),
            link_ttl_min=int(number("LINK_TTL_MIN", 60, 1, 1440, integer=True)),
            admin_user_id=user_id("ADMIN_USER_ID"),
            admin_alert_conversation_id=text("ADMIN_ALERT_CONVERSATION_ID"),
            data_dir=Path(text("DATA_DIR", str(ROOT / "data"))),
            http_host=text("HTTP_HOST", "0.0.0.0"),  # noqa: S104 - inside the container; compose publishes on 127.0.0.1
            http_port=int(number("HTTP_PORT", 8080, 1, 65535, integer=True)),
            log_level=level,
        )
        if problems:
            raise ConfigError(problems)
        return settings
