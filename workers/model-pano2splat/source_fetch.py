"""Streams caller-supplied https URLs to disk.

worker_security.fetch_remote_bytes holds the whole body in memory, which does not
suit a video of several gigabytes. This keeps its address checks on every redirect
and adds a check of the address actually connected to, plus a byte limit and a time
limit shared by all files of one task.
"""

from __future__ import annotations

import ipaddress
import os
import socket
import threading
import time
from pathlib import Path
from typing import Callable, Optional

import httpx

from worker_security import UnsafeUrlError, _is_blocked_ip, assert_safe_url

MAX_SOURCE_BYTES = int(os.environ.get("MAX_SOURCE_BYTES", str(8 * 1024 * 1024 * 1024)))
DOWNLOAD_TIMEOUT_S = float(os.environ.get("DOWNLOAD_TIMEOUT_S", "3600"))
USER_AGENT = "model-pano2splat/1.0"
MAX_REDIRECTS = 5
ATTEMPTS = 3


class SourceError(Exception):
    """A source could not be fetched or is not the kind of file the caller named."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class ByteBudget:
    """Bytes and time left for the downloads of one task."""

    def __init__(self, limit: int = MAX_SOURCE_BYTES, seconds: float = DOWNLOAD_TIMEOUT_S):
        self.limit = limit
        self.used = 0
        self.seconds = seconds
        self.deadline = time.monotonic() + seconds

    def check_time(self) -> None:
        if time.monotonic() > self.deadline:
            raise SourceError(
                "source_timeout",
                f"The source files could not be downloaded within {self.seconds / 60:g} minutes.",
            )

    def take(self, n: int) -> None:
        self.used += n
        if self.used > self.limit:
            raise SourceError(
                "source_too_large",
                f"The source files are larger than the {self.limit / 1024 ** 3:.3g} GiB limit.",
            )


def sniff(head: bytes, source_kind: str) -> Optional[str]:
    """File extension if ``head`` is acceptable for ``source_kind``, else None."""
    is_jpeg = head[:3] == b"\xff\xd8\xff"
    is_png = head[:8] == b"\x89PNG\r\n\x1a\n"
    is_iso_bmff = len(head) >= 12 and head[4:8] == b"ftyp"
    is_matroska = head[:4] == b"\x1aE\xdf\xa3"
    if source_kind == "equirect_images":
        return ".jpg" if is_jpeg else ".png" if is_png else None
    if source_kind == "insp":
        return ".insp" if is_jpeg else None
    if source_kind == "insv":
        return ".insv" if is_iso_bmff else None
    if source_kind == "equirect_video":
        if is_iso_bmff:
            return ".mp4"
        if is_matroska:
            return ".mkv"
    return None


KIND_LABEL = {
    "equirect_images": "a JPEG or PNG photo",
    "insp": "an Insta360 .insp photo",
    "insv": "an Insta360 .insv video",
    "equirect_video": "an MP4, MOV, WebM or MKV video",
}


def _assert_public_peer(resp: httpx.Response) -> None:
    """assert_safe_url resolves the name before httpx does, so a name that changes
    its address in between would pass it. The connection itself cannot lie."""
    peer = resp.extensions["network_stream"].get_extra_info("server_addr")
    if _is_blocked_ip(ipaddress.ip_address(peer[0].split("%")[0])):
        raise UnsafeUrlError("host resolves to a disallowed address")


class _Deadline:
    """Hangs up when the time of a task is over. httpx limits each read, not all of them
    together, so a host that sends its headers a byte at a time could go on for days."""

    def __init__(self, budget: ByteBudget):
        self._budget = budget
        self._stream = None
        self._timer = threading.Timer(max(0.0, budget.deadline - time.monotonic()), self._hang_up)
        self._timer.daemon = True

    def __enter__(self):
        self._timer.start()
        return self

    def __exit__(self, *_exc):
        self._timer.cancel()

    def trace(self, event: str, info: dict) -> None:
        """httpx calls this as a connection is made. TLS replaces the first stream."""
        if event in ("connection.connect_tcp.complete", "connection.start_tls.complete"):
            self._stream = info["return_value"]
            self._budget.check_time()  # the timer may have run before there was a connection

    def _hang_up(self) -> None:
        if self._stream is not None:
            try:
                self._stream.get_extra_info("socket").shutdown(socket.SHUT_RDWR)
            except OSError:
                pass  # already closed


def _open_stream(client: httpx.Client, url: str, deadline: _Deadline):
    current = assert_safe_url(url)
    for _ in range(MAX_REDIRECTS + 1):
        resp = client.send(client.build_request("GET", current, extensions={"trace": deadline.trace}), stream=True)
        try:
            _assert_public_peer(resp)
        except UnsafeUrlError:
            resp.close()
            raise
        if resp.is_redirect:
            location = resp.headers.get("location")
            resp.close()
            if not location:
                raise UnsafeUrlError("redirect without Location header")
            current = assert_safe_url(str(resp.url.join(location)))
            continue
        return resp
    raise UnsafeUrlError(f"too many redirects (>{MAX_REDIRECTS})")


def download_source(
    url: str,
    dest_stem: Path,
    source_kind: str,
    budget: ByteBudget,
    cancelled: Optional[Callable[[], bool]] = None,
) -> Path:
    """Stream ``url`` to ``dest_stem`` plus a sniffed extension and return the path."""
    last_exc: Optional[Exception] = None
    for attempt in range(ATTEMPTS):
        start_used = budget.used
        try:
            return _download_once(url, dest_stem, source_kind, budget, cancelled)
        except SourceError:
            raise
        except UnsafeUrlError as exc:
            raise SourceError("unsafe_source_url", f"That source address is not allowed: {exc}.") from exc
        except (httpx.InvalidURL, ValueError) as exc:
            raise SourceError("unsafe_source_url", "That source address, or one it redirects to, is not a valid URL.") from exc
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            if status not in (429, 500, 502, 503, 504):
                raise SourceError(
                    "source_unreachable",
                    f"The source file could not be fetched: its host answered {_status_text(exc.response)}. {UPLOAD_HINT}",
                ) from exc
            last_exc = exc
        except httpx.RequestError as exc:
            budget.check_time()  # the connection was cut because the time is over
            last_exc = exc
        budget.used = start_used
        if attempt + 1 < ATTEMPTS:
            time.sleep(2.0 * (attempt + 1))
    if isinstance(last_exc, httpx.HTTPStatusError):
        why = f"its host kept answering {_status_text(last_exc.response)}"
    else:
        why = f"its host could not be reached ({type(last_exc).__name__})"
    raise SourceError(
        "source_unreachable",
        f"The source file could not be fetched after {ATTEMPTS} attempts: {why}. {UPLOAD_HINT}",
    )


UPLOAD_HINT = "Some hosts refuse downloads from servers. If the link works in a browser, upload the file somewhere else and link to that copy."


def _status_text(resp: httpx.Response) -> str:
    phrase = (resp.reason_phrase or "").split(".")[0].strip()
    return f"HTTP {resp.status_code} {phrase}".strip()


def _download_once(url, dest_stem, source_kind, budget, cancelled) -> Path:
    # trust_env=False: through a proxy the peer check would see the proxy's address.
    with _Deadline(budget) as deadline, httpx.Client(
        follow_redirects=False, timeout=60.0, trust_env=False, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "identity"}
    ) as client:
        resp = _open_stream(client, url, deadline)
        try:
            resp.raise_for_status()
            # Unpacking happens in memory, before the byte limit can see the size.
            if resp.headers.get("content-encoding", "identity").strip().lower() not in ("", "identity"):
                raise SourceError("unsupported_input", "The host of the source file only sends it compressed, which is not supported.")
            declared = resp.headers.get("content-length")
            if declared and declared.isdigit() and budget.used + int(declared) > budget.limit:
                raise SourceError(
                    "source_too_large",
                    f"The source files are larger than the {budget.limit / 1024 ** 3:.3g} GiB limit.",
                )
            tmp = dest_stem.with_name(dest_stem.name + ".part")
            ext: Optional[str] = None
            pending = bytearray()

            def accept(data: bytes, fh) -> None:
                budget.take(len(data))
                fh.write(data)

            def decide(head: bytes) -> str:
                found = sniff(head[:16], source_kind)
                if found is None:
                    raise SourceError(
                        "unsupported_input",
                        f"That file is not {KIND_LABEL[source_kind]}, so it cannot be used as this source type.",
                    )
                return found

            try:
                with open(tmp, "wb") as fh:
                    # As the bytes arrive, so a host that sends very slowly cannot delay these checks.
                    for chunk in resp.iter_raw():
                        if cancelled and cancelled():
                            raise SourceError("cancelled", "The task was cancelled.")
                        budget.check_time()
                        if ext is None:
                            pending += chunk
                            if len(pending) < 16:
                                continue
                            ext = decide(bytes(pending))
                            accept(bytes(pending), fh)
                            pending.clear()
                        else:
                            accept(chunk, fh)
                    budget.check_time()  # a cut connection can look like the end of the file
                    if ext is None:
                        if not pending:
                            raise SourceError("corrupt_input", "The source file is empty.")
                        ext = decide(bytes(pending))
                        accept(bytes(pending), fh)
                final = dest_stem.with_name(dest_stem.name + ext)
                os.replace(tmp, final)
                return final
            finally:
                if tmp.exists():
                    tmp.unlink()
        finally:
            resp.close()
