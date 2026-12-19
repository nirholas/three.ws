"""Backend: three.ws Forge, acting for each X user (the "service lane").

three.ws main carries a service lane for bots like this one (nirholas/three.ws 7804214,
be89b90; docs/3d-api.md "Acting for X users"): one three.ws API key, allowlisted in
FORGE_SERVICE_ACCOUNT_IDS, sends `x-three-acting-for: x:<X user id>` and every model is then
attributed to that person, counted against their own daily allowance on three.ws, born
unlisted, listable and deletable per person, and handed over when they sign in with X.

Calls, all with `Authorization: Bearer <service key>` and the acting-for header:
  POST /api/forge-upload {content_type, size_bytes}  -> {upload_url, method, headers, public_url}
  PUT  <upload_url>                                  the reference image bytes
  POST /api/forge {image_urls: [public_url]}         -> {status: done, glb_url} | {job_id, status}
  GET  /api/forge?job=<job_id>                       -> {status: queued|running|done|failed, glb_url}
  GET  /api/forge/acting-for?subject=x:<id>          -> {creations: [{id, ...}]}   (for /delete)
  DELETE /api/forge-creation?id=<uuid>               (for /delete)
A fresh random `x-forge-client` goes with each job and its polls, as the lane asks.

Built against the documented contract and tested against a local stand-in; it has not run
against production: the lane needs a three.ws deploy, a migration and a service account first.
"""

from __future__ import annotations

import re
import secrets
import time
from typing import Any, Callable
from urllib.parse import quote

from forge_bot.http import HttpError, NetworkError, request
from forge_bot.three_d.base import MAX_GLB_BYTES, BackendError, MeshResult, check_glb

CLAIM_URL = "https://three.ws/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat"
_SUBJECT = re.compile(r"\d{1,20}")


def subject_of(user_id: str) -> str:
    """The acting-for value for an X user id; refuses anything that is not one."""
    if not _SUBJECT.fullmatch(str(user_id or "")):
        raise BackendError("not an X user id", retryable=False)
    return f"x:{user_id}"


def _image_type(image: bytes) -> str:
    if image[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if image[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if image[:4] == b"RIFF" and image[8:12] == b"WEBP":
        return "image/webp"
    raise BackendError("reference image is not PNG, JPEG or WebP", retryable=False)


class ThreeWs:
    name = "threews"

    def __init__(self, key: str, base: str = "https://three.ws", *, price: float = 0.0, timeout: float = 600,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._key = key
        self.base = base.rstrip("/")
        self.price = price
        self.timeout = timeout
        self.sleep = sleep

    def _headers(self, subject: str, client: str | None = None) -> dict[str, str]:
        h = {"Authorization": f"Bearer {self._key}", "x-three-acting-for": subject}
        if client:
            h["x-forge-client"] = client
        return h

    def _call(self, method: str, path: str, subject: str, *, body: Any = None, client: str | None = None,
              timeout: float = 60) -> dict[str, Any]:
        try:
            # No redirects: the service key must never follow a 30x to another host.
            return request(method, f"{self.base}{path}", headers=self._headers(subject, client), json_body=body,
                           timeout=timeout, where=f"three.ws {method} {path.split('?', 1)[0]}",
                           follow_redirects=False).json() or {}
        except HttpError as err:
            code = ""
            try:
                code = str((err.json() or {}).get("error") or "")
            except Exception:  # noqa: BLE001 - a body that is not JSON just has no code
                code = ""
            if err.status == 429 and code == "subject_quota_exceeded":
                raise BackendError("three.ws daily allowance for this person is used up", retryable=False) from None
            raise BackendError(f"three.ws answered {err.status}{f' {code}' if code else ''}",
                               retryable=err.status in (408, 409, 429) or err.status >= 500) from None
        except NetworkError:
            raise BackendError("three.ws unreachable", retryable=True) from None

    def _upload(self, image: bytes, subject: str) -> str:
        kind = _image_type(image)
        signed = self._call("POST", "/api/forge-upload", subject, body={"content_type": kind, "size_bytes": len(image)})
        url, public = signed.get("upload_url"), signed.get("public_url")
        if not url or not public:
            raise BackendError("three.ws gave no upload link", retryable=True)
        headers = {str(k): str(v) for k, v in (signed.get("headers") or {"content-type": kind}).items()}
        try:
            request(str(signed.get("method") or "PUT"), url, headers=headers, data=image, timeout=120,
                    where="three.ws upload")
        except (HttpError, NetworkError):
            raise BackendError("three.ws upload failed", retryable=True) from None
        return str(public)

    def generate(self, image: bytes, *, resume: dict[str, Any] | None = None,
                 on_submit: Callable[[dict[str, Any]], None] | None = None, subject: str | None = None) -> MeshResult:
        if not subject:
            raise BackendError("three.ws needs the X user the model is for", retryable=False)
        creation_id = ""
        if resume and (resume.get("glb_url") or (resume.get("job_id") and resume.get("client"))):
            # A job already made (or still making) on three.ws is collected, never made twice.
            job_id, client = str(resume.get("job_id") or ""), str(resume.get("client") or "")
            glb_url = str(resume["glb_url"]) if resume.get("glb_url") else None
            creation_id = str(resume.get("creation_id") or "")
        else:
            client = secrets.token_hex(16)
            public = self._upload(image, subject)
            start = self._call("POST", "/api/forge", subject, body={"image_urls": [public]}, client=client, timeout=90)
            glb_url = start.get("glb_url") if start.get("status") == "done" else None
            job_id = str(start.get("job_id") or "")
            creation_id = str(start.get("creation_id") or "")
            if not glb_url and not job_id:
                raise BackendError("three.ws returned no job", retryable=True)
            if on_submit:
                on_submit({"job_id": job_id, "client": client, "creation_id": creation_id,
                           **({"glb_url": glb_url} if glb_url else {})})
        if not glb_url:
            glb_url = self._wait(job_id, client, subject)
        try:
            glb = request("GET", str(glb_url), timeout=120, max_bytes=MAX_GLB_BYTES, where="three.ws download").body
        except (HttpError, NetworkError):
            raise BackendError("three.ws model download failed", retryable=True) from None
        return MeshResult(check_glb(glb), self.price, True, self.name,
                          {"job_id": job_id or None, "creation_id": creation_id or None})

    def _wait(self, job_id: str, client: str, subject: str) -> str:
        deadline = time.monotonic() + self.timeout
        delay = 3.0
        while time.monotonic() < deadline:
            try:
                state = self._call("GET", f"/api/forge?job={quote(job_id, safe='')}", subject, client=client)
            except BackendError as err:
                if not err.retryable:
                    raise
                state = {"status": "running"}  # a slow or throttled poll is not a failed job
            status = str(state.get("status") or "")
            if status == "done" and state.get("glb_url"):
                return str(state["glb_url"])
            if status in ("failed", "error"):
                raise BackendError("three.ws could not make this model", retryable=False)
            self.sleep(delay)
            delay = min(delay * 1.5, 10.0)
        raise BackendError("three.ws timed out", retryable=True)

    def forget(self, user_id: str) -> int:
        """Delete every model this service account made for one X user (for /delete)."""
        subject = subject_of(user_id)
        removed = 0
        seen: set[str] = set()
        for _ in range(40):  # 50 a page
            listed = self._call("GET", f"/api/forge/acting-for?subject={quote(subject, safe='')}&limit=50", subject)
            ids = [str(i.get("id") or "") for i in listed.get("creations") or []]
            ids = [i for i in ids if re.fullmatch(r"[0-9a-fA-F-]{36}", i) and i not in seen]
            if not ids:
                return removed  # nothing left (or only ids already handled)
            for cid in ids:
                seen.add(cid)
                if self.delete_creation(subject, cid):
                    removed += 1
        raise BackendError("three.ws still lists models after 2,000 deletions", retryable=True)

    def delete_creation(self, subject: str, creation_id: str) -> bool:
        """Delete one model made for `subject`; a model already gone counts as deleted."""
        if not re.fullmatch(r"[0-9a-fA-F-]{36}", str(creation_id or "")):
            return False
        try:
            self._call("DELETE", f"/api/forge-creation?id={creation_id}", subject)
        except BackendError as err:
            if "404" in str(err):
                return False
            raise
        return True

    def healthy(self) -> bool:
        return bool(self._key)
