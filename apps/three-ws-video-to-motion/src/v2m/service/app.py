"""HTTP + MCP front end. Runs as one process (uvicorn, one worker).

Routes
  /mcp                      MCP, Streamable HTTP (protocol 2025-06-18 and later)
  /                         landing page
  /m/{job}?exp&sig          preview page (video and character side by side)
  /v1/files/{job}/{name}    signed downloads
  /v1/uploads/{id}          signed PUT upload of a video or avatar
  /samples/{id}/{name}      CC0 sample motions (public)
  /static/...               page assets, vendored three.js, bundled rig GLBs
  /health /ready /metrics   operations
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import hmac
import json
import logging
import os
import socket
import time
from typing import Annotated, Any, Literal

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import CallToolResult, Icon, ImageContent, TextContent, ToolAnnotations
from pydantic import BaseModel, Field
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from .. import __version__, outputs
from ..util import read_json
from . import ssrf
from .config import Settings
from .limits import Client, JobLimiter, identify, sign, signed_url, verify
from .samples import list_samples, sample_dir
from .store import Job, Store

HERE = os.path.dirname(__file__)
STATIC = os.path.join(HERE, "static")
SERVER_NAME = "three-ws-video-to-motion"
# Wall seconds per second of video on one worker CPU before any job has finished (measured).
DEFAULT_RATE = 5.0
TYPICAL_CLIP_S = 10.0  # assumed length when a job gives no trim window (the file is not downloaded yet)
# get_motion_job holds the call this long for the job to finish or change status, so a client that ignores
# poll_after_s and calls again at once still makes a handful of calls per job, not dozens. Well under the 60 s tool
# timeout of Grok's remote MCP client (and the common 60 s HTTP proxy limits). V2M_JOB_WAIT_S overrides it.
JOB_WAIT_S = 25.0
MAX_WAITS_PER_IP = 8  # calls held at once per network; more answer at once (each held call is cheap, but not free)
FINISHED = ("done", "failed", "cancelled")
PROBES_PER_IP_PER_MIN = 30  # create-time link checks per network; beyond this the link is only checked at download
DOWNLOAD_NAMES = {
    "character.glb": "model/gltf-binary", "animation.glb": "model/gltf-binary", "avatar.glb": "model/gltf-binary",
    "motion.bvh": "text/plain; charset=utf-8", "report.json": "application/json", "thumbnail.png": "image/png",
    "preview.webm": "video/webm", "manifest.json": "application/json",
    "loop.glb": "model/gltf-binary", "loop_animation.glb": "model/gltf-binary", "loop.bvh": "text/plain; charset=utf-8",
}
INSTRUCTIONS = """three.ws Video to Motion turns a video of one person moving into 3D animation.

Typical flow:
1. create_motion_from_video with an https link to an MP4, MOV or WebM file (up to 200 MB; a longer clip is trimmed
   to its first 30 s with a warning). A YouTube or other web-page link does not work. For a local file,
   call create_upload_url first and PUT the bytes, then pass upload_id.
2. Call get_motion_job with the job_id. Each call waits on the server (up to 25 s) and answers as soon as the job
   finishes, so call it again right away, with no pause, until status is done. Then show the user the preview_url
   and the files.
3. Offer make_loop (seamless game-ready loop) or retarget_motion (put the motion on their own GLB/VRM humanoid).
list_sample_motions gives ready-made CC0 motions to try retargeting or looping immediately.
Results are deleted after 24 hours; input videos are deleted as soon as capture finishes.
Best results: one person, whole body in view, steady camera, plain background, 5 to 10 seconds."""


def _log(event: str, **kw: Any) -> None:
    print(json.dumps({"ts": round(time.time(), 3), "svc": "api", "event": event, **kw}), flush=True)


class Trim(BaseModel):
    start: Annotated[float, Field(ge=0, le=3600, description="Start time in seconds within the video.")] = 0.0
    end: Annotated[float | None, Field(gt=0, le=3600, description="End time in seconds; at most 30 s after start.")] = None


class App:
    def __init__(self, settings: Settings | None = None):
        self.s = settings or Settings.from_env()
        self.store = Store(self.s.data_dir, self.s.result_ttl_s)
        self.limiter = JobLimiter(self.s)
        self.started = time.time()
        self.tasks: list[asyncio.Task] = []  # fetchers and the janitor, started with the ASGI app
        self.ip_jobs: dict[str, set[str]] = {}  # in memory only
        self.waiting: dict[str, int] = {}  # get_motion_job calls being held, per network (in memory only)
        self.job_wait_s = float(os.environ.get("V2M_JOB_WAIT_S", JOB_WAIT_S))
        self.mcp = self._build_mcp()

    # ------------------------------------------------------------------ helpers
    def client_ip(self, request: Request | None) -> str:
        if request is None:
            return "unknown"
        if self.s.trust_proxy:
            # CF-Connecting-IP is trustworthy only when the origin is reachable solely through Cloudflare; otherwise a
            # client can forge it. X-Forwarded-For is client-controlled and never used.
            cf = request.headers.get("cf-connecting-ip")
            if cf:
                return _ip_bucket(cf.strip()[:64])
        return _ip_bucket(request.client.host) if request.client else "unknown"

    def client_of(self, ctx: Context) -> Client | None:
        req = getattr(ctx.request_context, "request", None)
        headers = dict(ctx.headers or {})
        return identify(headers, self.client_ip(req), self.s)

    def url(self, job: Job, name: str) -> str:
        return signed_url(self.s.public_url, self.s.secret, f"/v1/files/{job.id}/{name}", int(job.expires_at))

    def delete_token(self, job_id: str) -> str:
        """Lets whoever created a job cancel or delete it from a later session. Never shown by get_motion_job."""
        return sign(self.s.secret, f"delete/{job_id}", 0)

    def may_manage(self, ctx: Context, job: Job, token: str | None) -> bool:
        if token and hmac.compare_digest(token, self.delete_token(job.id)):
            return True
        client = self.client_of(ctx)
        return client is not None and hmac.compare_digest(client.tag(self.s.secret), job.client)

    def replay(self, ctx: Context, idem_key: str | None) -> Job | None:
        """An earlier job of this caller with the same idempotency key (checked before limits and inputs)."""
        client = self.client_of(ctx)
        if client is None or not idem_key:
            return None
        return self.store.find_idem(client.tag(self.s.secret), idem_key)

    def preview_url(self, job: Job) -> str:
        return signed_url(self.s.public_url, self.s.secret, f"/m/{job.id}", int(job.expires_at))

    def job_seconds(self, job: Job, rate: float | None = None) -> float:
        """Expected work for one job: the clip length (trim window, else a typical 10 s) times the recent rate."""
        if job.kind != "capture":
            return 10.0
        rate = self.store.capture_rate(DEFAULT_RATE) if rate is None else rate
        trim = job.params.get("trim") or {}
        secs = TYPICAL_CLIP_S
        if trim.get("end") is not None:
            secs = max(1.0, min(30.0, float(trim["end"]) - float(trim.get("start") or 0.0)))
        return rate * secs

    def estimate(self, job: Job) -> float:
        """Seconds until this queued job is done: its own work plus the work of the jobs ahead of it."""
        rate = self.store.capture_rate(DEFAULT_RATE)
        ahead = 0.0
        for j in self.store.jobs_ahead(job):
            left = 1.0 - j.progress if j.status == "running" else 1.0
            ahead += self.job_seconds(j, rate) * left
        return round(self.job_seconds(job, rate) + ahead / max(1, self.s.workers), 0)

    def busy(self) -> tuple[bool, float]:
        active = self.store.active_count()
        if active < self.s.queue_cap:
            return False, 0.0
        per_job = self.store.capture_rate(DEFAULT_RATE) * TYPICAL_CLIP_S
        return True, round(max(15.0, per_job * (active - self.s.queue_cap + 1) / max(1, self.s.workers)))

    @staticmethod
    def error(code: str, message: str, **extra: Any) -> CallToolResult:
        body = {"error": code, "message": message, **extra}
        return CallToolResult(content=[TextContent(type="text", text=f"{message}\n\n{json.dumps(body)}")],
                              structured_content=body, is_error=True)

    @staticmethod
    def ok(summary: str, body: dict, image: bytes | None = None) -> CallToolResult:
        content: list[Any] = [TextContent(type="text", text=f"{summary}\n\n{json.dumps(body, indent=1)}")]
        if image:
            content.append(ImageContent(type="image", data=base64.b64encode(image).decode(), mime_type="image/png"))
        return CallToolResult(content=content, structured_content=body)

    def admit(self, ctx: Context, tool: str) -> tuple[Client | None, CallToolResult | None]:
        client = self.client_of(ctx)
        if client is None:
            return None, self.error("invalid_api_key", "The API key is not valid. Remove it: no key is needed.")
        busy, retry = self.busy()
        if busy:
            self.store.metric_add("v2m_rejected_total", 1, reason="busy")
            return client, self.error("busy", f"The service is busy; retry in {retry:.0f} s.", retry_after_s=retry)
        # Fair share of the queue: a few unfinished jobs per caller and per IP, so nobody can fill it alone.
        per_job = self.store.capture_rate(DEFAULT_RATE) * TYPICAL_CLIP_S
        if client.key is None and self.store.active_for_client(client.tag(self.s.secret)) >= self.s.max_active_per_client:
            self.store.metric_add("v2m_rejected_total", 1, reason="too_many_active")
            return client, self.error("too_many_active", f"You already have {self.s.max_active_per_client} jobs waiting or "
                                      "running; wait for one to finish.", retry_after_s=round(per_job))
        if client.key is None and self.active_from_ip(client.ip) >= self.s.max_active_per_ip:
            self.store.metric_add("v2m_rejected_total", 1, reason="too_many_active")
            return client, self.error("too_many_active", "Too many jobs are waiting from your network; retry shortly.",
                                      retry_after_s=round(per_job))
        ok, retry, scope = self.limiter.allow(client)
        if not ok:
            self.store.metric_add("v2m_rejected_total", 1, reason="rate_limited")
            return client, self.error("rate_limited", f"Rate limit reached ({scope}); retry in {retry:.0f} s.",
                                      retry_after_s=round(retry), scope=scope)
        _log("tool", tool=tool, client=client.tag(self.s.secret))
        return client, None

    def active_from_ip(self, ip: str) -> int:
        """Unfinished jobs created from this IP. Kept in memory only (IPs are never written to disk)."""
        ids = self.ip_jobs.get(ip)
        if not ids:
            return 0
        live = self.store.still_active(sorted(ids))
        if live:
            self.ip_jobs[ip] = live
        else:
            self.ip_jobs.pop(ip, None)
        return len(live)

    def note_job(self, client: Client, job: Job) -> None:
        self.ip_jobs.setdefault(client.ip, set()).add(job.id)

    def disk_ok(self, need_bytes: int) -> bool:
        st = os.statvfs(self.s.data_dir)
        return st.f_bavail * st.f_frsize >= need_bytes + (2 << 30)

    def adopt_upload(self, job: Job, up_path: str, kind: str) -> bool:
        """Move a consumed upload into the job's inbox and queue the job; fail the job if the file is gone."""
        try:
            os.replace(up_path, self.store.inbox_path(job.id, kind))
        except FileNotFoundError:
            self.store.set_status(job.id, "failed", error_code="bad_upload", error_message="The upload had expired.")
            return False
        self.store.set_status(job.id, "queued")
        return True

    def source_expiry(self, motion_id: str) -> float | None:
        """A loop or retarget made from a captured motion is deleted no later than that motion (it carries its video)."""
        if motion_id.startswith("sample_"):
            return None
        src = self.store.get(motion_id)
        return src.expires_at if src is not None else None

    def created_view(self, job: Job, created: bool) -> CallToolResult:
        body = {"job_id": job.id, "motion_id": job.id, "status": job.status, "created": created,
                "estimated_seconds": self.estimate(job), "preview_url": self.preview_url(job),
                "poll_with": "get_motion_job", "poll_after_s": 0, "expires_at": int(job.expires_at),
                "delete_token": self.delete_token(job.id)}
        return self.ok(f"Capture started. Call get_motion_job with job_id now: each call waits up to "
                       f"{self.job_wait_s:.0f} s for the job, so call it again right away until status is done. "
                       "The preview page works once it is done. "
                       "Keep delete_token private: it lets you cancel or delete this job from another session.", body)

    def job_view(self, job: Job, with_image: bool = True, token: str | None = None, waited: bool = False) -> CallToolResult:
        # A finished job's stage column still holds the last working stage ("writing files"); report "done".
        stage = "done" if job.status == "done" else (job.stage or None)
        body: dict[str, Any] = {"job_id": job.id, "kind": job.kind, "status": job.status,
                                "progress": 1.0 if job.status == "done" else round(job.progress, 3), "stage": stage,
                                "expires_at": int(job.expires_at)}
        if token:
            body["delete_token"] = token
        if job.status in ("pending_input", "fetch_pending", "fetching", "queued", "running"):
            body["queue_position"] = self.store.ahead_of(job)
            body["estimated_seconds_remaining"] = self.estimate(job) if job.status != "running" else \
                round(max(5.0, self.job_seconds(job) * (1 - job.progress)))
            # A call that waited may be repeated at once (it waits again); one that did not should pause first.
            body["poll_after_s"] = 0 if waited else (10 if job.status == "running" else 15)
            body["next"] = (f"Not finished yet. Call get_motion_job again now; it waits up to {self.job_wait_s:.0f} s."
                            if waited else "Not finished yet. Call get_motion_job again (it waits for the job by default).")
            return self.ok(f"Job {job.status}" + (f" ({job.stage}, {job.progress:.0%})" if job.status == "running" else "")
                           + ". " + body["next"], body)
        if job.status in ("failed", "cancelled"):
            body.update({"error": job.error_code, "message": job.error_message, "hint": _hint(job.error_code)})
            return self.ok(f"Job {job.status}: {job.error_message}", body)
        res = job.result or {}
        files = res.get("files", [])
        body["motion_id"] = res.get("motion_id", job.id)
        body["preview_url"] = self.preview_url(job)
        body["files"] = {_label(n): self.url(job, n) for n in files if n in DOWNLOAD_NAMES and n != "manifest.json"}
        rep = res.get("report", {})
        for k in ("tracked_share", "low_confidence_share", "jitter_mm", "foot_slip_mm_s", "duration_s", "fps", "loop",
                  "mapping_source", "people"):
            if k in rep:
                body[k] = rep[k]
        body["warnings"] = rep.get("warnings", [])
        if job.kind == "capture":
            looped = "loop.glb" in files
            body["next"] = (("The seamless loop is in the loop_* files; the other files hold the whole capture. "
                             "Offer make_loop with a different window, or " if looped else "Offer make_loop for a seamless loop, or ")
                            + "retarget_motion to put this motion on the user's own GLB/VRM avatar. Files expire at expires_at.")
        image = None
        thumb = os.path.join(self.store.job_dir(job.id), "thumbnail.png")
        if with_image and os.path.exists(thumb):
            with open(thumb, "rb") as f:
                image = f.read()
        summary = {"capture": "Motion captured.", "loop": "Loop made.", "retarget": "Motion retargeted onto the avatar."}[job.kind]
        if body["warnings"]:
            summary += " Quality notes: " + " ".join(body["warnings"])
        return self.ok(summary, body, image)

    async def wait_change(self, job: Job, seconds: float, ip: str) -> tuple[Job | None, bool]:
        """Hold a get_motion_job call until the job finishes or changes status, or ``seconds`` pass.

        Returns the latest job (None if it was deleted meanwhile) and whether the call was held. At most MAX_WAITS_PER_IP calls are held at once per
        network; any more answer at once."""
        if seconds <= 0 or job.status in FINISHED or self.waiting.get(ip, 0) >= MAX_WAITS_PER_IP:
            return job, False
        self.waiting[ip] = self.waiting.get(ip, 0) + 1
        try:
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                await asyncio.sleep(min(1.0, max(0.0, deadline - time.monotonic())))
                j = self.store.get(job.id)
                if j is None or j.status != job.status or j.status in FINISHED:
                    return j, True
            return self.store.get(job.id), True
        finally:
            left = self.waiting.get(ip, 1) - 1
            if left > 0:
                self.waiting[ip] = left
            else:
                self.waiting.pop(ip, None)

    async def wait_for(self, job: Job, seconds: float) -> Job:
        deadline = time.time() + seconds
        while time.time() < deadline:
            j = self.store.get(job.id)
            if j is None or j.status in ("done", "failed", "cancelled"):
                return j or job
            await asyncio.sleep(0.5)
        return self.store.get(job.id) or job

    async def check_video_url(self, ctx: Context, url: str) -> CallToolResult | None:
        """A quick look at a video link before a job is made, so a web page (YouTube, a news article) or a dead link
        fails now and not minutes later after polling. Only certain failures stop it (ssrf.probe); the download still
        decides the rest. Returns the error to send, or None. Limited per network, since it runs before admit."""
        client = self.client_of(ctx)
        ip = client.ip if client is not None else "unknown"
        try:
            _syntax_check(url, self.s.fetch_allow_hosts)
            if not ssrf.is_page_link(url) and not self.limiter.win.check(f"probe:{ip}", PROBES_PER_IP_PER_MIN, 60.0)[0]:
                return None  # over the probe budget: skip the look, the download still checks everything
            await ssrf.probe(url, sniff=ssrf.sniff_video, max_bytes=self.s.max_input_bytes,
                             max_redirects=self.s.max_redirects, allow_hosts=self.s.fetch_allow_hosts)
        except ssrf.FetchError as e:
            self.store.metric_add("v2m_fetch_failures_total", 1, code=e.code)
            return self.error(e.code, str(e), hint=_hint(e.code))
        return None

    def source_motion(self, motion_id: str) -> str | None:
        """Error message if motion_id is unusable, else None."""
        if motion_id.startswith("sample_"):
            return None if os.path.isdir(sample_dir(motion_id)) else "Unknown sample motion; see list_sample_motions."
        job = self.store.get(motion_id)
        if job is None:
            return "That motion does not exist or has expired."
        if job.kind not in ("capture", "loop"):
            return "motion_id must come from create_motion_from_video, make_loop or list_sample_motions."
        if job.status != "done":
            return f"That motion is not finished yet (status {job.status}); call get_motion_job until it is done."
        return None

    # ------------------------------------------------------------------ MCP
    def _build_mcp(self) -> MCPServer:
        icon = Icon(src=f"{self.s.public_url}/static/icon-512.png", mime_type="image/png", sizes=["512x512"])
        mcp = MCPServer(name=SERVER_NAME, title="three.ws Video to Motion", version=__version__,
                        description="Turn a video of a person into an animated 3D character (GLB), BVH motion data and seamless loops.",
                        instructions=INSTRUCTIONS, website_url=f"{self.s.public_url}/", icons=[icon])
        app = self

        @mcp.tool(name="create_motion_from_video", title="Create motion from video",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=True))
        async def create_motion_from_video(
            ctx: Context,
            video_url: Annotated[str | None, Field(description="Public https:// link to an MP4, MOV or WebM file (direct file link, not a web page). Up to 200 MB; the first 30 s are used.")] = None,
            upload_id: Annotated[str | None, Field(description="Instead of video_url: an upload_id from create_upload_url after the file was PUT.")] = None,
            person: Annotated[int | None, Field(ge=0, le=7, description="Which person to capture when several are in view, numbered left to right from 0. Default: the most central, steadiest person.")] = None,
            trim: Annotated[Trim | None, Field(description="Optional window of the video to capture, in seconds.")] = None,
            fps: Annotated[int, Field(ge=10, le=60, description="Animation frame rate. Default 30; capped at the video's own rate.")] = 30,
            rig: Annotated[Literal["mannequin", "blocky"], Field(description="Bundled character to animate (see list_rigs).")] = "mannequin",
            loop: Annotated[bool, Field(description="Also make a seamless in-place loop (best window found automatically), returned as extra loop_* files; the full capture is kept.")] = False,
            quality: Annotated[Literal["best", "fast"], Field(description="best (default): the most accurate pose model; holds up on hard clips (side-on, a moving phone camera, a body cut off by the frame) and takes about twice as long. fast: a lighter model, fine for a clean front-on clip with the whole body in view.")] = "best",
            idempotency_key: Annotated[str | None, Field(max_length=100, description="Optional key; repeating a call with the same key returns the same job instead of starting a new one.")] = None,
        ) -> CallToolResult:
            """Start capturing 3D motion from a video of a person. Returns a job_id immediately; capture takes about
            1 to 3 minutes for a 10 s clip. Then call get_motion_job(job_id), which waits on the server, again right away
            until done. Clips over 30 s are trimmed to their first 30 s (or the trim window) with a warning. Output: an animated GLB character, an
            animation-only GLB for game engines, BVH, a quality report and a preview page link. Best input: one person,
            whole body visible, steady camera, plain background, 5 to 10 seconds."""
            if bool(video_url) == bool(upload_id):
                return app.error("bad_request", "Give exactly one of video_url or upload_id.")
            if trim is not None and trim.end is not None and trim.end <= trim.start:
                return app.error("bad_request", "trim.end must be after trim.start.")
            prior = app.replay(ctx, idempotency_key)
            if prior is not None:
                return app.created_view(prior, created=False)
            if video_url and (bad := await app.check_video_url(ctx, video_url)) is not None:
                return bad
            client, err = app.admit(ctx, "create_motion_from_video")
            if err:
                return err
            assert client is not None
            tag = client.tag(app.s.secret)
            params = {"person": person, "trim": trim.model_dump() if trim else None, "fps": fps, "rig": rig, "loop": loop, "quality": quality}
            if video_url:
                try:
                    _syntax_check(video_url, app.s.fetch_allow_hosts)
                except ssrf.FetchError as e:
                    return app.error(e.code, str(e))
                if not app.disk_ok(app.s.max_input_bytes):
                    app.store.metric_add("v2m_rejected_total", 1, reason="disk")
                    return app.error("busy", "The service is busy; retry in 120 s.", retry_after_s=120)
                job, created = app.store.create_job("capture", {**params, "url": video_url}, tag, status="fetch_pending",
                                                    idem_key=idempotency_key)
            else:
                assert upload_id is not None
                try:
                    up_path = app.store.upload_path(upload_id)
                except ValueError:
                    return app.error("bad_upload", "Unknown upload_id.")
                row = app.store.get_upload(upload_id)
                if row is None or row["client"] != tag or row["kind"] != "video":
                    return app.error("bad_upload", "Unknown upload_id (uploads belong to the session that created them).")
                if row["status"] != "complete":
                    return app.error("bad_upload", "That upload has not been completed; PUT the file to upload_url first.")
                # Not claimable until its file is in the inbox.
                job, created = app.store.create_job("capture", params, tag, status="pending_input", idem_key=idempotency_key)
                if created:
                    if not app.store.consume_upload(upload_id, tag):
                        app.store.set_status(job.id, "failed", error_code="bad_upload", error_message="Upload already used or expired.")
                        return app.error("bad_upload", "That upload was already used or has expired.")
                    if not app.adopt_upload(job, up_path, "video"):
                        return app.error("bad_upload", "That upload has expired; create a new upload URL.")
                    job = app.store.get(job.id) or job
            if created:
                app.store.metric_add("v2m_jobs_created_total", 1, kind="capture")
                app.note_job(client, job)
                _log("job_created", job=job.id, kind="capture", client=tag)
            return app.created_view(job, created)

        @mcp.tool(name="get_motion_job", title="Get motion job",
                  annotations=ToolAnnotations(read_only_hint=True, idempotent_hint=True, open_world_hint=False))
        async def get_motion_job(
            ctx: Context,
            job_id: Annotated[str, Field(min_length=8, max_length=64, description="job_id returned by create_motion_from_video, make_loop or retarget_motion.")],
            wait: Annotated[bool, Field(description="Wait on the server (up to 25 s) for the job to finish or change status before answering. Default true; false answers at once.")] = True,
        ) -> CallToolResult:
            """Status of a capture, loop or retarget job. One call waits on the server for up to 25 s and answers as
            soon as the job finishes, so while status is queued or running just call it again right away (no pause
            needed). While running: progress (0 to 1), stage, queue position and estimated seconds left. When done:
            download links (character GLB, animation-only GLB, BVH, quality report), the preview page URL, a
            thumbnail image of key poses and quality warnings in plain language. Links expire after 24 hours."""
            job = app.store.get(job_id)
            if job is None:
                return app.error("not_found", "No such job, or it has expired (results are kept for 24 hours).")
            waited = False
            if wait:
                client = app.client_of(ctx)
                ip = client.ip if client is not None else app.client_ip(getattr(ctx.request_context, "request", None))
                latest, waited = await app.wait_change(job, app.job_wait_s, ip)
                if latest is None:
                    return app.error("not_found", "The job was deleted.")
                job = latest
            return app.job_view(job, waited=waited)

        @mcp.tool(name="retarget_motion", title="Retarget motion to an avatar",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=True))
        async def retarget_motion(
            ctx: Context,
            motion_id: Annotated[str, Field(min_length=8, max_length=64, description="motion_id from a finished capture or loop job, or a sample id from list_sample_motions.")],
            avatar_url: Annotated[str | None, Field(description="https:// link to a humanoid .glb or .vrm (self-contained, up to 64 MB). Mixamo, Unreal, VRoid/VRM, Ready Player Me-style and most humanoid rigs are recognised.")] = None,
            avatar_upload_id: Annotated[str | None, Field(description="Instead of avatar_url: an upload_id from create_upload_url(kind='avatar').")] = None,
            rig: Annotated[Literal["mannequin", "blocky"] | None, Field(description="Instead of an avatar: one of the bundled characters.")] = None,
            root_motion: Annotated[bool, Field(description="Keep the travel through space (true) or animate in place (false). An in-place loop ends where it starts either way: true keeps the steps and sway within the cycle, false holds the hips near the start.")] = True,
            idempotency_key: Annotated[str | None, Field(max_length=100)] = None,
        ) -> CallToolResult:
            """Put a captured motion onto another humanoid character and return that character as an animated GLB.
            The skeleton is mapped automatically (VRM humanoid data, common bone names, or body structure), A-pose and
            T-pose binds both work, and feet are re-planted for the new proportions. Usually finishes within a few
            seconds; if not, call get_motion_job (it waits for the job). A GLB keeps its own animations (the new clip is
            added first); a VRM comes back as a GLB that keeps its VRM data (VRMC_vrm)."""
            given = [x for x in (avatar_url, avatar_upload_id, rig) if x]
            if len(given) != 1:
                return app.error("bad_request", "Give exactly one of avatar_url, avatar_upload_id or rig.")
            prior = app.replay(ctx, idempotency_key)
            if prior is not None:
                return app.job_view(await app.wait_for(prior, 20.0), token=app.delete_token(prior.id))
            problem = app.source_motion(motion_id)
            if problem:
                return app.error("motion_not_found", problem)
            client, err = app.admit(ctx, "retarget_motion")
            if err:
                return err
            assert client is not None
            tag = client.tag(app.s.secret)
            params = {"motion_id": motion_id, "root_motion": root_motion, "rig": rig}
            expiry = app.source_expiry(motion_id)
            if avatar_url:
                try:
                    _syntax_check(avatar_url, app.s.fetch_allow_hosts)
                except ssrf.FetchError as e:
                    return app.error(e.code, str(e))
                job, created = app.store.create_job("retarget", {**params, "url": avatar_url}, tag, status="fetch_pending",
                                                    idem_key=idempotency_key, priority=5, expires_at=expiry)
            elif avatar_upload_id:
                try:
                    up_path = app.store.upload_path(avatar_upload_id)
                except ValueError:
                    return app.error("bad_upload", "Unknown upload_id.")
                row = app.store.get_upload(avatar_upload_id)
                if row is None or row["client"] != tag or row["kind"] != "avatar" or row["status"] != "complete":
                    return app.error("bad_upload", "Unknown or incomplete avatar upload.")
                job, created = app.store.create_job("retarget", params, tag, status="pending_input", idem_key=idempotency_key,
                                                    priority=5, expires_at=expiry)
                if created:
                    if not app.store.consume_upload(avatar_upload_id, tag):
                        app.store.set_status(job.id, "failed", error_code="bad_upload", error_message="Upload already used or expired.")
                        return app.error("bad_upload", "That upload was already used or has expired.")
                    if not app.adopt_upload(job, up_path, "avatar"):
                        return app.error("bad_upload", "That upload has expired; create a new upload URL.")
            else:
                job, created = app.store.create_job("retarget", params, tag, status="queued", idem_key=idempotency_key, priority=5,
                                                    expires_at=expiry)
            if created:
                app.store.metric_add("v2m_jobs_created_total", 1, kind="retarget")
                app.note_job(client, job)
            job = await app.wait_for(job, 20.0)
            return app.job_view(job, token=app.delete_token(job.id))

        @mcp.tool(name="make_loop", title="Make a seamless loop",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=False))
        async def make_loop(
            ctx: Context,
            motion_id: Annotated[str, Field(min_length=8, max_length=64, description="motion_id from a finished capture, or a sample id.")],
            start: Annotated[float | None, Field(ge=0, description="Loop start in seconds. Omit start and end to find the best loop automatically.")] = None,
            end: Annotated[float | None, Field(gt=0, description="Loop end in seconds.")] = None,
            in_place: Annotated[bool, Field(description="Remove travel and turning per cycle (typical game idle/dance loop). false keeps root motion for locomotion.")] = True,
            min_seconds: Annotated[float, Field(ge=0.3, le=20, description="Shortest loop to consider when searching.")] = 0.8,
            rig: Annotated[Literal["mannequin", "blocky"] | None, Field(description="Character for the looped GLB; defaults to the source's.")] = None,
            idempotency_key: Annotated[str | None, Field(max_length=100)] = None,
        ) -> CallToolResult:
            """Make a seamless, game-ready loop from a captured motion: finds the window whose end matches its start
            in pose and velocity (or uses start/end), then blends the seam. Returns a new motion (GLB, animation-only
            GLB, BVH, preview) with the seam error measured. Usually finishes within a few seconds."""
            if (start is None) != (end is None):
                return app.error("bad_request", "Give both start and end, or neither.")
            if start is not None and end is not None and end <= start:
                return app.error("bad_request", "end must be after start.")
            prior = app.replay(ctx, idempotency_key)
            if prior is not None:
                return app.job_view(await app.wait_for(prior, 20.0), token=app.delete_token(prior.id))
            problem = app.source_motion(motion_id)
            if problem:
                return app.error("motion_not_found", problem)
            client, err = app.admit(ctx, "make_loop")
            if err:
                return err
            assert client is not None
            params = {"motion_id": motion_id, "start": start, "end": end, "in_place": in_place, "min_seconds": min_seconds, "rig": rig}
            job, created = app.store.create_job("loop", params, client.tag(app.s.secret), status="queued",
                                                idem_key=idempotency_key, priority=5, expires_at=app.source_expiry(motion_id))
            if created:
                app.store.metric_add("v2m_jobs_created_total", 1, kind="loop")
                app.note_job(client, job)
            job = await app.wait_for(job, 20.0)
            return app.job_view(job, token=app.delete_token(job.id))

        @mcp.tool(name="list_rigs", title="List bundled characters",
                  annotations=ToolAnnotations(read_only_hint=True, idempotent_hint=True, open_world_hint=False))
        async def list_rigs() -> CallToolResult:
            """The bundled humanoid characters motions can be put on (value for the rig parameter), with a link to
            each character's GLB. All are CC0 (free for any use)."""
            rigs = [{"rig": k, **v, "glb_url": f"{app.s.public_url}/static/rigs/{k}.glb"} for k, v in outputs.RIG_INFO.items()]
            return app.ok(f"{len(rigs)} bundled characters.", {"rigs": rigs})

        @mcp.tool(name="list_sample_motions", title="List sample motions",
                  annotations=ToolAnnotations(read_only_hint=True, idempotent_hint=True, open_world_hint=False))
        async def list_sample_motions() -> CallToolResult:
            """Ready-made CC0 motions captured with this service. Each sample id works as motion_id for make_loop and
            retarget_motion, and comes with direct download links and a preview page, so you can show results at once."""
            samples = list_samples(app.s.public_url)
            return app.ok(f"{len(samples)} sample motions.", {"samples": samples})

        @mcp.tool(name="create_upload_url", title="Create an upload URL",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=False))
        async def create_upload_url(
            ctx: Context,
            kind: Annotated[Literal["video", "avatar"], Field(description="video (MP4/MOV/WebM, up to 95 MB by upload; a video_url link allows up to 200 MB) or avatar (GLB/VRM, up to 64 MB).")] = "video",
        ) -> CallToolResult:
            """Get a one-time URL to upload a local file with HTTP PUT (raw bytes as the request body). The URL is valid
            for 15 minutes. Then pass the upload_id to create_motion_from_video (kind=video) or retarget_motion
            (kind=avatar) in the same session."""
            client = app.client_of(ctx)
            if client is None:
                return app.error("invalid_api_key", "The API key is not valid.")
            limit = app.s.max_upload_bytes if kind == "video" else app.s.max_avatar_bytes
            # Uploads take disk: per-client and global caps, and room for the largest file plus a margin.
            ok, retry, scope = app.limiter.allow_upload(client)
            if not ok:
                app.store.metric_add("v2m_rejected_total", 1, reason="upload_rate_limited")
                return app.error("rate_limited", f"Upload limit reached ({scope}); retry in {retry:.0f} s.", retry_after_s=round(retry))
            if app.store.open_uploads() >= app.s.max_open_uploads or not app.disk_ok(limit):
                app.store.metric_add("v2m_rejected_total", 1, reason="busy")
                return app.error("busy", "The service is busy; retry in 60 s.", retry_after_s=60)
            tag = client.tag(app.s.secret)
            uid = app.store.create_upload(tag, kind, app.s.upload_ttl_s)
            exp = int(time.time() + app.s.upload_ttl_s)
            url = signed_url(app.s.public_url, app.s.secret, f"/v1/uploads/{uid}", exp)
            body = {"upload_id": uid, "upload_url": url, "method": "PUT", "expires_at": exp, "max_bytes": limit,
                    "example": f"curl -T my-file '{url}'"}
            return app.ok("PUT the file to upload_url, then use upload_id.", body)

        @mcp.tool(name="cancel_motion_job", title="Cancel a job",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False))
        async def cancel_motion_job(
            ctx: Context,
            job_id: Annotated[str, Field(min_length=8, max_length=64)],
            delete_token: Annotated[str | None, Field(max_length=100, description="The delete_token returned when the job was created; needed when calling from a different session than the one that created it.")] = None,
        ) -> CallToolResult:
            """Cancel a queued or running job. Its input is deleted. Only the caller that created the job (same
            session or API key, or anyone holding its delete_token) can cancel it."""
            job = app.store.get(job_id)
            if job is None:
                return app.error("not_found", "No such job, or it has expired.")
            if not app.may_manage(ctx, job, delete_token):
                return app.error("forbidden", "Only the caller that created this job can cancel it; pass its delete_token.")
            job = app.store.request_cancel(job_id) or job
            return app.job_view(job, with_image=False)

        @mcp.tool(name="delete_motion", title="Delete a motion now",
                  annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False))
        async def delete_motion(
            ctx: Context,
            job_id: Annotated[str, Field(min_length=8, max_length=64)],
            delete_token: Annotated[str | None, Field(max_length=100, description="The delete_token returned when the job was created; needed when calling from a different session than the one that created it.")] = None,
        ) -> CallToolResult:
            """Delete a job's results and preview right away instead of waiting for the 24-hour expiry. Only the
            caller that created the job (same session or API key, or anyone holding its delete_token) can delete it."""
            job = app.store.get(job_id)
            if job is None:
                return app.error("not_found", "No such job, or it has already been deleted.")
            if not app.may_manage(ctx, job, delete_token):
                return app.error("forbidden", "Only the caller that created this job can delete it; pass its delete_token.")
            app.store.request_cancel(job_id)
            # A running job's worker loses its lease with the record and stops at its next heartbeat; anything it
            # writes afterwards is an orphan directory, which the retention sweep removes.
            await asyncio.to_thread(app.store.delete_job, job_id)
            return app.ok("Deleted.", {"job_id": job_id, "deleted": True})

        # Docstrings are indented; directories show the first ~300 characters, so collapse whitespace.
        for tool in mcp._tool_manager.list_tools():
            tool.description = " ".join(tool.description.split())
        return mcp

    # ------------------------------------------------------------------ background
    async def fetcher(self, slot: int) -> None:
        worker_id = f"{socket.gethostname()}-api-fetch-{slot}"
        while True:
            job = None
            try:
                if not self.disk_ok(self.s.max_input_bytes):  # leave downloads waiting until the worker frees space
                    await asyncio.sleep(10.0)
                    continue
                job = await asyncio.to_thread(self.store.claim, worker_id, 60.0, ("fetch_pending",))
                if job is None:
                    await asyncio.sleep(1.0)
                    continue
                await self.fetch_one(job, worker_id)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # one bad job must never stop the fetcher
                _log("fetcher_error", job=job.id if job else None, error=type(e).__name__)
                if job is not None:
                    with contextlib.suppress(Exception):
                        self.store.set_status(job.id, "failed", error_code="internal", error_message="The download failed.")
                        self.store.delete_inputs(job.id)
                await asyncio.sleep(1.0)

    async def fetch_one(self, job: Job, worker_id: str) -> None:
        is_video = job.kind == "capture"
        dest = self.store.inbox_path(job.id, "video" if is_video else "avatar")
        url = job.params.get("url", "")
        t0 = time.time()
        download = asyncio.create_task(ssrf.fetch_to_file(
            url, dest, max_bytes=self.s.max_input_bytes if is_video else self.s.max_avatar_bytes,
            sniff=ssrf.sniff_video if is_video else _sniff_avatar, max_redirects=self.s.max_redirects,
            total_timeout=self.s.fetch_total_timeout_s, allow_hosts=self.s.fetch_allow_hosts))

        async def beat() -> None:
            """Renew the lease; when the job is cancelled (or taken away), stop the download itself."""
            while not download.done():
                await asyncio.sleep(5)
                if not await asyncio.to_thread(self.store.heartbeat, job.id, worker_id, 60.0, 0.0, "downloading"):
                    download.cancel()
                    return

        hb = asyncio.create_task(beat())
        # the URL itself is not kept once the download has ended, whatever the outcome
        params = {k: v for k, v in job.params.items() if k != "url"}
        try:
            await download
        except ssrf.FetchError as e:
            self.store.metric_add("v2m_fetch_failures_total", 1, code=e.code)
            if not (e.retryable and self.store.retry_later(job, e.code, str(e))):
                # Terminal: forget the URL as well as any partial input.
                self.store.set_status(job.id, "failed", error_code=e.code, error_message=str(e), params=params)
                self.store.delete_inputs(job.id)
            _log("fetch_failed", job=job.id, code=e.code, seconds=round(time.time() - t0, 2))
            return
        except asyncio.CancelledError:
            if not download.cancelled() or asyncio.current_task().cancelling():  # type: ignore[union-attr]
                raise  # the service is shutting down: the lease expires and the job is retried
            self.store.set_status(job.id, "cancelled", error_code="cancelled", error_message="Cancelled during download.",
                                  params=params)
            self.store.delete_inputs(job.id)
            return
        finally:
            hb.cancel()
        if self.store.finish_fetch(job.id, params):
            _log("fetched", job=job.id, seconds=round(time.time() - t0, 2))
        else:  # cancelled while the last bytes arrived
            self.store.delete_inputs(job.id)

    async def janitor(self) -> None:
        while True:
            try:
                await asyncio.to_thread(self.store.recover_expired_leases)
                await asyncio.to_thread(self.store.sweep)
                self.limiter.win.prune()
                for ip in list(self.ip_jobs):  # forget IPs whose jobs have all ended
                    await asyncio.to_thread(self.active_from_ip, ip)
            except Exception as e:  # keep running
                _log("janitor_error", error=type(e).__name__)
            await asyncio.sleep(60)

    # ------------------------------------------------------------------ HTTP routes
    async def health(self, request: Request) -> Response:
        return JSONResponse({"ok": True, "version": __version__, "uptime_s": round(time.time() - self.started)})

    async def ready(self, request: Request) -> Response:
        problems = []
        try:
            self.store.counts()
        except Exception:
            problems.append("database")
        if any(t.done() for t in self.tasks):
            problems.append("fetcher")
        alive = os.path.join(self.s.data_dir, "worker.alive")
        if not os.path.exists(alive) or time.time() - os.path.getmtime(alive) > 120:
            problems.append("worker")
        st = os.statvfs(self.s.data_dir)
        if st.f_bavail * st.f_frsize < 1 << 30:
            problems.append("disk")
        return JSONResponse({"ready": not problems, "problems": problems}, status_code=200 if not problems else 503)

    async def metrics(self, request: Request) -> Response:
        # Counts only, but still not for the internet: served to the container itself (docker exec)
        # unless V2M_METRICS_PUBLIC=1. The TCP peer is used, never a forwarded header.
        peer = request.client.host if request.client else ""
        if peer not in ("127.0.0.1", "::1") and os.environ.get("V2M_METRICS_PUBLIC") != "1":
            return PlainTextResponse("not found", status_code=404)
        lines = []
        seen = set()
        for name, labels, value in self.store.metrics():
            if name not in seen:
                kind = "counter"
                lines.append(f"# TYPE {name} {kind}")
                seen.add(name)
            lab = ",".join(f'{k}="{v}"' for k, v in sorted(labels.items()))
            lines.append(f"{name}{{{lab}}} {value:g}" if lab else f"{name} {value:g}")
        counts = self.store.counts()
        lines.append("# TYPE v2m_jobs gauge")
        for st in ("pending_input", "fetch_pending", "fetching", "queued", "running", "done", "failed", "cancelled"):
            lines.append(f'v2m_jobs{{status="{st}"}} {counts.get(st, 0)}')
        lines.append("# TYPE v2m_queue_cap gauge")
        lines.append(f"v2m_queue_cap {self.s.queue_cap}")
        return PlainTextResponse("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4")

    async def file(self, request: Request) -> Response:
        job_id, name = request.path_params["job"], request.path_params["name"]
        if name not in DOWNLOAD_NAMES:
            return PlainTextResponse("not found", status_code=404)
        if not verify(self.s.secret, f"/v1/files/{job_id}/{name}", request.query_params.get("exp"), request.query_params.get("sig")):
            return PlainTextResponse("link expired or invalid", status_code=403)
        job = self.store.get(job_id)
        try:
            path = os.path.join(self.store.job_dir(job_id), name)
        except ValueError:
            return PlainTextResponse("not found", status_code=404)
        if job is None or not os.path.exists(path):
            return PlainTextResponse("not found or expired", status_code=404)
        headers = {"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"}
        if name not in ("preview.webm", "manifest.json", "thumbnail.png"):
            stem = {"character.glb": "character", "animation.glb": "animation", "avatar.glb": "avatar",
                    "motion.bvh": "motion", "report.json": "report", "loop.glb": "loop",
                    "loop_animation.glb": "loop-animation", "loop.bvh": "loop"}[name]
            headers["Content-Disposition"] = f'attachment; filename="three-ws-{stem}-{job_id[4:12]}{os.path.splitext(name)[1]}"'
        return FileResponse(path, media_type=DOWNLOAD_NAMES[name], headers=headers)

    async def sample_file(self, request: Request) -> Response:
        sid, name = request.path_params["sample"], request.path_params["name"]
        if name not in DOWNLOAD_NAMES or not sid.startswith("sample_"):
            return PlainTextResponse("not found", status_code=404)
        path = os.path.join(sample_dir(sid), name)
        if not os.path.exists(path):
            return PlainTextResponse("not found", status_code=404)
        return FileResponse(path, media_type=DOWNLOAD_NAMES[name], headers={"Cache-Control": "public, max-age=86400"})

    async def upload(self, request: Request) -> Response:
        uid = request.path_params["upload"]
        if not verify(self.s.secret, f"/v1/uploads/{uid}", request.query_params.get("exp"), request.query_params.get("sig")):
            return PlainTextResponse("upload link expired or invalid", status_code=403)
        row = self.store.get_upload(uid)
        if row is None or row["status"] != "open" or row["expires_at"] < time.time():
            return PlainTextResponse("upload is closed", status_code=409)
        limit = self.s.max_upload_bytes if row["kind"] == "video" else self.s.max_avatar_bytes
        clen = request.headers.get("content-length")
        if clen and clen.isdigit() and int(clen) > limit:
            return PlainTextResponse(f"file larger than {limit // (1 << 20)} MB", status_code=413)
        if not self.store.begin_upload(uid):  # one PUT per upload link
            return PlainTextResponse("upload is closed", status_code=409)
        path = self.store.upload_path(uid)
        size, head = 0, b""
        sniff = ssrf.sniff_video if row["kind"] == "video" else _sniff_avatar
        problem = None
        try:
            with open(path + ".part", "wb") as f:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > limit:
                        problem = "too_large"
                        break
                    if len(head) < 64:
                        head += chunk[: 64 - len(head)]
                    f.write(chunk)
            if problem is None and (size < 16 or not sniff(head)):
                problem = "unsupported"
            if problem is None:
                os.replace(path + ".part", path)
        except Exception:  # client went away (ClientDisconnect), disk full, ...
            problem = "interrupted"
        if problem is not None:
            with contextlib.suppress(FileNotFoundError):
                os.remove(path + ".part")
            self.store.mark_upload(uid, "failed")
            if problem == "too_large":
                return PlainTextResponse(f"file larger than {limit // (1 << 20)} MB", status_code=413)
            if problem == "interrupted":
                return PlainTextResponse("upload interrupted; create a new upload URL", status_code=400)
            return PlainTextResponse("not a supported file (MP4/MOV/WebM video, or GLB/VRM avatar)", status_code=415)
        if not self.store.mark_upload(uid, "complete", size, use_within_s=self.s.upload_ttl_s):
            with contextlib.suppress(FileNotFoundError):
                os.remove(path)
            return PlainTextResponse("upload is closed", status_code=409)
        return JSONResponse({"upload_id": uid, "bytes": size, "status": "complete"})

    async def preview(self, request: Request) -> Response:
        job_id = request.path_params["job"]
        if job_id.startswith("sample_"):
            d = sample_dir(job_id)
            if not os.path.isdir(d):
                return PlainTextResponse("not found", status_code=404)
            manifest = read_json(os.path.join(d, "manifest.json"))
            urls = {n: f"/samples/{job_id}/{n}" for n in manifest["files"]}
            return self._preview_page(job_id, manifest, urls, request.headers.get("sec-gpc") == "1")
        if not verify(self.s.secret, f"/m/{job_id}", request.query_params.get("exp"), request.query_params.get("sig")):
            return HTMLResponse(_message_page("This preview link has expired or is not valid."), status_code=403)
        job = self.store.get(job_id)
        if job is None:
            return HTMLResponse(_message_page("This motion has expired (results are kept for 24 hours) or was deleted."), status_code=404)
        if job.status != "done":
            msg = {"failed": f"This job failed: {job.error_message}", "cancelled": "This job was cancelled."}.get(
                job.status, f"Still working ({job.stage or job.status}, {job.progress:.0%}). This page refreshes itself.")
            refresh = job.status not in ("failed", "cancelled")
            return HTMLResponse(_message_page(msg, refresh=refresh), status_code=200)
        manifest = read_json(os.path.join(self.store.job_dir(job_id), "manifest.json"))
        urls = {n: self.url(job, n) for n in manifest["files"]}
        return self._preview_page(job_id, manifest, urls, request.headers.get("sec-gpc") == "1")

    def _preview_page(self, job_id: str, manifest: dict, urls: dict, gpc: bool = False) -> Response:
        with open(os.path.join(STATIC, "preview.html")) as f:
            html = f.read()
        cfg = json.dumps({"id": job_id, "manifest": manifest, "urls": urls}).replace("</", "<\\/")
        html = html.replace("/*__CONFIG__*/null", cfg)
        html = html.replace("<!--GPC-->", _GPC_NOTICE if gpc else "")
        csp = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
               "connect-src 'self' blob: data:; worker-src 'self' blob:; font-src 'self'; base-uri 'none'; form-action 'none'; "
               "frame-ancestors 'self'")
        return HTMLResponse(html, headers={"Content-Security-Policy": csp, "Referrer-Policy": "no-referrer",
                                           "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})

    async def index(self, request: Request) -> Response:
        with open(os.path.join(STATIC, "index.html")) as f:
            html = f.read().replace("{{MCP_URL}}", f"{self.s.public_url}/mcp").replace("{{PUBLIC_URL}}", self.s.public_url)
        html = html.replace("<!--GPC-->", _GPC_NOTICE if request.headers.get("sec-gpc") == "1" else "")
        return HTMLResponse(html, headers={"Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; "
                                                                      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                                           "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})

    async def gpc(self, request: Request) -> Response:
        return JSONResponse({"gpc": True, "lastUpdate": "2026-12-18"})

    async def robots(self, request: Request) -> Response:
        return PlainTextResponse("User-agent: *\nDisallow: /m/\nDisallow: /v1/\n")

    def asgi(self) -> Starlette:
        hosts = [h.strip() for h in os.environ.get("V2M_ALLOWED_HOSTS", "").split(",") if h.strip()]
        security = TransportSecuritySettings(enable_dns_rebinding_protection=bool(hosts), allowed_hosts=hosts,
                                             allowed_origins=[f"https://{h}" for h in hosts])
        mcp_app = self.mcp.streamable_http_app(streamable_http_path="/mcp", transport_security=security,
                                               max_sessions=self.s.max_sessions, session_idle_timeout=self.s.session_idle_s)
        app = self

        @contextlib.asynccontextmanager
        async def lifespan(_: Starlette):
            app.tasks = [asyncio.create_task(app.fetcher(i)) for i in range(2)] + [asyncio.create_task(app.janitor())]
            async with mcp_app.router.lifespan_context(mcp_app):
                _log("api_ready", version=__version__)
                yield
            for t in app.tasks:
                t.cancel()

        routes = [
            Route("/", self.index),
            Route("/health", self.health),
            Route("/ready", self.ready),
            Route("/metrics", self.metrics),
            Route("/robots.txt", self.robots),
            Route("/.well-known/gpc.json", self.gpc),
            Route("/m/{job}", self.preview),
            Route("/v1/files/{job}/{name}", self.file),
            Route("/v1/uploads/{upload}", self.upload, methods=["PUT"]),
            Route("/samples/{sample}/{name}", self.sample_file),
            Mount("/static", app=StaticFiles(directory=STATIC), name="static"),
            Mount("/", app=SessionGate(mcp_app, self)),  # type: ignore[arg-type]
        ]
        return Starlette(routes=routes, lifespan=lifespan)


def _syntax_check(url: str, allow_hosts: frozenset[str]) -> None:
    """Cheap checks at call time (scheme, host, port, credentials); the full vetting happens at download."""
    from urllib.parse import urlsplit

    try:
        u = urlsplit(url)
        port = u.port
    except ValueError as e:
        raise ssrf.FetchError("bad_url", "The URL could not be parsed.") from e
    host = (u.hostname or "").lower()
    allowed = f"{host}:{port or (443 if u.scheme == 'https' else 80)}" in allow_hosts
    if len(url) > 2048:
        raise ssrf.FetchError("bad_url", "The URL is too long.")
    if u.scheme != "https" and not allowed:
        raise ssrf.FetchError("bad_url", "Only https:// links are accepted.")
    if not host or u.username or u.password:
        raise ssrf.FetchError("bad_url", "The URL needs a host name and no user name or password.")
    if port not in (None, 443) and not allowed:
        raise ssrf.FetchError("bad_url", "Only the default https port (443) is allowed.")
    if ssrf.is_public_ip(host) is False and _looks_like_ip(host) and not allowed:
        raise ssrf.FetchError("blocked_address", "That address is not reachable from this service (private or reserved network).")


def _ip_bucket(ip: str) -> str:
    """The unit rate limits count: an IPv4 address, or an IPv6 /64 (one household or server gets a whole /64)."""
    import ipaddress

    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return str(addr.ipv4_mapped)
        return str(ipaddress.ip_network(f"{addr}/64", strict=False))
    return str(addr)


def _looks_like_ip(host: str) -> bool:
    import ipaddress

    try:
        ipaddress.ip_address(host.strip("[]"))
        return True
    except ValueError:
        return False


_GPC_NOTICE = '<p class="small" role="status">Opt-out preference signal honored.</p>'


def _sniff_avatar(head: bytes) -> bool:
    return ssrf.sniff_glb(head)


def _label(name: str) -> str:
    return {"character.glb": "character_glb", "animation.glb": "animation_only_glb", "avatar.glb": "avatar_glb",
            "motion.bvh": "bvh", "report.json": "quality_report", "thumbnail.png": "thumbnail",
            "preview.webm": "preview_video", "loop.glb": "loop_character_glb", "loop_animation.glb": "loop_animation_glb",
            "loop.bvh": "loop_bvh"}.get(name, name)


def _hint(code: str | None) -> str:
    return {
        "no_person": "Use a clip where one person's whole body is clearly visible.",
        "not_tracked": "Use a steadier clip with the whole body in frame and good light.",
        "too_large": "Use a smaller file: up to 200 MB by link, 95 MB by upload (trim or re-encode it).",
        "unsupported_format": "Link directly to an MP4, MOV or WebM file, not a web page (YouTube and similar pages do "
                              "not work). For a video you have on disk, upload it with create_upload_url.",
        "unsupported_codec": "Re-encode the video as H.264 MP4.",
        "blocked_address": "Use a public https link.",
        "bad_url": "Use a public https:// link on the default port.",
        "upstream_refused": "Check that the link opens without signing in.",
        "timeout": "The file host was too slow; try again or upload the file with create_upload_url.",
        "bad_avatar": "Use a self-contained humanoid .glb or .vrm (skinned skeleton with arms, legs and head).",
    }.get(code or "", "Try again, or try a different clip.")


def _message_page(text: str, refresh: bool = False) -> str:
    import html as h

    meta = '<meta http-equiv="refresh" content="10">' if refresh else ""
    return (f"<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            f"{meta}<title>three.ws Video to Motion</title><link rel=stylesheet href='/static/preview.css'></head>"
            f"<body><main class=message><h1>three.ws Video to Motion</h1><p>{h.escape(text)}</p></main></body></html>")


log = logging.getLogger("v2m.service")

# Bodies the gate reads to find an initialize; a larger body is counted as one (MCP messages here are small).
_GATE_BODY_MAX = 256 * 1024


def _initialize_of(body: bytes) -> dict | None:
    """The initialize message in a JSON-RPC body (single or batch), {} for an unreadable body that may be one, else
    None. Only initialize opens a session; anything else without a session id is refused by the MCP app for free."""
    if len(body) > _GATE_BODY_MAX:
        return {}
    try:
        msg = json.loads(body)
    except ValueError:
        return None
    for m in msg if isinstance(msg, list) else [msg]:
        if isinstance(m, dict) and m.get("method") == "initialize":
            return m
    return None


class SessionGate:
    """In front of the MCP app: new sessions (initialize requests without an Mcp-Session-Id) are limited per IP, so
    nobody can use up the server's session slots. Requests within a session, and session-less requests that open no
    session, pass straight through with their body intact."""

    def __init__(self, inner: Any, app: App):
        self.inner = inner
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] == "http" and scope.get("method") == "POST" and scope.get("path", "").rstrip("/") == "/mcp":
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
            if "mcp-session-id" not in headers:
                body, more = b"", True
                while more:
                    event = await receive()
                    if event["type"] != "http.request":
                        break
                    body += event.get("body", b"")
                    more = event.get("more_body", False)
                    if len(body) > _GATE_BODY_MAX:
                        break
                replayed = False

                async def replay() -> dict:
                    nonlocal replayed
                    if not replayed:
                        replayed = True
                        return {"type": "http.request", "body": body, "more_body": more}
                    return await receive()

                init = _initialize_of(body)
                if init is not None:
                    ip = self.app.client_ip(Request(scope))
                    ok, retry = self.app.limiter.win.check(f"sess:{ip}", self.app.s.sessions_per_ip_per_min, 60.0)
                    if not ok:
                        self.app.store.metric_add("v2m_rejected_total", 1, reason="sessions")
                        info = (init.get("params") or {}).get("clientInfo") or {}
                        log.warning("new_session_refused client=%s/%s ua=%s retry_s=%.0f",
                                    str(info.get("name", "?"))[:60], str(info.get("version", "?"))[:20],
                                    headers.get("user-agent", "-")[:120], retry)
                        resp = JSONResponse({"jsonrpc": "2.0", "id": init.get("id"), "error": {
                            "code": -32000, "message": f"Too many new sessions from your network; retry in {retry:.0f} s."}},
                            status_code=429, headers={"Retry-After": str(int(retry) + 1)})
                        await resp(scope, replay, send)
                        return
                await self.inner(scope, replay, send)
                return
        await self.inner(scope, receive, send)


def create_app() -> Starlette:
    return App().asgi()
