"""Tiny stdlib HTTP client shared by the X, xAI and 3D clients."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Mapping
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

USER_AGENT = "xchat-forge/0.1"


class HttpError(Exception):
    """A non-2xx answer. `body` is kept for parsing problem types and is never logged."""

    def __init__(self, status: int, body: bytes, headers: Mapping[str, str], where: str) -> None:
        self.status = status
        self.body = body
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.where = where
        super().__init__(f"HTTP {status} from {where}")

    def json(self) -> Any:
        try:
            return json.loads(self.body.decode("utf-8", errors="replace"))
        except ValueError:
            return None

    def retry_after(self, default: float = 30.0) -> float:
        raw = str(self.headers.get("retry-after") or "").strip()
        if raw.isdigit():
            return max(1.0, min(float(raw), 900.0))
        reset = str(self.headers.get("x-rate-limit-reset") or "").strip()
        if reset.isdigit():
            import time

            return max(1.0, min(float(reset) - time.time(), 900.0))
        return default


class NetworkError(Exception):
    pass


@dataclass
class Response:
    status: int
    headers: dict[str, str]
    body: bytes = field(repr=False)

    def json(self) -> Any:
        if not self.body:
            return {}
        return json.loads(self.body.decode("utf-8"))


class _RefuseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001 - urllib's signature
        raise HTTPError(req.full_url, code, f"redirect refused ({code})", headers, fp)


_NO_REDIRECT = build_opener(_RefuseRedirect)


def request(
    method: str,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    json_body: Any = None,
    data: bytes | None = None,
    timeout: float = 30.0,
    max_bytes: int = 64 * 1024 * 1024,
    where: str = "",
    follow_redirects: bool = True,
) -> Response:
    """`follow_redirects=False` for calls that carry a credential or whose host was checked: a 30x
    then fails instead of carrying the Authorization header (or the request) to another host."""
    if not url.startswith(("https://", "http://")):
        raise NetworkError("only http(s) URLs are fetched")  # no file:, ftp: or custom schemes
    hdrs = {"User-Agent": USER_AGENT, **(headers or {})}
    payload = data
    if json_body is not None:
        payload = json.dumps(json_body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = Request(url, data=payload, headers=hdrs, method=method)  # noqa: S310 - scheme checked above
    label = where or f"{method} {url.split('?', 1)[0]}"
    try:
        opener = urlopen if follow_redirects else _NO_REDIRECT.open
        with opener(req, timeout=timeout) as resp:  # noqa: S310 - scheme checked above
            body = resp.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise NetworkError(f"response from {label} exceeds {max_bytes} bytes")
            return Response(resp.status, {k.lower(): v for k, v in resp.headers.items()}, body)
    except HTTPError as err:
        body = err.read(256 * 1024) if err.fp else b""
        raise HttpError(err.code, body, dict(err.headers or {}), label) from None
    except (URLError, TimeoutError, ConnectionError, OSError) as err:
        raise NetworkError(f"{label}: {type(err).__name__}") from None
