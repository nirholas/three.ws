"""Streaming, SSRF-hardened download of a caller-supplied scan to disk.

worker_security.fetch_remote_bytes holds the body in memory and caps it at 64 MiB,
which suits images, not multi-gigabyte scans. This reuses its URL validation
(https only, no private, loopback or metadata addresses, every redirect hop
re-checked) and streams to a file with a hard byte cap instead.
"""

from __future__ import annotations

import httpx

from worker_security import UnsafeUrlError, assert_safe_url

MAX_REDIRECTS = 4
MAX_SOURCE_BYTES = 8 * 1024 * 1024 * 1024  # 8 GiB


def download(url: str, dest: str, *, max_bytes: int = MAX_SOURCE_BYTES, timeout: float = 120.0) -> int:
    current = assert_safe_url(url)
    with httpx.Client(follow_redirects=False, timeout=timeout) as client:
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current) as resp:
                if resp.is_redirect:
                    location = resp.headers.get("location")
                    if not location:
                        raise UnsafeUrlError("redirect without Location header")
                    current = assert_safe_url(str(resp.url.join(location)))
                    continue
                resp.raise_for_status()
                declared = resp.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise ValueError(f"source is {declared} bytes, the limit is {max_bytes}")
                total = 0
                with open(dest, "wb") as out:
                    for chunk in resp.iter_bytes(1 << 20):
                        total += len(chunk)
                        if total > max_bytes:
                            raise ValueError(f"source exceeded {max_bytes} bytes")
                        out.write(chunk)
                return total
    raise UnsafeUrlError(f"too many redirects (>{MAX_REDIRECTS})")
