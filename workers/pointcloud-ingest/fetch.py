"""Streams a caller-supplied https URL to disk.

worker_security.fetch_remote_bytes holds the whole body in memory, which does
not suit scans of several gigabytes. This keeps its address checks and adds a
size cap, a time limit and a check of the address actually connected to.
"""

from __future__ import annotations

import ipaddress
import time

import httpx

from ingest import IngestError
from worker_security import UnsafeUrlError, _is_blocked_ip, assert_safe_url

MAX_REDIRECTS = 4
MAX_SOURCE_BYTES = 8 * 1024 * 1024 * 1024
USER_AGENT = "pointcloud-ingest/1.0"


def _assert_public_peer(resp: httpx.Response) -> None:
    """assert_safe_url resolves the name before httpx does, so a name that changes
    its address in between would pass it. The connection itself cannot lie."""
    peer = resp.extensions["network_stream"].get_extra_info("server_addr")
    if _is_blocked_ip(ipaddress.ip_address(peer[0].split("%")[0])):
        raise UnsafeUrlError("host resolves to a disallowed address")


def download(url: str, dest: str, *, max_bytes: int = MAX_SOURCE_BYTES, max_seconds: float = 3600.0) -> int:
    deadline = time.monotonic() + max_seconds
    current = assert_safe_url(url)
    # trust_env=False: through a proxy the peer check would see the proxy's address.
    with httpx.Client(follow_redirects=False, timeout=60.0, trust_env=False,
                      headers={"User-Agent": USER_AGENT, "Accept-Encoding": "identity"}) as client:
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current) as resp:
                _assert_public_peer(resp)
                if resp.is_redirect:
                    location = resp.headers.get("location")
                    if not location:
                        raise UnsafeUrlError("redirect without Location header")
                    current = assert_safe_url(str(resp.url.join(location)))
                    continue
                resp.raise_for_status()
                # A few kilobytes can unpack to gigabytes, so take the bytes as sent.
                if resp.headers.get("content-encoding", "").strip().lower() not in ("", "identity"):
                    raise IngestError("download_failed", "The server sent the scan with Content-Encoding. Link to the plain file.", 400)
                too_large = IngestError("file_too_large", f"The scan is larger than {max_bytes} bytes.", 413)
                declared = resp.headers.get("content-length", "")
                if declared.isdigit() and int(declared) > max_bytes:
                    raise too_large
                total = 0
                with open(dest, "wb") as out:
                    for chunk in resp.iter_raw():  # each part as it arrives, so the deadline is checked
                        total += len(chunk)
                        if total > max_bytes:
                            raise too_large
                        if time.monotonic() > deadline:
                            raise TimeoutError("the download took too long")
                        out.write(chunk)
                return total
    raise UnsafeUrlError(f"too many redirects (>{MAX_REDIRECTS})")
