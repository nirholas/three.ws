"""Assemble the bot from settings and run its loops.

Threads:
  delivery      stream drain + inbox sweeps (Transport.tick)
  activity      GET /2/activity/stream (app bearer) -> Transport.note_activity
  dispatcher    inbox rows -> Conversation.handle, one user at a time, a few users in parallel
  job-worker-N  durable queue -> Pipeline.run
  sweeper       expired follow-up files and links, orphaned temp files
  http          /healthz, /readyz, viewer links
"""

from __future__ import annotations

import json
import logging
import signal
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from forge_bot import media
from forge_bot.budget import Budget
from forge_bot.config import Settings
from forge_bot.conversation import Conversation
from forge_bot.log import event
from forge_bot.pipeline import Pipeline, Workers
from forge_bot.render.turntable import Renderer
from forge_bot.safety import Safety
from forge_bot.store import Store
from forge_bot.three_d.base import make_backend
from forge_bot.web import Health, make_server
from forge_bot.xai import Xai
from forge_bot.xchat.api import RateLimited, XApi
from forge_bot.xchat.crypto import Crypto
from forge_bot.xchat.transport import Outbound, Transport

logger = logging.getLogger("forge.app")

EXAMPLES = Path(__file__).resolve().parent / "assets" / "examples"


def load_examples() -> list[tuple[bytes, str, int, int]]:
    out = []
    for name in ("dog.jpg", "car.jpg", "drawing.jpg"):
        path = EXAMPLES / name
        if path.exists():
            data = path.read_bytes()
            w, h = media.image_size(data)
            out.append((data, name, w, h))
    return out


class Dispatcher:
    """Runs inbox rows through the conversation: serial per user, parallel across users."""

    def __init__(self, store: Store, conversation: Conversation, sender, workers: int = 4) -> None:
        self.store = store
        self.conversation = conversation
        self.sender = sender
        self.pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="dispatch")
        self._busy_users: set[str] = set()
        self._inflight: set[int] = set()
        self._lock = threading.Lock()

    def pump(self) -> int:
        started = 0
        for row in self.store.inbox_pending(limit=200):
            with self._lock:
                if row["id"] in self._inflight or row["sender_id"] in self._busy_users:
                    continue
                self._inflight.add(row["id"])
                self._busy_users.add(row["sender_id"])
            self.pool.submit(self._run, row)
            started += 1
        return started

    def _run(self, row) -> None:
        try:
            self.conversation.handle(row)
        except RateLimited as err:
            # Leave the row pending; it is retried after the cool-down.
            time.sleep(min(err.retry_after, 60))
            with self._lock:
                self._inflight.discard(row["id"])
                self._busy_users.discard(row["sender_id"])
            return
        except Exception:  # noqa: BLE001
            logger.exception("handle_failed")
            try:
                self.sender.send(row["conversation_id"], Outbound(text="Something glitched on my side. Try that again?"))
            except Exception:  # noqa: BLE001
                logger.debug("glitch_notice_not_sent", exc_info=True)
        self.store.inbox_done(row["id"])
        with self._lock:
            self._inflight.discard(row["id"])
            self._busy_users.discard(row["sender_id"])

    def drain(self, timeout: float = 30) -> None:
        self.pool.shutdown(wait=True, cancel_futures=False)


class App:
    def __init__(self, settings: Settings) -> None:
        self.s = settings
        self.stop = threading.Event()
        self.health = Health()
        self.store = Store(settings.db_path)
        media.private_dir(settings.tmp_dir)
        self.api = XApi(settings.x_api_base, settings.x_access_token, settings.x_bearer_token)
        bot_id = settings.bot_user_id or self.api.me()
        if not bot_id:
            raise SystemExit("Could not determine the bot's user id (set CHAT_BOT_USER_ID).")
        self.bot_user_id = bot_id
        self.crypto = self._crypto(bot_id)
        self.transport = Transport(self.api, self.crypto, self.store, bot_id, settings.tmp_dir)
        self.xai = Xai(
            settings.xai_api_key, settings.xai_api_base,
            vision_model=settings.xai_vision_model, image_model=settings.xai_image_model,
            video_model=settings.xai_video_model, price_vision=settings.price_vision_call_usd,
            price_image=settings.price_image_usd, price_video_second=settings.price_video_second_usd,
        )
        self.backend = make_backend(settings)
        self.budget = Budget(self.store, settings, alert=self._alert)
        self.transport.meter = self.budget.meter_x
        self.safety = Safety(self.xai)
        self.conversation = Conversation(settings, self.store, self.transport, self.safety, self.budget,
                                         examples=load_examples(),
                                         forget_remote=getattr(self.backend, "forget", None),
                                         posts=self.api)
        self.pipeline = Pipeline(settings, self.store, self.transport, self.xai, self.backend,
                                 Renderer(seconds=6.0), self.budget)
        self.workers = Workers(self.store, self.pipeline, settings.max_concurrent_jobs, self.pipeline.lease_s)
        self.dispatcher = Dispatcher(self.store, self.conversation, self.transport)
        self._backend_state: tuple[bool, float] = (True, 0.0)

    def _crypto(self, bot_id: str) -> Crypto:
        s = self.s
        if s.chat_private_keys_b64:
            crypto = Crypto.from_blob(s.chat_private_keys_b64, bot_id, s.chat_signing_key_version)
            source = "blob"
        else:
            records = self.api.public_keys(bot_id)
            if not records:
                raise SystemExit("The bot has no registered X Chat keys. Run scripts/provision_bot.py first.")
            latest = max(records, key=lambda r: int(r.get("public_key_version") or 0))
            config = latest.get("juicebox_config")
            if not config:
                raise SystemExit("No juicebox_config on the bot's key record; use CHAT_PRIVATE_KEYS_B64.")
            version = s.chat_signing_key_version or str(latest.get("public_key_version") or "1")
            crypto = Crypto.from_pin(json.dumps(config), s.chat_pin, bot_id, version)
            source = "pin"
        if s.chat_fingerprint:
            fp = crypto.fingerprint()
            if fp != s.chat_fingerprint:
                raise SystemExit("CHAT_FINGERPRINT does not match the loaded key.")
        event(logger, "keys_loaded", source=source, version=crypto.version)
        return crypto

    def _alert(self, text: str) -> None:
        if self.s.admin_alert_conversation_id:
            self.transport.send(self.s.admin_alert_conversation_id, Outbound(text=text))

    def backend_ok(self) -> bool:
        if time.monotonic() - self._backend_state[1] > 30:
            try:
                self._backend_state = (bool(self.backend.healthy()), time.monotonic())
            except Exception:  # noqa: BLE001
                self._backend_state = (False, time.monotonic())
        return self._backend_state[0]

    # -- loops ------------------------------------------------------------------------------

    def _delivery_loop(self) -> None:
        sweep_every = 60.0 if self.s.x_bearer_token else self.s.poll_interval
        while not self.stop.is_set():
            try:
                self.transport.tick(sweep_every)
                self.dispatcher.pump()
            except Exception:  # noqa: BLE001
                logger.exception("delivery_tick_failed")
            self.health.beat("delivery")
            self.stop.wait(0.2 if self.transport.pending() else 1.0)

    def _activity_loop(self) -> None:
        self.api.subscribe(self.bot_user_id)
        for doc in self.api.activity_stream(stop=self.stop.is_set):
            self.transport.note_activity(doc)

    def _sweeper_loop(self) -> None:
        while not self.stop.is_set():
            try:
                expired = self.store.expired()
                live = self.store.live_paths()
                removed = media.unlink_all([p for p in expired if p not in live])
                orphans = media.sweep_orphans(self.s.tmp_dir, live, older_than_s=2 * 3600, now=time.time())
                if removed or orphans:
                    event(logger, "swept", expired=removed, orphans=orphans)
            except Exception:  # noqa: BLE001
                logger.exception("sweep_failed")
            self.health.beat("sweeper")
            self.stop.wait(60)

    def _workers_heartbeat(self) -> None:
        while not self.stop.is_set():
            if all(t.is_alive() for t in self.workers.threads):
                self.health.beat("workers")
            self.stop.wait(10)

    def run(self) -> None:
        event(logger, "starting", bot=self.bot_user_id, backend=self.backend.name, settings=self.s.redacted())
        httpd = make_server(self.s.http_host, self.s.http_port, self.store, self.health, self.backend_ok)
        threads = [
            threading.Thread(target=httpd.serve_forever, name="http", daemon=True),
            threading.Thread(target=self._delivery_loop, name="delivery", daemon=True),
            threading.Thread(target=self._sweeper_loop, name="sweeper", daemon=True),
            threading.Thread(target=self._workers_heartbeat, name="workers-heartbeat", daemon=True),
        ]
        if self.s.x_bearer_token:
            self.transport.stream_enabled = True
            threads.append(threading.Thread(target=self._activity_loop, name="activity", daemon=True))
        else:
            logger.warning("no_bearer_token: message requests from non-followers will not be discovered")
        self.workers.start()
        for t in threads:
            t.start()

        def shutdown(signum, frame) -> None:  # noqa: ARG001
            event(logger, "stopping", signal=signum)
            self.stop.set()

        signal.signal(signal.SIGTERM, shutdown)
        signal.signal(signal.SIGINT, shutdown)
        while not self.stop.is_set():
            self.stop.wait(1)
        self.workers.stop()
        httpd.shutdown()
        self.dispatcher.drain()
        self.store.close()
        event(logger, "stopped")
