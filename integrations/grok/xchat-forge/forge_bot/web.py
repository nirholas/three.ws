"""HTTP: health checks and (when PUBLIC_BASE_URL is set) expiring 3D viewer / download links.

GET /healthz            liveness: the process answers
GET /readyz             readiness: database reachable, delivery loop and workers ticking, 3D backend up
GET /m/<token>          3D/AR viewer page for a model (model-viewer 4.4.0, vendored, Apache-2.0)
GET /m/<token>/file     the model file (GLB or STL) as a download
GET /static/model-viewer.min.js

Tokens are 192-bit random, unguessable, single-purpose and expire with LINK_TTL_MIN; files are
deleted by the sweeper once nothing references them. No cookies, no analytics, no third-party
requests from the page, noindex, and a strict CSP.
"""

from __future__ import annotations

import html
import json
import logging
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable

from forge_bot.store import Store

logger = logging.getLogger("forge.web")

WEB = Path(__file__).resolve().parent / "web"
TOKEN_RE = re.compile(r"^/m/([A-Za-z0-9_-]{20,64})(/file)?$")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}
PAGE_CSP = (
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob: data:; "
    "connect-src 'self' blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>{title}</title>
<script type="module" src="/static/model-viewer.min.js"></script>
<style>
  :root {{ color-scheme: dark; }}
  html, body {{ margin: 0; height: 100%; background: #101115; color: #e8e8ec;
    font: 15px/1.4 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }}
  main {{ display: flex; flex-direction: column; height: 100%; padding: env(safe-area-inset-top) 16px
    env(safe-area-inset-bottom); box-sizing: border-box; }}
  h1 {{ font-size: 18px; margin: 14px 0 4px; }}
  p {{ margin: 0 0 10px; color: #a6a7ae; font-size: 13px; }}
  model-viewer {{ flex: 1; width: 100%; min-height: 300px; background: radial-gradient(#26282f, #101115); border-radius: 14px; }}
  nav {{ display: flex; gap: 10px; flex-wrap: wrap; margin: 12px 0 16px; }}
  a.btn {{ padding: 10px 16px; border-radius: 999px; background: #2b2d35; color: #fff; text-decoration: none; }}
</style></head>
<body><main>
<h1>{title}</h1>
<p>Drag to spin, pinch to zoom. This link expires {expires}.</p>
<model-viewer src="/m/{token}/file" alt="{title}" camera-controls auto-rotate ar ar-modes="webxr scene-viewer quick-look"
  shadow-intensity="0.8" exposure="1.05" touch-action="pan-y"></model-viewer>
<nav><a class="btn" href="/m/{token}/file" download="{filename}">Download {kind}</a></nav>
</main></body></html>
"""


class Health:
    """Heartbeats from the long-running loops; /readyz fails when one goes quiet."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self._beats: dict[str, float] = {}
        self._lock = threading.Lock()

    def beat(self, name: str) -> None:
        with self._lock:
            self._beats[name] = self.clock()

    def stale(self, max_age: float = 120.0) -> list[str]:
        now = self.clock()
        with self._lock:
            return [k for k, v in self._beats.items() if now - v > max_age]


def make_server(host: str, port: int, store: Store, health: Health, backend_ok: Callable[[], bool]) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        server_version = "forge"
        sys_version = ""

        def log_message(self, fmt: str, *args) -> None:  # tokens are in paths: never log them
            return

        def _send(self, status: int, body: bytes, ctype: str, extra: dict[str, str] | None = None) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            for k, v in {**SECURITY_HEADERS, **(extra or {})}.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status: int, doc: dict) -> None:
            self._send(status, json.dumps(doc).encode(), "application/json")

        def do_HEAD(self) -> None:
            self.do_GET()

        def do_GET(self) -> None:
            path = self.path.split("?", 1)[0]
            if path == "/healthz":
                self._json(200, {"ok": True})
                return
            if path == "/readyz":
                problems = []
                try:
                    store.get_kv("paused")
                except Exception:  # noqa: BLE001
                    problems.append("db")
                problems.extend(f"stale:{name}" for name in health.stale())
                if not backend_ok():
                    problems.append("3d_backend")
                self._json(503 if problems else 200, {"ok": not problems, "problems": problems,
                                                      "paused": store.get_kv("paused") == "1"})
                return
            if path == "/static/model-viewer.min.js":
                js = (WEB / "model-viewer.min.js").read_bytes()
                self._send(200, js, "text/javascript; charset=utf-8", {"Cache-Control": "public, max-age=86400"})
                return
            m = TOKEN_RE.match(path)
            if not m:
                self._send(404, b"not found", "text/plain")
                return
            token, is_file = m.group(1), bool(m.group(2))
            link = store.link(token)
            if not link or not Path(link["path"]).exists():
                self._send(410, b"This link has expired.", "text/plain; charset=utf-8")
                return
            kind = "STL" if link.get("kind") == "stl" else "GLB"
            title = link.get("title") or "Your 3D model"
            filename = re.sub(r"[^a-z0-9-]+", "-", title.lower()).strip("-") or "model"
            filename += ".stl" if kind == "STL" else ".glb"
            if is_file:
                data = Path(link["path"]).read_bytes()
                ctype = "model/stl" if kind == "STL" else "model/gltf-binary"
                self._send(200, data, ctype, {"Content-Disposition": f'attachment; filename="{filename}"'})
                return
            if kind == "STL":  # model-viewer shows glTF only; STL links go straight to the file
                self.send_response(302)
                self.send_header("Location", f"/m/{token}/file")
                for k, v in SECURITY_HEADERS.items():
                    self.send_header(k, v)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            row = store._one("SELECT expires_at FROM links WHERE token=?", (token,))
            mins = max(1, int((float(row["expires_at"]) - store.clock()) / 60)) if row else 0
            page = PAGE.format(title=html.escape(title), token=token, kind=kind, filename=html.escape(filename),
                               expires=f"in {mins} min")
            self._send(200, page.encode(), "text/html; charset=utf-8", {"Content-Security-Policy": PAGE_CSP})

    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    return httpd
