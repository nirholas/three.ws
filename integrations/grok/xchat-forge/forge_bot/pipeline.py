"""The job pipeline and its workers.

forge:   reference image (Grok Imagine) -> mesh (image-to-3D backend) -> turntable + still (OSMesa)
         -> deliver (image + video message, GLB file, suggested post)
animate: Grok Imagine image-to-video from the reference image
print:   GLB -> watertight STL on a base -> deliver

Each stage stores its output path in the job checkpoint before moving on. After a crash the
job's lease expires, another worker claims it, and it resumes at the first unfinished stage:
nothing already paid for is generated twice, and `sent` keeps track of delivered parts so a
retry never re-sends a message.
"""

from __future__ import annotations

import logging
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Callable

from forge_bot import copy, media, styles
from forge_bot.budget import Budget
from forge_bot.http import HttpError, NetworkError
from forge_bot.log import event
from forge_bot.render.printable import make_printable
from forge_bot.render.quality import mesh_quality
from forge_bot.render.turntable import Renderer, RenderError
from forge_bot.render.upright import upright_glb
from forge_bot.store import Store
from forge_bot.three_d.base import BackendDisabled, BackendError, ImageTo3D
from forge_bot.xai import Blocked, Xai, XaiError
from forge_bot.xchat.api import RateLimited, SendProblem
from forge_bot.xchat.transport import Media, Outbound

logger = logging.getLogger("forge.pipeline")

RETRY_DELAYS = (20.0, 90.0, 300.0)


class Cancelled(Exception):
    """The job was cancelled (cancel, stop or /delete) while it ran: stop before the next write or send."""


class Retry(Exception):
    def __init__(self, reason: str, delay: float | None = None) -> None:
        self.reason = reason
        self.delay = delay
        super().__init__(reason)


class Pipeline:
    def __init__(
        self,
        settings,
        store: Store,
        sender,
        xai: Xai,
        backend: ImageTo3D,
        renderer: Renderer,
        budget: Budget,
        *,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.s = settings
        self.store = store
        self.out = sender
        self.xai = xai
        self.backend = backend
        self.renderer = renderer
        self.budget = budget
        self.clock = clock

    # -- helpers ----------------------------------------------------------------------------

    def _dir(self, user_id: str) -> Path:
        return media.private_dir(self.s.tmp_dir, user_id)

    @property
    def lease_s(self) -> float:
        """Longer than any single stage (each waits at most JOB_TIMEOUT_S plus a download),
        so a slow stage is never mistaken for a crashed worker and run twice."""
        return 2 * self.s.job_timeout_s + 300

    def _alive(self, job) -> None:
        if self.store.job_status(job["id"]) != "running":
            raise Cancelled(job["id"])

    def _save(self, job, cp, key: str, data: bytes, suffix: str) -> str:
        self._alive(job)
        path = media.write_private(self._dir(job["user_id"]), data, suffix)
        cp[key] = path
        cp.setdefault("paths", []).append(path)
        self.store.checkpoint(job["id"], cp, lease_s=self.lease_s)
        return path

    def _send_once(self, job, cp, part: str, out: Outbound) -> bool:
        sent = cp.setdefault("sent", [])
        if part in sent:
            return True
        self._alive(job)
        self.out.send(job["conversation_id"], out)
        sent.append(part)
        self.store.checkpoint(job["id"], cp)
        return True

    def _link(self, user_id: str, path: str, kind: str, title: str) -> str:
        token = secrets.token_urlsafe(24)
        self.store.add_link(token, user_id, {"path": path, "kind": kind, "title": title}, self.s.link_ttl_min * 60)
        return f"{self.s.public_base_url}/m/{token}"

    @staticmethod
    def _slug(title: str) -> str:
        slug = "".join(c if c.isalnum() else "-" for c in title.lower()).strip("-")
        return (slug[:40] or "model").replace("--", "-")

    # -- forge ------------------------------------------------------------------------------

    def forge(self, job: dict[str, Any]) -> None:
        p, cp = job["payload"], job["checkpoint"]
        style = styles.BY_ID[p["style"]]
        started = self.clock()
        cp.setdefault("paths", [])

        if not cp.get("reference_path") or not Path(cp["reference_path"]).exists():
            if p["source"] == "photo":
                if not p.get("image_path") or not Path(p["image_path"]).exists():
                    raise Retry("source_missing", delay=-1)
                prompt = styles.photo_prompt(style, bool(p.get("person")))
                ref, cost = self.xai.image(prompt, reference=media.read(p["image_path"]))
            else:
                ref, cost = self.xai.image(styles.text_prompt(style, p["prompt"]))
            self.budget.record(job["id"], "xai", "imagine_image", cost.usd, cost.actual)
            # Imagine bytes are stored as returned (provenance metadata kept).
            self._save(job, cp, "reference_path", ref, ".jpg" if ref[:3] == b"\xff\xd8\xff" else ".png")
            cp["t_reference"] = round(self.clock() - started, 1)

        if not cp.get("glb_path") or not Path(cp["glb_path"]).exists():
            t0 = self.clock()
            def submitted(handle: dict[str, Any]) -> None:
                # Charged now: record it and remember the task, so a retry polls instead of paying again.
                self._alive(job)
                cp["mesh_task"] = handle
                cp["mesh_charged"] = self.s.price_3d_usd
                self.budget.record(job["id"], self.backend.name, "image_to_3d", self.s.price_3d_usd, False)
                self.store.checkpoint(job["id"], cp, lease_s=self.lease_s)

            try:
                result = self.backend.generate(media.read(cp["reference_path"]), resume=cp.get("mesh_task"),
                                               on_submit=submitted, **self._subject(job))
            except BackendDisabled:
                cp["mesh_failed"] = True
                result = None
            except BackendError as err:
                if not err.retryable:
                    cp.pop("mesh_task", None)  # a dead task is not resumed
                raise
            if result is not None:
                if self.store.job_status(job["id"]) != "running" and result.meta.get("creation_id"):
                    # Cancelled or deleted while three.ws was making it: the model must not stay there.
                    try:
                        self.backend.delete_creation(self._subject(job)["subject"], result.meta["creation_id"])  # type: ignore[attr-defined]
                    except Exception as err:  # noqa: BLE001 - the job is cancelled either way
                        event(logger, "remote_cleanup_failed", logging.WARNING, error=type(err).__name__)
                charged = cp.get("mesh_charged")
                if charged is None:
                    self.budget.record(job["id"], result.backend, "image_to_3d", result.usd, result.actual_cost)
                elif result.actual_cost and abs(result.usd - charged) > 1e-9:
                    self.budget.record(job["id"], result.backend, "image_to_3d adjustment", result.usd - charged, True)
                self._save(job, cp, "glb_path", _stood_up(result.glb), ".glb")
                cp["t_mesh"] = round(self.clock() - t0, 1)

        if cp.get("glb_path") and "mesh_ok" not in cp:
            q = mesh_quality(media.read(cp["glb_path"]))
            cp["mesh_ok"] = q.ok
            if not q.ok:
                # In pieces or nearly empty (thin wire, stems): the design image is the honest result.
                event(logger, "mesh_rejected", logging.WARNING, faces=q.faces, parts=q.parts,
                      largest_share=q.largest_share)
                cp["mesh_failed"] = True
                cp["mesh_broken"] = True
                creation_id = (cp.get("mesh_task") or {}).get("creation_id")
                if self.backend.name == "threews" and creation_id:
                    try:  # a model we won't deliver must not wait on three.ws to be claimed
                        self.backend.delete_creation(self._subject(job)["subject"], creation_id)  # type: ignore[attr-defined]
                    except Exception as err:  # noqa: BLE001 - the person still gets the design image
                        event(logger, "remote_cleanup_failed", logging.WARNING, error=type(err).__name__)
            self.store.checkpoint(job["id"], cp, lease_s=self.lease_s)

        if cp.get("mesh_failed"):
            self._deliver_reference_only(job, cp)
            return

        if not cp.get("video_path") and not cp.get("render_failed"):
            t0 = self.clock()
            try:
                tt = self.renderer.turntable(media.read(cp["glb_path"]))
                cp["video_meta"] = [tt.width, tt.height, tt.duration_ms]
                cp["still_size"] = list(tt.still_size)
                self._save(job, cp, "still_path", tt.still, ".jpg")
                self._save(job, cp, "video_path", tt.video, ".mp4")  # checkpoints meta too
            except RenderError:
                logger.warning("render_failed", exc_info=True)
                cp["render_failed"] = True
                self.store.checkpoint(job["id"], cp)
            cp["t_render"] = round(self.clock() - t0, 1)

        self._deliver_forge(job, cp, p)
        total = self.clock() - job["created_at"]
        self.store.bump("seconds:forge", total)
        self.store.bump("count:forge")
        event(logger, "forge_done", job=job["id"], total_s=round(total, 1), reference_s=cp.get("t_reference"),
              mesh_s=cp.get("t_mesh"), render_s=cp.get("t_render"), usd=round(self.store.job_spend(job["id"]), 4))

    def _subject(self, job) -> dict[str, str]:
        """The person a model is for, for a backend that attributes models (three.ws)."""
        if self.backend.name != "threews":
            return {}
        from forge_bot.three_d.threews import subject_of

        return {"subject": subject_of(job["user_id"])}

    def _deliver_forge(self, job, cp, p) -> None:
        title = p.get("title") or ""
        user_id = job["user_id"]
        glb = media.read(cp["glb_path"])
        ctas = None
        if self.s.links_enabled:
            ctas = [{"label": copy.LINK_LABEL, "url": self._link(user_id, cp["glb_path"], "glb", title)}]
        # Follow-ups need the kept source and model: no window, no buttons.
        buttons = None
        if self.s.followup_window_min > 0:
            buttons = {"request": {"options": {"id": f"next-{job['id'][:12]}", "options": [
                o for o in (
                    {"id": "print", "label": "Print (STL)"} if self.s.print_enabled and self.s.file_delivery else None,
                    {"id": "animate", "label": "Animate"},
                    {"id": "restyle", "label": "Another style"},
                ) if o
            ]}}}
        done = copy.DONE.format(title=f": {title}" if title else "")
        if cp.get("render_failed"):
            ref = media.read(cp["reference_path"])
            w, h = media.image_size(ref)
            self._send_once(job, cp, "main", Outbound(text=f"{done}\n{copy.VIDEO_FAILED}",
                                                      media=[Media("image", ref, "design.jpg", w, h)],
                                                      quick_reply=buttons, ctas=ctas))
        else:
            vw, vh, vms = cp["video_meta"]
            sw, sh = cp["still_size"]
            self._send_once(job, cp, "main", Outbound(
                text=done,
                media=[Media("image", media.read(cp["still_path"]), "model.jpg", sw, sh),
                       Media("video", media.read(cp["video_path"]), "turntable.mp4", vw, vh, vms)],
                quick_reply=buttons, ctas=ctas,
            ))
        if self.s.files_in_chat:
            try:
                self._send_once(job, cp, "glb", Outbound(
                    text=copy.FILE_CAPTION, media=[Media("file", glb, f"{self._slug(title)}.glb")]))
            except HttpError as err:
                # X may refuse generic files for some clients; the viewer link (if any) still works.
                event(logger, "file_send_refused", logging.WARNING, status=err.status)
                cp.setdefault("sent", []).append("glb")
                if not self.s.links_enabled:
                    self._send_once(job, cp, "nofile", Outbound(text=copy.NO_FILES))
        self._send_once(job, cp, "post", Outbound(text=copy.suggested_post(title, p["source"])))
        if self.backend.name == "threews":
            from forge_bot.three_d.threews import CLAIM_URL

            self._send_once(job, cp, "claim", Outbound(text=copy.THREEWS_KEPT,
                                                       ctas=[{"label": copy.THREEWS_CLAIM_LABEL, "url": CLAIM_URL}]))
        self._keep_for_followups(job, cp, p)

    def _deliver_reference_only(self, job, cp) -> None:
        ref = media.read(cp["reference_path"])
        w, h = media.image_size(ref)
        text = copy.MESH_BROKEN if cp.get("mesh_broken") else copy.MESH_FAILED
        self._send_once(job, cp, "main", Outbound(text=text, media=[Media("image", ref, "design.jpg", w, h)]))
        if job.get("counted"):
            self.budget.refund(job["user_id"])
        self.store.finish(job["id"], "failed", "mesh_failed")
        self._release_files(job)
        self.store.bump("forge:mesh_broken" if cp.get("mesh_broken") else "forge:mesh_failed")

    def _release_files(self, job) -> None:
        """Unlink a finished job's files unless another live row (follow-up assets, links) still uses them."""
        cp = job.get("checkpoint") or {}
        own = {x for x in cp.get("paths", []) + job["payload"].get("paths", []) if x}
        live = self.store.live_paths()
        media.unlink_all(sorted(own - live))

    def _keep_for_followups(self, job, cp, p) -> None:
        delivered_only = [cp.get("video_path"), cp.get("still_path")]
        media.unlink_all(delivered_only)
        keep = [x for x in (p.get("image_path") if p["source"] == "photo" else None,
                            cp.get("reference_path"), cp.get("glb_path")) if x]
        self._alive(job)
        if self.s.followup_window_min <= 0:
            # Nothing kept for follow-ups. A viewer link (if any) keeps only its own file alive.
            live = self.store.live_paths()
            media.unlink_all([x for x in keep if x not in live])
            return
        ttl = self.s.followup_window_min * 60  # exactly the window /privacy states
        assets = {
            "source": p["source"],
            "source_path": p.get("image_path") if p["source"] == "photo" else None,
            "prompt": p.get("prompt", ""),
            "person": p.get("person", False),
            "thin": p.get("thin", False),
            "title": p.get("title", ""),
            "style": p["style"],
            "reference_path": cp.get("reference_path"),
            "glb_path": cp.get("glb_path"),
            "paths": keep,
        }
        stale = self.store.set_assets(job["user_id"], assets, ttl)
        live = self.store.live_paths()
        media.unlink_all([x for x in stale if x not in live])

    # -- animate ----------------------------------------------------------------------------

    def animate(self, job: dict[str, Any]) -> None:
        p, cp = job["payload"], job["checkpoint"]
        if not cp.get("video_path"):
            if not p.get("reference_path") or not Path(p["reference_path"]).exists():
                raise Retry("source_missing", delay=-1)
            estimate = self.s.price_video_second_usd * self.s.video_seconds

            def submitted(request_id: str) -> None:
                # Charged at submit (xAI bills blocked requests too): record and remember it.
                self._alive(job)
                cp["video_request"] = request_id
                cp["video_charged"] = estimate
                self.budget.record(job["id"], "xai", "imagine_video", estimate, False)
                self.store.checkpoint(job["id"], cp, lease_s=self.lease_s)

            video, cost = self.xai.video(styles.animate_prompt(p.get("action", "")), media.read(p["reference_path"]),
                                         self.s.video_seconds, timeout_s=self.s.job_timeout_s,
                                         resume_request_id=cp.get("video_request", ""), on_submit=submitted)
            charged = cp.get("video_charged")
            if charged is None:
                self.budget.record(job["id"], "xai", "imagine_video", cost.usd, cost.actual)
            elif cost.actual and abs(cost.usd - charged) > 1e-9:
                self.budget.record(job["id"], "xai", "imagine_video adjustment", cost.usd - charged, True)
            self._save(job, cp, "video_path", media.loop_clip(video, self.s.tmp_dir), ".mp4")
        info = media.video_info(cp["video_path"])
        if info:
            w, h, ms = info
        else:
            w, h = media.image_size(media.read(p["reference_path"])) if Path(p["reference_path"]).exists() else (720, 720)
            ms = self.s.video_seconds * 1000
        self._send_once(job, cp, "main", Outbound(
            text=copy.ANIMATED,
            media=[Media("video", media.read(cp["video_path"]), "animated.mp4", w, h, ms)],
        ))
        media.unlink_all([cp["video_path"]])
        self.store.bump("count:animate")

    # -- print ------------------------------------------------------------------------------

    def print_(self, job: dict[str, Any]) -> None:
        p, cp = job["payload"], job["checkpoint"]
        if not p.get("glb_path") or not Path(p["glb_path"]).exists():
            raise Retry("source_missing", delay=-1)
        if not cp.get("stl_path"):
            printable = make_printable(media.read(p["glb_path"]), float(p.get("height_mm") or self.s.print_height_mm))
            if not printable.watertight:
                raise RenderError("not watertight")
            self._save(job, cp, "stl_path", printable.stl, ".stl")
            cp["dims"] = [printable.height_mm, printable.width_mm, printable.depth_mm]
            self.store.checkpoint(job["id"], cp)
        h, w, d = cp["dims"]
        title = p.get("title") or ""
        caption = copy.STL_CAPTION.format(h=round(h), w=round(w), d=round(d))
        ctas = None
        if self.s.links_enabled:
            ctas = [{"label": copy.STL_LINK, "url": self._link(job["user_id"], cp["stl_path"], "stl", title)}]
        if self.s.files_in_chat:
            try:
                self._send_once(job, cp, "stl", Outbound(text=caption, ctas=ctas, media=[
                    Media("file", media.read(cp["stl_path"]), f"{self._slug(title)}.stl")]))
            except HttpError as err:
                event(logger, "file_send_refused", logging.WARNING, status=err.status)
                if not ctas:
                    raise
                self._send_once(job, cp, "stl_link", Outbound(text=caption, ctas=ctas))
        else:
            self._send_once(job, cp, "stl_link", Outbound(text=caption, ctas=ctas))
        if not self.s.links_enabled:
            media.unlink_all([cp["stl_path"]])
        self.store.bump("count:print")

    # -- dispatch ---------------------------------------------------------------------------

    def run(self, job: dict[str, Any]) -> None:
        kind = job["kind"]
        handler = {"forge": self.forge, "animate": self.animate, "print": self.print_}[kind]
        try:
            handler(job)
            if self.store.job_status(job["id"]) != "running":
                return  # the handler already finished the job (partial delivery)
        except Cancelled:
            self._release_files(job)
            event(logger, "job_cancelled_while_running", job=job["id"])
            return
        except Blocked:
            self._fail(job, "moderated", user_text=copy.refusal("moderated"))
            return
        except Retry as err:
            if err.delay == -1:
                self._fail(job, err.reason, user_text=copy.FOLLOWUP_EXPIRED)
                return
            self._retry_or_fail(job, err.reason, err.delay)
            return
        except RateLimited as err:
            self._retry_or_fail(job, "x_rate_limited", err.retry_after, extra_attempt=True)
            return
        except (XaiError, BackendError) as err:
            if err.retryable:
                self._retry_or_fail(job, type(err).__name__)
            elif isinstance(err, BackendError) and kind == "forge":
                job["checkpoint"]["mesh_failed"] = True
                self._deliver_reference_only(job, job["checkpoint"])
            else:
                self._fail(job, type(err).__name__)
            return
        except (NetworkError, SendProblem, HttpError) as err:
            self._retry_or_fail(job, type(err).__name__)
            return
        except RenderError as err:
            if kind == "print":
                self._fail(job, "print_failed", user_text=copy.PRINT_FAILED)
            else:
                self._fail(job, f"render:{err}")
            return
        except Exception:  # noqa: BLE001
            logger.exception("job_crashed")
            self._retry_or_fail(job, "crash")
            return
        self.store.finish(job["id"], "done")

    def _retry_or_fail(self, job, reason: str, delay: float | None = None, extra_attempt: bool = False) -> None:
        attempts = job["attempts"] - (1 if extra_attempt else 0)
        if attempts < job["max_attempts"]:
            wait = delay if delay is not None else RETRY_DELAYS[min(attempts - 1, len(RETRY_DELAYS) - 1)]
            self.store.retry_later(job["id"], wait, reason)
            event(logger, "job_retry", logging.WARNING, job=job["id"], reason=reason, wait_s=round(wait))
            return
        if job["kind"] == "forge" and job["checkpoint"].get("reference_path") and not job["checkpoint"].get("glb_path"):
            try:
                self._deliver_reference_only(job, job["checkpoint"])
                return
            except Exception:  # noqa: BLE001
                logger.warning("partial_delivery_failed")
        self._fail(job, reason)

    def _fail(self, job, reason: str, user_text: str | None = None) -> None:
        if self.store.job_status(job["id"]) not in ("running", "queued"):
            self._release_files(job)  # cancelled meanwhile: say nothing
            return
        if job.get("counted"):
            self.budget.refund(job["user_id"])
        text = user_text or (copy.ANIMATE_FAILED if job["kind"] == "animate" else copy.FAILED)
        try:
            self.out.send(job["conversation_id"], Outbound(text=text))
        except Exception:  # noqa: BLE001
            logger.warning("failure_notice_not_sent")
        self.store.finish(job["id"], "failed", reason[:200])
        self._release_files(job)
        self.store.bump(f"failed:{job['kind']}")
        event(logger, "job_failed", logging.WARNING, job=job["id"], kind=job["kind"], reason=reason[:80])


class Workers:
    """MAX_CONCURRENT_JOBS threads pulling from the durable queue."""

    def __init__(self, store: Store, pipeline: Pipeline, count: int, lease_s: float) -> None:
        self.store = store
        self.pipeline = pipeline
        self.count = count
        self.lease_s = lease_s
        self._stop = threading.Event()
        self.threads: list[threading.Thread] = []

    def start(self) -> None:
        for i in range(self.count):
            t = threading.Thread(target=self._loop, name=f"job-worker-{i}", daemon=True)
            t.start()
            self.threads.append(t)

    def stop(self) -> None:
        self._stop.set()

    def run_one(self) -> bool:
        job = self.store.claim(self.lease_s)
        if job is None:
            return False
        event(logger, "job_started", job=job["id"], kind=job["kind"], attempt=job["attempts"])
        self.pipeline.run(job)
        return True

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                if not self.run_one():
                    self._stop.wait(1.0)
            except Exception:  # noqa: BLE001
                logger.exception("worker_loop_error")
                self._stop.wait(2.0)


def _stood_up(glb: bytes) -> bytes:
    """Single-image models often come out leaning (render/upright.py). Stand the delivered GLB on its
    base, so the file, the turntable and the STL agree. Never fails the job: on any error the GLB is
    kept as made."""
    try:
        out, turn = upright_glb(glb)
    except Exception as err:  # noqa: BLE001 - a model that can't be analysed is delivered as made
        event(logger, "upright_skipped", logging.WARNING, error=type(err).__name__)
        return glb
    if turn:
        event(logger, "upright_turned", degrees=round(turn, 1))
    return out
