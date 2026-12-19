"""A local stand-in for the three.ws Forge service lane, for tests and the demo.

It follows the contract in three.ws docs/3d-api.md, "Acting for X users" (nirholas/three.ws
7804214): an allowlisted service key plus `x-three-acting-for: x:<id>`, a per-person daily
allowance answered as `429 subject_quota_exceeded`, presigned uploads, a queued job polled on
`GET /api/forge?job=`, per-person listing and a scoped delete. It is a test double: nothing here
generates a model, it hands back a fixed GLB.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

SUBJECT = re.compile(r"x:\d{1,20}")


class ThreeWsSim:
    def __init__(self, glb: bytes, *, key: str = "sk_test_service", daily: int = 10, polls_before_done: int = 1) -> None:
        self.glb = glb
        self.key = key
        self.daily = daily
        self.polls_before_done = polls_before_done
        self.uploads: dict[str, bytes] = {}
        self.jobs: dict[str, dict[str, Any]] = {}
        self.creations: dict[str, dict[str, Any]] = {}
        self.used: dict[str, int] = {}
        self.calls: list[tuple[str, str, str | None]] = []  # (method, path, subject)
        self.fail_jobs = False
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a) -> None:
                return

            def _send(self, status: int, body: Any = None, raw: bytes | None = None, ctype: str = "application/json") -> None:
                data = raw if raw is not None else json.dumps(body or {}).encode()
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _body(self) -> bytes:
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def _auth(self) -> str | None:
                """The acting-for subject of an allowed caller; answers the refusal itself otherwise."""
                if self.headers.get("Authorization") != f"Bearer {outer.key}":
                    self._send(401, {"error": "sign_in_required"})
                    return None
                subject = self.headers.get("x-three-acting-for") or ""
                if not SUBJECT.fullmatch(subject):
                    self._send(400, {"error": "invalid_acting_for"})
                    return None
                return subject

            def do_PUT(self) -> None:
                u = urlparse(self.path)
                if not u.path.startswith("/put/"):
                    return self._send(404)
                outer.uploads[u.path[5:]] = self._body()
                self._send(200, {})

            def do_GET(self) -> None:
                u = urlparse(self.path)
                q = parse_qs(u.query)
                if u.path.startswith("/files/"):
                    return self._send(200, raw=outer.glb, ctype="model/gltf-binary")
                subject = self._auth()
                if subject is None:
                    return
                outer.calls.append(("GET", u.path, subject))
                if u.path == "/api/forge" and "job" in q:
                    job = outer.jobs.get(q["job"][0])
                    if not job or job["client"] != self.headers.get("x-forge-client") or job["subject"] != subject:
                        return self._send(404, {"error": "job_not_found"})
                    job["polls"] += 1
                    if outer.fail_jobs:
                        outer.used[subject] -= 1  # a failed job hands the charge back
                        return self._send(200, {"status": "failed", "error": "upstream"})
                    if job["polls"] < outer.polls_before_done:
                        return self._send(200, {"status": "running"})
                    return self._send(200, {"status": "done", "glb_url": f"{outer.url}/files/{job['creation']}.glb"})
                if u.path == "/api/forge/acting-for":
                    if q.get("subject", [""])[0] != subject:
                        return self._send(400, {"error": "subject_mismatch"})
                    mine = [{"id": cid, "status": "done"} for cid, c in outer.creations.items() if c["subject"] == subject]
                    return self._send(200, {"creations": mine[: int(q.get("limit", ["50"])[0])]})
                self._send(404)

            def do_POST(self) -> None:
                u = urlparse(self.path)
                subject = self._auth()
                if subject is None:
                    return
                body = json.loads(self._body() or b"{}")
                outer.calls.append(("POST", u.path, subject))
                if u.path == "/api/forge-upload":
                    key = uuid.uuid4().hex
                    return self._send(200, {"upload_url": f"{outer.url}/put/{key}", "method": "PUT",
                                            "headers": {"content-type": body.get("content_type")},
                                            "public_url": f"{outer.url}/uploads/{key}"})
                if u.path == "/api/forge":
                    urls = body.get("image_urls") or []
                    if not urls or not all(x.split("/uploads/")[-1] in outer.uploads for x in urls):
                        return self._send(400, {"error": "invalid_image_urls"})
                    if outer.used.get(subject, 0) >= outer.daily:
                        return self._send(429, {"error": "subject_quota_exceeded", "subject": subject, "limit": outer.daily})
                    outer.used[subject] = outer.used.get(subject, 0) + 1
                    creation = str(uuid.uuid4())
                    outer.creations[creation] = {"subject": subject, "visibility": "unlisted"}
                    job_id = "f1." + uuid.uuid4().hex
                    outer.jobs[job_id] = {"subject": subject, "client": self.headers.get("x-forge-client"),
                                          "creation": creation, "polls": 0}
                    return self._send(200, {"job_id": job_id, "creation_id": creation, "status": "queued"})
                self._send(404)

            def do_DELETE(self) -> None:
                u = urlparse(self.path)
                subject = self._auth()
                if subject is None:
                    return
                outer.calls.append(("DELETE", u.path, subject))
                cid = parse_qs(u.query).get("id", [""])[0]
                c = outer.creations.get(cid)
                if not c or c["subject"] != subject:
                    return self._send(404, {"error": "not_found"})
                del outer.creations[cid]
                self._send(200, {"deleted": True})

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        host, port = self.httpd.server_address[:2]
        host = host.decode() if isinstance(host, bytes) else host
        return f"http://{host}:{port}"

    def stop(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
