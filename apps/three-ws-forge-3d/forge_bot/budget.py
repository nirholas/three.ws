"""Quotas, the global daily spend cap, reservations and spend alerts.

* Each user gets DAILY_USER_QUOTA models (and animations) per UTC day. A job counts when it is
  queued and is refunded if it fails on the bot's side or is cancelled before it starts.
* Every paid job reserves its estimated cost up front. A job starts only if
  spent_today + reserved + estimate <= DAILY_SPEND_CAP_USD, so concurrent jobs can't overshoot.
* Actual costs (from usage.cost_in_usd_ticks when the provider returns it) go to the spend ledger.
* Crossing 50%, 80% and 100% of the cap logs an alert once per day (and DMs the admin if set).
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from typing import Callable

from forge_bot.log import event
from forge_bot.store import Store

logger = logging.getLogger("forge.budget")

THRESHOLDS = (50, 80, 100)


@dataclass(frozen=True)
class Estimate:
    kind: str
    usd: float


class Budget:
    def __init__(self, store: Store, settings, alert: Callable[[str], None] | None = None) -> None:
        self.store = store
        self.s = settings
        self.alert = alert or (lambda text: None)
        self._lock = threading.Lock()

    # -- estimates --------------------------------------------------------------------------

    def estimate(self, kind: str) -> Estimate:
        s = self.s
        if kind == "forge":
            # image + 3D + the ~4 X messages that deliver it (main, GLB, post, "on it")
            return Estimate(kind, s.price_image_usd + s.price_3d_usd + 4 * s.price_x_send_usd)
        if kind == "animate":
            return Estimate(kind, s.price_video_second_usd * s.video_seconds + 2 * s.price_x_send_usd)
        if kind == "print":
            return Estimate(kind, 2 * s.price_x_send_usd)
        if kind == "triage":
            return Estimate(kind, s.price_vision_call_usd)
        return Estimate(kind, 0.0)

    # -- checks -----------------------------------------------------------------------------

    def headroom(self) -> float:
        return self.s.daily_spend_cap_usd - self.store.spent() - self.store.reserved()

    def can_afford(self, usd: float) -> bool:
        if usd <= 0:
            return True
        return self.headroom() >= usd

    def quota_left(self, user_id: str) -> int:
        return max(0, self.s.daily_user_quota - self.store.usage(user_id))

    def triage_allowed(self, user_id: str) -> bool:
        """Safety checks cost money too: cap them per user per day (4x the model quota, at least 10)."""
        if self.is_admin(user_id):
            return True
        limit = max(10, 4 * self.s.daily_user_quota)
        if self.store.usage(f"{user_id}#triage") >= limit:
            return False
        self.store.add_usage(f"{user_id}#triage", 1)
        return True

    def is_admin(self, user_id: str) -> bool:
        return bool(self.s.admin_user_id) and user_id == self.s.admin_user_id

    # -- reservations -----------------------------------------------------------------------

    def admit(self, user_id: str, kind: str, enqueue: Callable[[float], bool]) -> tuple[bool, str]:
        """Decide whether a new job may start and, if so, enqueue it under the same lock.

        `enqueue(reserved_usd)` writes the job (and so its reservation) and returns whether it was
        new. Checking headroom and writing the reservation atomically is what keeps concurrent
        users from being admitted against the same headroom.
        """
        est = self.estimate(kind)
        with self._lock:
            if self.store.queue_depth()["queued"] >= self.s.max_queued_jobs:
                return False, "busy"
            if self.store.active_jobs(user_id) > 0:
                return False, "one_at_a_time"
            counts = kind in ("forge", "animate")
            if counts and not self.is_admin(user_id) and self.quota_left(user_id) <= 0:
                return False, "quota"
            if not self.can_afford(est.usd):
                return False, "sold_out"
            if not enqueue(est.usd):
                return False, "duplicate"  # this event already started a job
            if counts:
                self.store.add_usage(user_id, 1)
            return True, ""

    def refund(self, user_id: str) -> None:
        self.store.add_usage(user_id, -1)

    # -- spend ------------------------------------------------------------------------------

    def record(self, job_id: str | None, provider: str, item: str, usd: float, actual: bool) -> None:
        self.store.record_spend(job_id, provider, item if actual else f"{item} (est)", usd)
        self.check_alerts()

    def meter_x(self, item: str, n: int = 1) -> None:
        """Billed X API usage (docs.x.com pricing): sends, received events, event reads."""
        price = self.s.price_x_send_usd if item == "send" else self.s.price_x_event_usd
        if n > 0 and price > 0:
            self.store.record_spend(None, "x", item + " (est)", price * n)
            self.check_alerts()

    def check_alerts(self) -> None:
        cap = self.s.daily_spend_cap_usd
        if cap <= 0:
            return
        pct = 100.0 * self.store.spent() / cap
        for threshold in THRESHOLDS:
            if pct >= threshold and self.store.alert_once(threshold):
                level = logging.ERROR if threshold >= 100 else logging.WARNING
                event(logger, "spend_alert", level, threshold=threshold, spent=round(self.store.spent(), 4), cap=cap)
                try:
                    self.alert(f"Spend alert: {threshold}% of today's ${cap:.2f} cap used (${self.store.spent():.2f}).")
                except Exception:  # noqa: BLE001 - alerts never break the job
                    logger.warning("alert_delivery_failed")
