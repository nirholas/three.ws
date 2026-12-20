"""Fetch a user-supplied URL without letting it reach anything private.

* https only, default port only, no credentials in the URL;
* the hostname is resolved once and EVERY address must be public (no private,
  loopback, link-local, CGNAT, multicast, reserved, unspecified, metadata or
  IPv4-mapped/6to4/NAT64 forms of those);
* the connection is pinned to the vetted address (TLS SNI and certificate
  checks still use the hostname), so a DNS answer that changes between the
  check and the connect (DNS rebinding) cannot redirect the request;
* redirects are followed by hand, at most ``max_redirects``, re-validating each hop;
* the body is streamed to disk with a hard byte cap and a total time limit, and
  the first bytes are sniffed so non-video content is dropped early.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import os
import socket
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

_BLOCKED_NETS = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
    "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4", "255.255.255.255/32",
    "::/128", "::1/128", "64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32",
    "2002::/16", "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8",
)]

USER_AGENT = "three.ws-video-to-motion/1.0 (+https://three.ws)"


class FetchError(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable


def is_public_ip(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return is_public_ip(str(addr.ipv4_mapped))
        if addr.sixtofour is not None:
            return is_public_ip(str(addr.sixtofour))
        if addr.teredo is not None:
            return False
    if any(addr in n for n in _BLOCKED_NETS if n.version == addr.version):
        return False
    return addr.is_global and not (addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast
                                   or addr.is_reserved or addr.is_unspecified)


Resolver = Callable[[str, int], Awaitable[list[str]]]


async def system_resolver(host: str, port: int) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return sorted({str(i[4][0]) for i in infos})


@dataclass
class Target:
    url: str
    scheme: str
    host: str
    port: int
    ip: str
    path: str


async def vet(url: str, resolver: Resolver, allow_hosts: frozenset[str] = frozenset()) -> Target:
    if not isinstance(url, str) or len(url) > 2048:
        raise FetchError("bad_url", "The URL is missing or too long.")
    try:
        u = urlsplit(url)
    except ValueError as e:
        raise FetchError("bad_url", "The URL could not be parsed.") from e
    host = (u.hostname or "").lower().rstrip(".")
    try:
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError as e:
        raise FetchError("bad_url", "The URL has an invalid port.") from e
    test_allowed = f"{host}:{port}" in allow_hosts
    if u.scheme != "https" and not test_allowed:
        raise FetchError("bad_url", "Only https:// URLs are accepted.")
    if u.username or u.password:
        raise FetchError("bad_url", "URLs with a user name or password are not accepted.")
    if not host:
        raise FetchError("bad_url", "The URL has no host name.")
    if port != 443 and not test_allowed:
        raise FetchError("bad_url", "Only the default https port (443) is allowed.")
    try:
        ips = await asyncio.wait_for(resolver(host, port), timeout=5.0)
    except (TimeoutError, OSError) as e:
        raise FetchError("dns_failed", "The host name could not be resolved.", retryable=True) from e
    except (UnicodeError, ValueError) as e:  # e.g. an IDNA label longer than 63 characters
        raise FetchError("bad_url", "The host name is not valid.") from e
    if not ips:
        raise FetchError("dns_failed", "The host name has no addresses.", retryable=True)
    if not test_allowed and not all(is_public_ip(ip) for ip in ips):
        raise FetchError("blocked_address", "That address is not reachable from this service (private or reserved network).")
    path = u.path or "/"
    if u.query:
        path += "?" + u.query
    return Target(url, u.scheme, host, port, ips[0], path)


@dataclass
class Fetched:
    path: str
    bytes: int
    content_type: str
    final_host: str
    seconds: float


@contextlib.asynccontextmanager
async def _final_response(client: httpx.AsyncClient, url: str, *, resolver: Resolver, allow_hosts: frozenset[str],
                          max_redirects: int, deadline: float,
                          headers: dict[str, str] | None = None) -> AsyncIterator[tuple[httpx.Response, Target]]:
    """Follow redirects by hand (vetting and pinning every hop) and yield the first non-redirect response, streamed."""
    current = url
    for _hop in range(max_redirects + 1):
        tgt = await vet(current, resolver, allow_hosts)
        ip_host = f"[{tgt.ip}]" if ":" in tgt.ip else tgt.ip
        pinned = f"{tgt.scheme}://{ip_host}:{tgt.port}{tgt.path}"
        req = client.build_request("GET", pinned, headers={**(headers or {}),
                                                           "Host": tgt.host if tgt.port in (80, 443) else f"{tgt.host}:{tgt.port}"},
                                   extensions={"sni_hostname": tgt.host})
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise FetchError("timeout", "The download took too long.", retryable=True)
        try:
            resp = await asyncio.wait_for(client.send(req, stream=True), timeout=remaining)
        except (httpx.TimeoutException, TimeoutError) as e:
            raise FetchError("timeout", "The server did not answer in time.", retryable=True) from e
        except httpx.HTTPError as e:
            raise FetchError("connect_failed", "Could not connect to the server.", retryable=True) from e
        if resp.status_code in (301, 302, 303, 307, 308):
            loc = resp.headers.get("location")
            await resp.aclose()
            if not loc:
                raise FetchError("bad_redirect", "The server redirected without a location.")
            current = urljoin(current, loc)
            continue
        try:
            yield resp, tgt
        finally:
            await resp.aclose()
        return
    raise FetchError("too_many_redirects", f"More than {max_redirects} redirects.")


def _client(transport: httpx.AsyncBaseTransport | None) -> httpx.AsyncClient:
    timeout = httpx.Timeout(connect=5.0, read=20.0, write=10.0, pool=5.0)
    return httpx.AsyncClient(timeout=timeout, follow_redirects=False, trust_env=False, transport=transport,
                             headers={"User-Agent": USER_AGENT, "Accept": "video/*,application/octet-stream;q=0.9,*/*;q=0.1",
                                      "Accept-Encoding": "identity"})


def _check_headers(resp: httpx.Response, max_bytes: int) -> None:
    # Raw bytes only: a compressed (or doubly compressed) body would be inflated in memory before
    # any size check could see it. Videos and GLBs are never sent with a content coding.
    if resp.headers.get("content-encoding", "identity").strip().lower() not in ("", "identity"):
        raise FetchError("unsupported_format", "The server sent the file compressed; link the plain file.")
    clen = resp.headers.get("content-length")
    if resp.status_code == 206:  # a range answer: the whole size is after the slash in Content-Range
        clen = resp.headers.get("content-range", "").rpartition("/")[2].strip()
    if clen and clen.isdigit() and int(clen) > max_bytes:
        raise FetchError("too_large", f"The file is larger than {max_bytes // (1 << 20)} MB.")


async def fetch_to_file(url: str, dest: str, *, max_bytes: int, sniff: Callable[[bytes], bool],
                        max_redirects: int = 3, total_timeout: float = 120.0, resolver: Resolver = system_resolver,
                        allow_hosts: frozenset[str] = frozenset(), transport: httpx.AsyncBaseTransport | None = None) -> Fetched:
    """Download ``url`` into ``dest`` under the rules above."""
    t0 = time.monotonic()
    part = dest + ".part"
    try:
        async with _client(transport) as client, _final_response(
                client, url, resolver=resolver, allow_hosts=allow_hosts, max_redirects=max_redirects,
                deadline=t0 + total_timeout) as (resp, tgt):
            if resp.status_code >= 500 or resp.status_code == 429:
                raise FetchError("upstream_error", f"The server answered {resp.status_code}.", retryable=True)
            if resp.status_code != 200:
                raise FetchError("upstream_refused", f"The server answered {resp.status_code}.")
            _check_headers(resp, max_bytes)
            size = 0
            head = b""
            with open(part, "wb") as f:
                async for chunk in _body(resp):
                    if time.monotonic() - t0 > total_timeout:
                        raise FetchError("timeout", "The download took too long.")  # no retry for slow drips
                    size += len(chunk)
                    if size > max_bytes:
                        raise FetchError("too_large", f"The file is larger than {max_bytes // (1 << 20)} MB.")
                    if len(head) < 64:
                        head += chunk[: 64 - len(head)]
                        if len(head) >= 16 and not sniff(head):
                            raise FetchError("unsupported_format", "The URL does not point to a supported file.")
                    f.write(chunk)
            if size < 16 or not sniff(head):
                raise FetchError("unsupported_format", "The URL does not point to a supported file.")
            os.replace(part, dest)
            return Fetched(dest, size, resp.headers.get("content-type", ""), tgt.host, time.monotonic() - t0)
    finally:
        if os.path.exists(part):
            os.remove(part)


# Sites whose links are pages with a player, never the video file itself.
PAGE_HOSTS = ("youtube.com", "youtu.be", "youtube-nocookie.com", "vimeo.com", "tiktok.com", "instagram.com",
              "facebook.com", "fb.watch", "x.com", "twitter.com", "twitch.tv", "dailymotion.com", "reddit.com")
_PAGE_EXEMPT = ("player.vimeo.com", "vod-progressive.akamaized.net")
_MEDIA_EXT = (".mp4", ".m4v", ".mov", ".webm", ".mkv", ".glb", ".vrm")
_PAGE_TYPES = ("text/html", "application/xhtml+xml", "text/plain", "application/json", "text/xml", "application/xml")


def is_page_link(url: str) -> bool:
    """A link to a video site's page (YouTube, Vimeo, TikTok, ...), not to a file. Checked without any network."""
    try:
        u = urlsplit(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower().rstrip(".")
    if host in _PAGE_EXEMPT or u.path.lower().endswith(_MEDIA_EXT):
        return False
    return any(host == h or host.endswith("." + h) for h in PAGE_HOSTS)


async def probe(url: str, *, sniff: Callable[[bytes], bool], max_bytes: int, max_redirects: int = 3,
                timeout: float = 8.0, resolver: Resolver = system_resolver, allow_hosts: frozenset[str] = frozenset(),
                transport: httpx.AsyncBaseTransport | None = None) -> None:
    """A quick look at a link before a job is queued: follows redirects (each hop vetted) and reads the first bytes.

    Raises FetchError only when the link certainly will not work (a web page or other non-media file, a refusal such
    as 404, an advertised size over the cap, a blocked address). Anything uncertain (slow or busy host, network
    errors, servers that dislike range requests) passes silently and the real download decides."""
    if is_page_link(url):
        raise FetchError("unsupported_format", "The URL is a video page, not a video file.")
    t0 = time.monotonic()
    try:
        async with _client(transport) as client, _final_response(
                client, url, resolver=resolver, allow_hosts=allow_hosts, max_redirects=max_redirects,
                deadline=t0 + timeout, headers={"Range": "bytes=0-1023"}) as (resp, _tgt):
            code = resp.status_code
            if code in (401, 403, 404, 410):
                raise FetchError("upstream_refused", f"The server answered {code}.")
            if code not in (200, 206):
                return  # 416, 5xx, 429, odd codes: leave it to the download
            _check_headers(resp, max_bytes)
            ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
            head = b""
            async for chunk in _body(resp):
                head += chunk[: 64 - len(head)]
                if len(head) >= 64 or time.monotonic() - t0 > timeout:
                    break
            if len(head) >= 16 and not sniff(head):
                raise FetchError("unsupported_format", "The URL does not point to a supported file.")
            if len(head) < 16 and ctype in _PAGE_TYPES:
                raise FetchError("unsupported_format", "The URL does not point to a supported file.")
    except FetchError as e:
        if e.retryable or e.code in ("timeout", "dns_failed"):
            return
        raise


async def _body(resp: httpx.Response):
    """Response body chunks; transport errors while reading become retryable FetchErrors."""
    try:
        async for chunk in resp.aiter_raw(64 * 1024):
            yield chunk
    except httpx.TimeoutException as e:
        # not retried: a server that drips bytes would otherwise hold a download slot three times
        raise FetchError("timeout", "The server stopped sending the file.") from e
    except httpx.HTTPError as e:
        raise FetchError("connect_failed", "The download was interrupted.", retryable=True) from e


def sniff_video(head: bytes) -> bool:
    return head[:4] == b"\x1a\x45\xdf\xa3" or head[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot")


def sniff_glb(head: bytes) -> bool:
    return head[:4] == b"glTF"
