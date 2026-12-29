"""
Shared security helpers for the workers.

This module needs only the standard library and httpx, so it can be
copied into every worker's Docker build context. Each worker folder has the
same file; keep the copies identical when editing.

It provides four primitives that every worker needs:

  1. ``require_api_key`` - constant-time bearer-token check (timing-safe).
  2. ``fetch_remote_bytes`` - SSRF-hardened HTTP(S) fetch of caller-supplied
     URLs: https-only, DNS resolution with private/loopback/link-local/metadata
     IP rejection, per-hop redirect re-validation, a bounded response size and
     a bounded total time.
  3. ``safe_error`` - turns an exception into an opaque, correlation-id-tagged
     message safe to persist/return to callers, after logging the full
     traceback server-side only.
  4. ``open_caller_image`` - decodes caller-supplied image bytes with only the
     PNG, JPEG and WEBP Pillow plugins, so no other decoder ever sees them.
     Pillow is imported inside the function: workers that never decode an
     image do not ship it.
"""

from __future__ import annotations

import hmac
import io
import ipaddress
import logging
import asyncio
import socket
import time
import uuid
from typing import Iterable, Optional
from urllib.parse import urlsplit

import httpx

log = logging.getLogger("worker_security")

# ── auth ────────────────────────────────────────────────────────────────────────


def require_api_key(authorization: Optional[str], api_key: str) -> None:
    """Validate a ``Bearer <token>`` header in constant time.

    Raises ``PermissionError`` on any failure so callers can translate it into
    the framework's 401 (FastAPI workers map this to HTTPException(401)).
    """
    # Fail closed on an empty configured key: with api_key == "" a bare
    # "Bearer " header would otherwise strip to "" and compare equal.
    if not api_key:
        raise PermissionError("worker api key not configured")
    if not authorization or not authorization.startswith("Bearer "):
        raise PermissionError("missing bearer token")
    token = authorization[len("Bearer "):].strip()
    if not token:
        raise PermissionError("missing bearer token")
    # Compare bytes: hmac.compare_digest is timing-safe, and on str operands it
    # raises TypeError for non-ASCII input, which would surface as a 500.
    if not hmac.compare_digest(token.encode("utf-8"), api_key.encode("utf-8")):
        raise PermissionError("invalid api key")


# ── SSRF-hardened fetch ─────────────────────────────────────────────────────────

# Default cap on a fetched response. Avatar selfies / driving audio / raw meshes
# are comfortably under this; anything larger is almost certainly abuse.
DEFAULT_MAX_BYTES = 64 * 1024 * 1024  # 64 MiB
_MAX_REDIRECTS = 4

# Transient fetch failures are retried: a dropped connection, a timeout, or a
# 429/5xx from the host. Refusals (UnsafeUrlError), oversize bodies, and other
# 4xx answers are final and never retried.
_FETCH_ATTEMPTS = 3
_FETCH_BACKOFF_SECS = (0.5, 1.5)

# Hosts that enforce a User-Agent policy refuse httpx's default
# "python-httpx/<version>": upload.wikimedia.org answers it with 403 Forbidden
# and serves the same image to a descriptive agent. Callers may still pass their own User-Agent; it replaces this one.
DEFAULT_USER_AGENT = "remote-fetch-worker/1.0"

# For one whole download, with redirects and retries. The httpx timeout covers a
# single read, so a server that sends a byte at a time would never reach it.
DEFAULT_TOTAL_TIMEOUT = 120.0

# Azure's metadata and DNS address. It is globally routable on paper.
_AZURE_WIRE_SERVER = ipaddress.ip_address("168.63.129.16")
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def _fetch_headers(headers: Optional[dict]) -> dict:
    """Caller headers over the default User-Agent, matched case-insensitively.

    Always asks for an uncompressed reply, see ``_check_reply``.
    """
    merged = {k: v for k, v in (headers or {}).items() if str(k).lower() != "accept-encoding"}
    merged["Accept-Encoding"] = "identity"
    if not any(str(k).lower() == "user-agent" for k in merged):
        merged["User-Agent"] = DEFAULT_USER_AGENT
    return merged


class UnsafeUrlError(ValueError):
    """Raised when a URL targets a disallowed scheme or a private/internal IP."""


def _is_blocked_ip(ip: ipaddress._BaseAddress) -> bool:
    """Reject any address that could reach internal infrastructure.

    Covers loopback, RFC1918 private ranges, link-local (incl. the cloud
    metadata server at 169.254.169.254), unique-local IPv6 (fc00::/7),
    multicast, reserved, unspecified, and any other non-global address (CGNAT
    100.64.0.0/10 included). IPv6 addresses that carry an IPv4 address (mapped,
    6to4, NAT64) are unwrapped first so a private v4 can't slip through.
    """
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.is_site_local:  # fec0::/10, deprecated but still private
            return True
        inner = ip.ipv4_mapped or ip.sixtofour
        if inner is None and ip in _NAT64:
            inner = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if inner is not None:
            ip = inner
    return (
        ip == _AZURE_WIRE_SERVER
        or ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        # Anything not globally routable, which also covers the CGNAT shared
        # space 100.64.0.0/10 that is_private does not flag.
        or not ip.is_global
    )


def _resolve_safe_host(host: str) -> None:
    """DNS-resolve ``host`` and raise UnsafeUrlError if ANY address is internal.

    Resolving and checking every returned address closes the gap where a name
    resolves to both a public and a private address.
    """
    if not host:
        raise UnsafeUrlError("missing host")
    label = host[:100]
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError) as exc:  # UnicodeError: a label over 63 characters
        raise UnsafeUrlError(f"could not resolve host: {label}") from exc

    addrs = {info[4][0] for info in infos}
    if not addrs:
        raise UnsafeUrlError(f"no addresses for host: {label}")
    for addr in addrs:
        ip = ipaddress.ip_address(addr.split("%")[0])
        if _is_blocked_ip(ip):
            raise UnsafeUrlError(f"host resolves to a disallowed address: {label}")


def assert_safe_url(url: str, *, allow_http: bool = False) -> str:
    """Validate scheme + resolved IPs for a single URL. Returns it unchanged.

    https is required by default; ``allow_http`` exists only for callers that
    legitimately need cleartext (not used by the workers).
    """
    try:
        parts = urlsplit(url)
        parts.port  # raises for a port that is not a number up to 65535
    except ValueError as exc:
        raise UnsafeUrlError("the URL is malformed") from exc
    scheme = parts.scheme.lower()
    allowed = ("https", "http") if allow_http else ("https",)
    if scheme not in allowed:
        raise UnsafeUrlError(f"scheme not allowed: {scheme[:20] or '(none)'}")
    if not parts.hostname:
        raise UnsafeUrlError("missing host")
    _resolve_safe_host(parts.hostname)
    return url


def fetch_remote_bytes(
    url: str,
    *,
    timeout: float = 30.0,
    max_bytes: int = DEFAULT_MAX_BYTES,
    allow_http: bool = False,
    headers: Optional[dict] = None,
    total_timeout: float = DEFAULT_TOTAL_TIMEOUT,
) -> bytes:
    """Fetch ``url`` safely and return its body bytes.

    Hardening applied:
      * https-only (unless ``allow_http``).
      * every URL - including each redirect target - is DNS-resolved and
        rejected if it maps to a private/loopback/link-local/metadata address.
      * redirects are followed manually (max ``_MAX_REDIRECTS``) so each hop is
        re-validated; httpx's own redirect following is disabled.
      * the response body is streamed and aborted once it exceeds ``max_bytes``
        or once ``total_timeout`` seconds have passed.
      * a compressed reply is refused, because a few kilobytes can unpack to
        gigabytes before the size can be checked.
      * transient failures (dropped connection, timeout, 429/5xx) are retried
        with a short backoff; see ``_FETCH_ATTEMPTS``.

    Raises ``UnsafeUrlError`` for disallowed targets and ``httpx.HTTPError`` /
    ``ValueError`` for transport or size failures.
    """
    deadline = time.monotonic() + total_timeout
    for attempt in range(_FETCH_ATTEMPTS - 1):
        try:
            return _fetch_once(
                url, timeout=timeout, max_bytes=max_bytes,
                allow_http=allow_http, headers=headers, deadline=deadline,
            )
        except httpx.HTTPError as exc:
            if not _is_transient(exc) or time.monotonic() + _FETCH_BACKOFF_SECS[attempt] >= deadline:
                raise
            log.warning("transient fetch failure (attempt %d): %s", attempt + 1, type(exc).__name__)
            time.sleep(_FETCH_BACKOFF_SECS[attempt])
    return _fetch_once(
        url, timeout=timeout, max_bytes=max_bytes,
        allow_http=allow_http, headers=headers, deadline=deadline,
    )


def _is_transient(exc: httpx.HTTPError) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        return code == 429 or code >= 500
    return isinstance(exc, httpx.TransportError)


def _check_reply(resp: httpx.Response, max_bytes: int) -> None:
    """Refuse a compressed or oversize reply before its body is read."""
    encoding = resp.headers.get("content-encoding", "").strip().lower()
    if encoding not in ("", "identity"):
        raise ValueError("the reply is compressed (Content-Encoding)")
    declared = resp.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared[:20]) > max_bytes:
        raise ValueError(f"response too large: {declared[:20]} bytes")


def _check_deadline(deadline: float) -> None:
    if time.monotonic() >= deadline:
        raise httpx.ReadTimeout("the download took too long")


def _fetch_once(
    url: str,
    *,
    timeout: float,
    max_bytes: int,
    allow_http: bool,
    headers: Optional[dict],
    deadline: float,
) -> bytes:
    current = assert_safe_url(url, allow_http=allow_http)
    with httpx.Client(follow_redirects=False, timeout=timeout) as client:
        for _ in range(_MAX_REDIRECTS + 1):
            _check_deadline(deadline)
            with client.stream("GET", current, headers=_fetch_headers(headers)) as resp:
                if resp.is_redirect:
                    location = resp.headers.get("location")
                    if not location:
                        raise UnsafeUrlError("redirect without Location header")
                    current = assert_safe_url(
                        str(resp.url.join(location)), allow_http=allow_http
                    )
                    continue
                resp.raise_for_status()
                _check_reply(resp, max_bytes)
                chunks: list[bytes] = []
                total = 0
                for chunk in resp.iter_raw():  # each part as it arrives
                    _check_deadline(deadline)
                    total += len(chunk)
                    if total > max_bytes:
                        raise ValueError(f"response exceeded {max_bytes} bytes")
                    chunks.append(chunk)
                return b"".join(chunks)
    raise UnsafeUrlError(f"too many redirects (>{_MAX_REDIRECTS})")


async def fetch_remote_bytes_async(
    client: "httpx.AsyncClient",
    url: str,
    *,
    max_bytes: int = DEFAULT_MAX_BYTES,
    allow_http: bool = False,
    headers: Optional[dict] = None,
    total_timeout: float = DEFAULT_TOTAL_TIMEOUT,
) -> bytes:
    """Async variant of ``fetch_remote_bytes`` using a caller-provided client.

    The provided ``client`` MUST be constructed with ``follow_redirects=False``
    so this function can re-validate each redirect hop itself. Transient
    failures are retried exactly as in the sync variant.
    """
    deadline = time.monotonic() + total_timeout
    for attempt in range(_FETCH_ATTEMPTS - 1):
        try:
            return await _fetch_once_async(
                client, url, max_bytes=max_bytes,
                allow_http=allow_http, headers=headers, deadline=deadline,
            )
        except httpx.HTTPError as exc:
            if not _is_transient(exc) or time.monotonic() + _FETCH_BACKOFF_SECS[attempt] >= deadline:
                raise
            log.warning("transient fetch failure (attempt %d): %s", attempt + 1, type(exc).__name__)
            await asyncio.sleep(_FETCH_BACKOFF_SECS[attempt])
    return await _fetch_once_async(
        client, url, max_bytes=max_bytes,
        allow_http=allow_http, headers=headers, deadline=deadline,
    )


async def _fetch_once_async(
    client: "httpx.AsyncClient",
    url: str,
    *,
    max_bytes: int,
    allow_http: bool,
    headers: Optional[dict],
    deadline: float,
) -> bytes:
    current = assert_safe_url(url, allow_http=allow_http)
    for _ in range(_MAX_REDIRECTS + 1):
        _check_deadline(deadline)
        async with client.stream("GET", current, headers=_fetch_headers(headers)) as resp:
            if resp.is_redirect:
                location = resp.headers.get("location")
                if not location:
                    raise UnsafeUrlError("redirect without Location header")
                current = assert_safe_url(
                    str(resp.url.join(location)), allow_http=allow_http
                )
                continue
            resp.raise_for_status()
            _check_reply(resp, max_bytes)
            chunks: list[bytes] = []
            total = 0
            async for chunk in resp.aiter_raw():  # each part as it arrives
                _check_deadline(deadline)
                total += len(chunk)
                if total > max_bytes:
                    raise ValueError(f"response exceeded {max_bytes} bytes")
                chunks.append(chunk)
            return b"".join(chunks)
    raise UnsafeUrlError(f"too many redirects (>{_MAX_REDIRECTS})")


# ── caller image decode ─────────────────────────────────────────────────────────

# The formats a caller may send as an input image. Pillow's other decoders are a
# larger attack surface, so a caller's bytes are never handed to one.
CALLER_IMAGE_FORMATS = ("PNG", "JPEG", "WEBP")


class UnsupportedImageError(ValueError):
    """Caller image bytes that are not a decodable image in an allowed format.
    The message is ours, never Pillow's, so it is safe to return verbatim."""


def open_caller_image(
    data: bytes,
    mode: Optional[str] = None,
    *,
    formats: Iterable[str] = CALLER_IMAGE_FORMATS,
):
    """Decode caller-supplied image bytes, fully loaded, optionally converted
    to ``mode``. Only the plugins named in ``formats`` may identify the bytes;
    anything else, a truncated file, or a decompression bomb raises
    ``UnsupportedImageError``."""
    from PIL import Image

    allowed = tuple(formats)
    try:
        img = Image.open(io.BytesIO(data), formats=list(allowed))
        img.load()
        return img.convert(mode) if mode else img
    except Exception as exc:  # noqa: BLE001 - Pillow raises many types for hostile input
        raise UnsupportedImageError(
            f"image is not a decodable {', '.join(allowed[:-1])} or {allowed[-1]} file"
            if len(allowed) > 1
            else f"image is not a decodable {allowed[0]} file"
        ) from exc


# ── opaque error handling ───────────────────────────────────────────────────────


def safe_error(exc: BaseException, *, context: str = "") -> str:
    """Log the full traceback server-side and return an opaque client message.

    Never leak ``traceback.format_exc()`` (absolute paths, library versions,
    internal hostnames, fragments of upstream responses) to callers. A short
    correlation id is embedded in both the log line and the returned string so
    operators can join a client-reported failure to the server log.
    """
    correlation_id = uuid.uuid4().hex[:12]
    label = f"{context} " if context else ""
    log.exception("%serror [correlation_id=%s]", label, correlation_id)
    return f"internal error (ref {correlation_id})"
