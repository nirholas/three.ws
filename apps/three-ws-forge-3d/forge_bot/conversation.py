"""The conversation: one inbound message in, replies and queued jobs out.

States per user (store.users.state):
  idle            nothing pending
  await_consent   a photo with a person: waiting for "yes, it's me / I have permission"
  await_style     a vetted photo or description: waiting for a style

Generation itself runs in the job queue (jobs.py); this module only decides and enqueues.
Every job's idempotency key is derived from the inbound event id, so a replayed or duplicated
event can never start a second generation.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any, Callable, Protocol

from forge_bot import copy, media, styles, textfilter
from forge_bot.budget import Budget
from forge_bot.intent import rules as intent_rules
from forge_bot.log import event
from forge_bot.safety import Decision, Safety
from forge_bot.store import Store
from forge_bot.xchat.api import RateLimited
from forge_bot.xchat.transport import Media, Outbound

logger = logging.getLogger("forge.conversation")

OPT_OUT = {"stop", "unsubscribe", "stop messaging", "opt out", "optout", "quit"}
GREETINGS = {"hi", "hey", "hello", "yo", "sup", "hola", "gm", "hii", "hey there", "hi there", "start", "/start"}
# Local list hits that are often innocent ("a tesla coil"): refused, but not counted toward a cooldown.
LOCAL_SOFT = {"trademark", "public_figure"}
YES = {"yes", "y", "yep", "yeah", "yup", "it's me", "its me", "me", "i have permission", "they said yes", "ok", "sure"}
NO = {"no", "n", "nope", "nah"}


class Sender(Protocol):
    def send(self, conversation_id: str, out: Outbound) -> str: ...

    def accept_request(self, conversation_id: str) -> None: ...

    def typing(self, conversation_id: str) -> None: ...


class Conversation:
    def __init__(
        self,
        settings,
        store: Store,
        sender: Sender,
        safety: Safety,
        budget: Budget,
        *,
        examples: list[tuple[bytes, str, int, int]] | None = None,
        clock: Callable[[], float] = time.time,
        forget_remote: Callable[[str], int] | None = None,
        posts: Any = None,
    ) -> None:
        self.s = settings
        self.store = store
        self.out = sender
        self.safety = safety
        self.budget = budget
        self.examples = examples or []
        self.clock = clock
        self.forget_remote = forget_remote  # deletes this person's models where the 3D backend keeps them
        self.posts = posts  # XApi: reads the photo of a public post someone links to
        # Per-person message times for the per-minute limit, and when each was last told about it or
        # about a running job. In memory only: a restart forgets them, which only loosens the limit.
        self._recent: dict[str, list[float]] = {}
        self._rate_told: dict[str, float] = {}
        self._busy_told: dict[str, str] = {}
        self._pruned_at = 0.0

    # -- helpers ----------------------------------------------------------------------------

    def say(self, conv: str, text: str, **kw: Any) -> None:
        self.out.send(conv, Outbound(text=text, **kw))

    def _style_buttons(self, req_id: str) -> dict[str, Any]:
        return styles.quick_reply(req_id)

    def _next_buttons(self, req_id: str) -> dict[str, Any]:
        options = [{"id": "animate", "label": "Animate"}, {"id": "restyle", "label": "Another style"}]
        if self.s.print_enabled and self.s.file_delivery:
            options.insert(0, {"id": "print", "label": "Print (STL)"})
        return {"request": {"options": {"id": req_id, "options": options}}}

    def _record_triage_cost(self, decision: Decision) -> None:
        for c in decision.cost:
            self.budget.record(None, "xai", "triage", c.usd, c.actual)

    def _refuse(self, user: dict[str, Any], conv: str, reason: str, *, counts: bool = True) -> None:
        self.store.bump(f"refusal:{reason}")
        if counts and reason not in ("check_failed", "unclear", "not_makeable", "too_long"):
            now = self.clock()
            recent = [t for t in user.get("refusals", []) if now - t < 86400] + [now]
            user["refusals"] = recent
            if len(recent) >= self.s.refusal_threshold:
                user["cooldown_until"] = now + self.s.refusal_cooldown_hours * 3600
                user["refusals"] = []
                self._reset(user)
                self.store.save_user(user)
                event(logger, "cooldown_started", user=user["user_id"])
                self.say(conv, copy.COOLDOWN)
                return
        self._reset(user)
        self.store.save_user(user)
        self.say(conv, copy.refusal(reason))

    def _rate_limited(self, user_id: str, conv: str, lowered: str) -> bool:
        """More than RATE_LIMIT_PER_MIN messages in the last minute: say so once, then drop the rest
        until the minute has passed. stop and /delete always go through; the admin is never limited."""
        limit = self.s.rate_limit_per_min
        if limit <= 0 or self.budget.is_admin(user_id) or lowered in ("/delete", "delete my data", "delete"):
            return False
        now = self.clock()
        recent = [t for t in self._recent.get(user_id, []) if now - t < 60] + [now]
        self._recent[user_id] = recent[-(limit + 1):]
        if now - self._pruned_at >= 60:  # forget people who went quiet: nothing is kept past a minute or so
            self._pruned_at = now
            for uid in [u for u, ts in self._recent.items() if now - ts[-1] >= 60]:
                self._recent.pop(uid, None)
                self._rate_told.pop(uid, None)
                self._busy_told.pop(uid, None)
        if len(recent) <= limit:
            return False
        self.store.bump("rate_limited")
        if now - self._rate_told.get(user_id, -1e9) >= 60:
            self._rate_told[user_id] = now
            self.say(conv, copy.SLOW_DOWN)
        return True

    def _busy(self, user, conv) -> bool:
        """A job of theirs is queued or running: answer for free, before any paid check, and only
        once per job (later messages while it runs get no reply)."""
        job = self.store.active_job_id(user["user_id"])
        if job is None:
            self._busy_told.pop(user["user_id"], None)
            return False
        if self._busy_told.get(user["user_id"]) != job:
            self._busy_told[user["user_id"]] = job
            self.say(conv, copy.ONE_AT_A_TIME)
        return True

    def _triage_allowed(self, user, conv) -> bool:
        """The per-day cap on paid checks. Over it, say so once a day, then stay quiet until tomorrow (UTC).
        Nobody out of models for today gets as far as a check, or a question about the style."""
        if self._used_up(user, conv):
            return False
        if self.budget.triage_allowed(user["user_id"]):
            return True
        told = f"{user['user_id']}#triage_told"
        if self.store.usage(told) == 0:
            self.store.add_usage(told, 1)
            self.say(conv, copy.TRIAGE_LIMIT)
        return False

    def _used_up(self, user, conv) -> bool:
        """Today's models are gone: say so now, not after the style question."""
        if self.budget.is_admin(user["user_id"]) or self.budget.quota_left(user["user_id"]) > 0:
            return False
        self._admission_refused(user, conv, "quota")
        return True

    def _reset(self, user: dict[str, Any], keep: list[str] | tuple[str, ...] = ()) -> None:
        old = user.get("state_data") or {}
        if old.get("image_path") and not old.get("keep_image") and old["image_path"] not in keep:
            media.unlink_all([old["image_path"]])
        user["state"] = "idle"
        user["state_data"] = {}

    # -- entry point ------------------------------------------------------------------------

    def handle(self, row: dict[str, Any]) -> None:
        conv, sender, event_id = row["conversation_id"], row["sender_id"], row["event_id"]
        payload = row["payload"]
        text = str(payload.get("text") or "").strip()
        images: list[str] = list(payload.get("images") or [])
        lowered = re.sub(r"\s+", " ", text.lower()).strip(" !.?")
        user = self.store.user(sender)
        user["conversation_id"] = conv
        try:
            if payload.get("request"):
                self.out.accept_request(conv)
            if lowered in OPT_OUT:
                self._cancel_jobs(sender)
                self._reset(user)
                media.unlink_all(images)
                self.store.save_user(user)
                self.say(conv, copy.STOPPED)
                return
            if self._rate_limited(sender, conv, lowered):
                media.unlink_all(images)
                return
            if self._admin(user, conv, lowered):
                media.unlink_all(images)
                return
            if lowered in ("/privacy", "privacy"):
                self.say(conv, copy.privacy(self.s))
                return
            if lowered in ("/delete", "delete my data", "delete"):
                self._delete(sender, conv, images)
                return
            if self.store.get_kv("paused") == "1" and not self.budget.is_admin(sender):
                media.unlink_all(images)
                self.say(conv, copy.PAUSED)
                return
            if lowered in ("/about", "about"):
                self.say(conv, copy.ABOUT)
                return
            if lowered in ("/help", "help", "?"):
                self.say(conv, copy.HELP)
                return
            if max(user["cooldown_until"], self.store.carried_cooldown(sender)) > self.clock():
                media.unlink_all(images)
                if not user["state_data"].get("cooldown_told"):
                    user["state_data"]["cooldown_told"] = True
                    self.store.save_user(user)
                    self.say(conv, copy.COOLDOWN)
                return
            if not user["welcomed"]:
                self._welcome(conv)
                user["welcomed"] = True
                self.store.save_user(user)
                if not images and (lowered in GREETINGS or not lowered):
                    return
            self._route(user, conv, event_id, text, lowered, images, payload)
        except RateLimited:
            raise  # the dispatcher replays this row after the cool-down; its photos must survive
        except Exception:
            live = self.store.live_paths()  # photos a pending state or a queued job took over stay
            media.unlink_all([p for p in images if p not in live])
            raise

    def _welcome(self, conv: str) -> None:
        media_items = [Media("image", data, name, w, h) for data, name, w, h in self.examples[:3]]
        self.say(conv, copy.WELCOME)
        if media_items:
            self.out.send(conv, Outbound(text=copy.EXAMPLES_CAPTION, media=media_items))
        self.say(conv, copy.WELCOME_FOOT)

    # -- routing ----------------------------------------------------------------------------

    def _route(self, user, conv, event_id, text, lowered, images, payload) -> None:
        selection = payload.get("selection") or {}
        option = str(selection.get("option_id") or "")
        state, data = user["state"], user["state_data"]

        if payload.get("unsupported") and not images:
            self.say(conv, copy.BAD_IMAGE if any(r in ("unreadable", "too_small", "too_many_pixels") for r in payload["unsupported"]) else copy.UNSUPPORTED)
            return

        if images:
            if self._busy(user, conv):
                media.unlink_all(images)
                return
            if len(images) > 1:
                media.unlink_all(images[1:])
            self._reset(user, keep=images)  # a replayed message may already own this photo
            self._new_photo(user, conv, event_id, images[0], text)
            return

        # A link to a public post is a photo sent by link: it replaces anything waiting, like a photo.
        post = intent_rules.POST_RE.search(text) if self.posts is not None else None
        if post:
            if not self._busy(user, conv):
                self._post_photo(user, conv, event_id, post.group(1), text)
            return

        if lowered in ("cancel", "/cancel"):
            if state != "idle" or self.store.active_jobs(user["user_id"]):
                self._cancel_jobs(user["user_id"])
                self._reset(user)
                self.store.save_user(user)
                self.say(conv, copy.CANCELLED)
            else:
                self.say(conv, copy.NOTHING_TO_CANCEL)
            return

        # Follow-ups on the last model (buttons or words).
        follow = option if option in ("print", "animate", "restyle") else ""
        if not follow:
            if lowered in ("print", "/print", "stl", "print it"):
                follow = "print"
            elif lowered in ("dance", "animate", "/animate", "move") or lowered.startswith("animate ") or lowered.startswith("dance "):
                follow = "animate"
            elif lowered in ("another style", "restyle", "different style", "new style", "other style", "/restyle"):
                follow = "restyle"
        if follow:
            self._follow_up(user, conv, event_id, follow, text)
            return

        m = re.match(r"^/?(name|rename|call it)\s+(.+)$", text.strip(), flags=re.I)
        if m or lowered in ("name", "/name"):
            self._rename(user, conv, m.group(2) if m else "")
            return

        if state == "await_consent":
            if lowered in YES or option == "consent_yes":
                data["consent"] = True
                user["state"] = "await_style"
                data["req"] = f"style-{event_id}"
                if data.get("style"):
                    self._start_forge(user, conv, event_id, styles.BY_ID[data["style"]])
                else:
                    self.store.save_user(user)
                    self._ask_style(user, conv)
                return
            if lowered in NO or option == "consent_no":
                self._reset(user)
                self.store.save_user(user)
                self.say(conv, copy.CONSENT_NO)
                return
            self.say(conv, copy.ASK_CONSENT, quick_reply=self._consent_buttons(event_id))
            return

        if state == "await_style":
            # Only a button tap or a message that is nothing but a style ("clay", "2", "the plush one
            # please") picks the style. "a teddy bear" names a new thing that happens to contain a
            # style word: it is a new request (with that style), never a style for the waiting one.
            style = styles.BY_ID.get(option) if option else (styles.find(text) if _only_style(lowered) else None)
            if style:
                self._start_forge(user, conv, event_id, style)
                return
            if not _DESCRIPTION_START.match(lowered) and len(lowered.split()) < 3:
                self.say(conv, copy.PICK_STYLE_AGAIN + ", ".join(s.label for s in styles.STYLES) + ".",
                         quick_reply=self._style_buttons(data.get("req") or f"style-{event_id}"))
                return
            # Anything else ("a teddy bear", "red sports car") is a new description.

        if not lowered or lowered in GREETINGS:
            self.say(conv, copy.GREETING)
            return
        if self._understood(user, conv, event_id, text):
            return
        if not _names_a_thing(lowered):
            self.say(conv, copy.TOO_SHORT)
            return
        self._new_description(user, conv, event_id, text)

    def _understood(self, user, conv, event_id, text) -> bool:
        """Plain-language requests (forge_bot/intent, scored on 251 labelled messages).

        Without this, "make it dance", "print it 12 cm tall" or "make it game ready" would be
        read as a description and start a paid generation of those words. Returns True when the
        message was answered here; anything that reads as a description of a new thing returns
        False and goes on to _new_description, as before.

        Conservative on purpose: a request about the model must point at it ("it", "this", "the
        fox one") or be nothing but the command ("clay", "dance", "print 120 mm"); "a dancing
        robot", "clay pot" or "a private jet" are descriptions.
        """
        if not textfilter.check(text).ok:
            return False  # the usual path refuses it, with the usual counting
        lowered = text.lower().strip()
        points = bool(_POINTER.search(lowered))
        if _DESCRIPTION_START.match(lowered) and not points:
            return False
        has_model = bool(self.store.assets(user["user_id"]))
        if _THANKS.match(lowered):
            self.say(conv, copy.THANKS_REPLY_WITH_MODEL if has_model else copy.THANKS_REPLY)
            return True
        intent = intent_rules.parse(text, images=0, has_model=has_model)
        name, args = intent.name, intent.args
        if name == "generate_text":
            return False
        if name in _MODEL_ACTIONS:
            if not (points or _only_command(lowered)):
                return False  # "clay pot", "a shirt with a leopard print": a new thing
            if user["state"] == "await_style" and name in ("stylize", "iterate"):
                # A photo or description is waiting for its style: this names the style for it.
                style = _STYLE_MAP.get(args.get("style", "")) or styles.find(text)
                if style:
                    self._start_forge(user, conv, event_id, style)
                else:
                    self.say(conv, copy.PICK_STYLE_AGAIN + ", ".join(s.label for s in styles.STYLES) + ".",
                             quick_reply=self._style_buttons(user["state_data"].get("req") or f"style-{event_id}"))
                return True
            if not has_model:
                return False
            if name in ("stylize", "iterate"):
                style = _STYLE_MAP.get(args.get("style", "")) or styles.find(text)
                if style:
                    self._restyle_with(user, conv, event_id, style)
                elif name == "stylize" and args.get("style"):
                    self.say(conv, copy.STYLE_NOT_HERE + ", ".join(s.label for s in styles.STYLES) + ".")
                elif name == "stylize":
                    self._follow_up(user, conv, event_id, "restyle", text)
                elif _RESIZE.match(lowered):
                    self.say(conv, f"{copy.NOT_YET['iterate']} {copy.PRINT_SIZE}")
                else:
                    self.say(conv, copy.NOT_YET["iterate"])
                return True
            if name == "animate":
                motion = args.get("motion")
                action = _MOTION_ACTION.get(str(motion or ""), "")
                self._follow_up(user, conv, event_id, "animate", "dance" if motion == "dance" else f"animate {action}".strip())
                return True
            if name == "print":
                self._follow_up(user, conv, event_id, "print", text, height_mm=args.get("height_mm"))
                return True
            self.say(conv, f"{copy.not_yet(name, self.s)} {copy.WHAT_I_DO}")
            return True
        if name == "help":
            self.say(conv, copy.HELP)
            return True
        if name == "privacy":
            self.say(conv, copy.privacy(self.s))
            return True
        if name == "delete":
            self.say(conv, copy.DELETE_HINT)  # destructive: only the exact command deletes
            return True
        if name == "status":
            self.say(conv, copy.STATUS_WORKING if self.store.active_jobs(user["user_id"]) else copy.STATUS_IDLE)
            return True
        if name in ("link_account", "my_models"):
            self.say(conv, f"{copy.not_yet(name, self.s)} {copy.WHAT_I_DO}")
            return True
        if name == "chat" and _CHAT_ANSWER.search(lowered):
            # A question about the bot or an attempt to instruct it: answered for free, never sent
            # to a paid check as if it were a description. Other unclear text takes the usual path.
            self.say(conv, copy.GREETING)
            return True
        return False

    def _post_photo(self, user, conv, event_id, post_id: str, text: str) -> None:
        """A link to a public post with a photo: the photo goes through the photo path (the same
        safety triage, consent question and styles), as if it had been sent here."""
        if not self.budget.can_afford(self.budget.estimate("triage").usd + self.budget.estimate("forge").usd):
            self.say(conv, copy.SOLD_OUT)
            return
        if not self._triage_allowed(user, conv):
            return  # before the read: a capped person's links cost nothing
        self.out.typing(conv)
        try:
            urls = self.posts.post_photo_urls(post_id)
            self.budget.meter_x("post_read", 1)
            data = self.posts.fetch_post_photo(urls[0]) if urls else None
        except RateLimited:
            raise
        except Exception as err:  # noqa: BLE001 - any failure reading a post is the same answer
            event(logger, "post_read_failed", logging.WARNING, error=type(err).__name__)
            self.say(conv, copy.POST_FAILED)
            return
        if not data:
            self.say(conv, copy.POST_NO_PHOTO)
            return
        try:
            path = media.store_upload(data, self.s.tmp_dir)
        except media.BadImage:
            self.say(conv, copy.BAD_IMAGE)
            return
        caption = re.sub(r"\S*(?:x|twitter)\.com/\S+", " ", text, flags=re.I).strip()
        self._reset(user, keep=[path])
        self._new_photo(user, conv, event_id, path, caption)

    def _restyle_with(self, user, conv, event_id, style: styles.Style) -> None:
        """Another style of the last model, with the style already named ("make it clay")."""
        if self._follow_up(user, conv, event_id, "restyle", "", ask=False):
            self._start_forge(user, conv, event_id, style)

    def _consent_buttons(self, event_id: str) -> dict[str, Any]:
        return {"request": {"options": {"id": f"consent-{event_id}", "options": [
            {"id": "consent_yes", "label": "Yes"}, {"id": "consent_no", "label": "No"}]}}}

    # -- new inputs -------------------------------------------------------------------------

    def _new_photo(self, user, conv, event_id, path, caption) -> None:
        if not self.budget.can_afford(self.budget.estimate("triage").usd + self.budget.estimate("forge").usd):
            media.unlink_all([path])
            self.say(conv, copy.SOLD_OUT)
            return
        if not self._triage_allowed(user, conv):
            media.unlink_all([path])
            return
        name = ""
        style = styles.find(caption) if caption else None
        if caption:
            verdict = textfilter.check(caption)
            if not verdict.ok:
                media.unlink_all([path])
                self._refuse(user, conv, verdict.reason, counts=verdict.reason not in LOCAL_SOFT)
                return
        self.out.typing(conv)
        # One paid call checks the photo and what the caption says beyond style words (safety.py).
        caption_rest = _without_style_words(caption)
        decision = self.safety.check_image(media.read(path), caption=caption_rest)
        self._record_triage_cost(decision)
        if decision.refused:
            media.unlink_all([path])
            self._refuse(user, conv, decision.reason)
            return
        if caption_rest:
            name = _name_from_caption(caption)
        user["state_data"] = {
            "source": "photo",
            "image_path": path,
            "subject": decision.subject,
            "description": decision.description,
            "person": decision.action == "consent",
            "thin": decision.thin,
            "title": name,
            "style": style.id if style else "",
            "req": f"style-{event_id}",
        }
        if decision.action == "consent":
            user["state"] = "await_consent"
            self.store.save_user(user)
            self.say(conv, copy.ASK_CONSENT, quick_reply=self._consent_buttons(event_id))
            return
        user["state"] = "await_style"
        if style:
            self._start_forge(user, conv, event_id, style)
            return
        self.store.save_user(user)
        self._ask_style(user, conv)

    def _new_description(self, user, conv, event_id, text) -> None:
        if not self.budget.can_afford(self.budget.estimate("triage").usd + self.budget.estimate("forge").usd):
            self.say(conv, copy.SOLD_OUT)
            return
        if self._busy(user, conv) or not self._triage_allowed(user, conv):
            return
        style = styles.find(text)
        self.out.typing(conv)
        decision = self.safety.check_text(text)
        self._record_triage_cost(decision)
        if decision.refused:
            self._refuse(user, conv, decision.reason, counts=not (decision.local and decision.reason in LOCAL_SOFT))
            return
        description = re.sub(r"^(please\s+)?(make|forge|create|build|model|do)\s+(me\s+)?", "", text.strip(), flags=re.I)
        self._reset(user)
        user["state"] = "await_style"
        user["state_data"] = {
            "source": "text",
            "prompt": description[:400],
            "title": "",
            "person": False,
            "thin": decision.thin,
            "req": f"style-{event_id}",
        }
        if style and len(text.split()) > 1:
            self._start_forge(user, conv, event_id, style)
            return
        self.store.save_user(user)
        self._ask_style(user, conv, copy.ASK_STYLE_TEXT)

    def _ask_style(self, user, conv, question: str = copy.ASK_STYLE) -> None:
        """The style question. A thin or open thing gets a warning first, while choosing is still free."""
        data = user["state_data"]
        if data.get("thin"):
            question = f"{copy.THIN_WARNING}\n{question}"
        self.say(conv, question, quick_reply=self._style_buttons(data["req"]))

    # -- jobs -------------------------------------------------------------------------------

    def _start_forge(self, user, conv, event_id, style: styles.Style) -> None:
        data = user["state_data"]
        payload = {
            "source": data["source"],
            "image_path": data.get("image_path"),
            "prompt": data.get("prompt", ""),
            "style": style.id,
            "person": bool(data.get("person")),
            "thin": bool(data.get("thin")),
            "title": data.get("title", ""),
            "paths": [p for p in [data.get("image_path")] if p],
        }
        ok, reason = self.budget.admit(user["user_id"], "forge", lambda reserved: self.store.enqueue(
            f"{conv}:{event_id}:forge", user["user_id"], conv, "forge", payload,
            reserved_usd=reserved, counted=True,
        )[1])
        if not ok:
            if reason != "duplicate":
                self._admission_refused(user, conv, reason)
            return
        data["keep_image"] = True  # the job owns the file now
        user["state"] = "idle"
        user["state_data"] = {}
        self.store.save_user(user)
        depth = self.store.queue_depth()
        ahead = depth["queued"] + depth["running"] - 1
        event(logger, "forge_queued", style=style.id, source=payload["source"])
        working = copy.WORKING if ahead < self.s.max_concurrent_jobs else copy.WORKING_QUEUED.format(n=ahead)
        if payload["thin"] and not style.fills_open_shapes:
            working += "\n" + copy.THIN_PICKED.format(style=style.label)
        self.say(conv, working)

    def _admission_refused(self, user, conv, reason: str) -> None:
        self.store.bump(f"admission:{reason}")
        text = {
            "quota": copy.QUOTA.format(n=self.s.daily_user_quota),
            "sold_out": copy.SOLD_OUT,
            "busy": copy.BUSY,
            "one_at_a_time": copy.ONE_AT_A_TIME,
        }[reason]
        if reason != "one_at_a_time":
            self._reset(user)
            self.store.save_user(user)
        self.say(conv, text)

    def _follow_up(self, user, conv, event_id, kind: str, text: str, *, ask: bool = True, height_mm: float | None = None) -> bool:
        """Start a follow-up on the last model. Returns True when it was started (or, for a
        restyle, when the style question is open), False when it was refused or had nothing to act on."""
        assets = self.store.assets(user["user_id"])
        if not assets:
            self.say(conv, copy.NEED_MODEL if not user["welcomed"] or kind != "restyle" else copy.FOLLOWUP_EXPIRED)
            return False
        if kind in ("restyle", "animate") and self._used_up(user, conv):
            return False
        if kind == "restyle":
            self._reset(user)
            user["state"] = "await_style"
            user["state_data"] = {
                "source": assets["source"],
                "image_path": None,
                "restyle_from": True,
                "prompt": assets.get("prompt", ""),
                "person": assets.get("person", False),
                "thin": assets.get("thin", False),
                "title": assets.get("title", ""),
                "req": f"style-{event_id}",
                "keep_image": True,
            }
            if assets["source"] == "photo":
                user["state_data"]["image_path"] = assets.get("source_path")
            if assets["source"] == "photo" and not user["state_data"]["image_path"]:
                self._reset(user)
                self.store.save_user(user)
                self.say(conv, copy.FOLLOWUP_EXPIRED)
                return False
            self.store.save_user(user)
            if ask:
                self._ask_style(user, conv)
            return True
        if kind == "print":
            if not self.s.print_enabled or not self.s.file_delivery:
                self.say(conv, copy.PRINT_OFF)
                return False
            ok, reason = self.budget.admit(user["user_id"], "print", lambda reserved: self.store.enqueue(
                f"{conv}:{event_id}:print", user["user_id"], conv, "print",
                {"glb_path": assets["glb_path"], "title": assets.get("title", ""),
                 **({"height_mm": float(height_mm)} if height_mm else {})})[1])
            if not ok:
                if reason != "duplicate":
                    self._admission_refused(user, conv, reason)
                return False
            self.say(conv, copy.PRINTING)
            return True
        if kind == "animate":
            action = re.sub(r"^(animate|dance)\s*", "", text.strip(), flags=re.I)
            if action and self._busy(user, conv):
                return False  # its paid check would be wasted: the job admission says no anyway
            if action:
                verdict = textfilter.check(action)
                if not verdict.ok:
                    self._refuse(user, conv, verdict.reason)
                    return False
                decision = self.safety.check_text(action, need_makeable=False)
                self._record_triage_cost(decision)
                if decision.refused:
                    self._refuse(user, conv, decision.reason)
                    return False
            if text.strip().lower().startswith("dance"):
                action = "dances happily" + (f", {action}" if action else "")
            ok, reason = self.budget.admit(user["user_id"], "animate", lambda reserved: self.store.enqueue(
                f"{conv}:{event_id}:animate", user["user_id"], conv, "animate",
                {"reference_path": assets["reference_path"], "action": action[:200]},
                reserved_usd=reserved, counted=True,
            )[1])
            if not ok:
                if reason != "duplicate":
                    self._admission_refused(user, conv, reason)
                return False
            self.say(conv, copy.ANIMATING)
            return True
        return False

    def _rename(self, user, conv, raw: str) -> None:
        raw = raw.strip()
        if not raw:
            self.say(conv, copy.NAME_EMPTY)
            return
        name = textfilter.clean_name(raw)
        verdict = textfilter.check(raw, max_len=60)
        if not name or not verdict.ok:
            if verdict.reason in ("slur", "threat", "sexual", "public_figure"):
                self._refuse(user, conv, verdict.reason)
            else:
                self.say(conv, copy.BAD_NAME)
            return
        decision = self.safety.check_text(name, need_makeable=False)
        self._record_triage_cost(decision)
        if decision.refused:
            self._refuse(user, conv, decision.reason, counts=not (decision.local and decision.reason in LOCAL_SOFT))
            return
        assets = self.store.assets(user["user_id"])
        if assets:
            assets["title"] = name
            self.store.update_assets(user["user_id"], assets)  # renaming never extends retention
        if user["state"] == "await_style":
            user["state_data"]["title"] = name
            self.store.save_user(user)
        self.say(conv, copy.RENAMED.format(name=name))

    def _cancel_jobs(self, user_id: str) -> None:
        """Cancel queued and running jobs. A running job stops before its next write or send
        (pipeline.Cancelled) and removes its own files. Only a job that never started is refunded:
        the first thing a job does is a paid call."""
        paths: list[str] = []
        for row in self.store._all(
            "SELECT id, counted, status FROM jobs WHERE user_id=? AND status IN ('queued','running')", (user_id,)
        ):
            job = self.store.job(row["id"])
            if job and row["status"] == "queued":
                paths.extend(job["payload"].get("paths", []))
            self.store.finish(row["id"], "cancelled")
            if row["counted"] and row["status"] == "queued" and not self.store.job_spend(row["id"]):
                self.budget.refund(user_id)
        live = self.store.live_paths()  # e.g. a restyle's source photo still used by follow-ups
        media.unlink_all([p for p in paths if p not in live])

    def _delete(self, user_id: str, conv: str, images: list[str]) -> None:
        remote_left = False
        if self.forget_remote:
            try:
                remote_n = self.forget_remote(user_id)
                event(logger, "remote_models_deleted", n=remote_n)
            except Exception as err:  # noqa: BLE001 - local data is deleted whatever the remote says
                remote_left = True
                event(logger, "remote_delete_failed", logging.WARNING, error=type(err).__name__)
        result = self.store.delete_user(user_id)
        removed = media.unlink_all(result["paths"] + images)
        event(logger, "user_deleted", files=removed, jobs=result["cancelled_jobs"])
        self.say(conv, copy.DELETED + (f" {copy.REMOTE_DELETE_FAILED}" if remote_left else ""))

    # -- admin ------------------------------------------------------------------------------

    def _admin(self, user, conv, lowered: str) -> bool:
        if lowered not in ("/stats", "/pause", "/resume") and not lowered.startswith("/pause "):
            return False
        if not self.budget.is_admin(user["user_id"]):
            self.say(conv, copy.NOT_ADMIN)
            return True
        if lowered.startswith("/pause"):
            self.store.set_kv("paused", "1")
            event(logger, "paused_by_admin")
            self.say(conv, "Paused. New requests get a short 'back soon' reply; queued jobs still finish. /resume to undo.")
            return True
        if lowered == "/resume":
            self.store.set_kv("paused", "0")
            event(logger, "resumed_by_admin")
            self.say(conv, "Resumed.")
            return True
        self.say(conv, self.stats_text())
        return True

    def stats_text(self) -> str:
        spent, cap = self.store.spent(), self.s.daily_spend_cap_usd
        metrics = self.store.metrics()
        depth = self.store.queue_depth()
        jobs = self.store.jobs_finished()
        lines = [
            f"Today (UTC): ${spent:.2f} of ${cap:.2f} cap, ${self.store.reserved():.2f} reserved.",
            f"Queue: {depth['queued']} waiting, {depth['running']} running. Paused: {self.store.get_kv('paused') == '1'}.",
            "Jobs: " + (", ".join(f"{k} {v}" for k, v in sorted(jobs.items())) or "none yet"),
        ]
        refusals = {k.split(":", 1)[1]: int(v) for k, v in metrics.items() if k.startswith("refusal:")}
        if refusals:
            lines.append("Refusals: " + ", ".join(f"{k} {v}" for k, v in sorted(refusals.items())))
        timing = [(k, v) for k, v in metrics.items() if k.startswith("seconds:")]
        for k, v in timing:
            n = metrics.get("count:" + k.split(":", 1)[1], 0) or 1
            lines.append(f"Avg {k.split(':', 1)[1]}: {v / n:.0f}s")
        for row in self.store.spend_breakdown():
            lines.append(f"{row['provider']} {row['item']}: {row['n']} = ${row['usd']:.3f}")
        return "\n".join(lines)


_CHAT_ANSWER = re.compile(
    r"\b(ignore (?:all |previous |the )?(?:instructions|rules)|system prompt|you are now|jailbreak|developer mode)\b"
    r"|^(?:who are you|what are you|who made you|what can you do|how does this work|how do you work|are you a bot|is this a bot)\b"
    r"|^(?:cool|nice|lol|ok|okay|great|awesome|gm|gn)[\s!.]*$"
)
# Nothing but a thank-you ("thx!!", "thank you so much", "gracias").
_THANKS = re.compile(
    r"^(?:(?:ok|okay|cool|nice|great|awesome|wow)[,!.]?\s+)?(?:thanks?|thank (?:you|u)|thx|ty|tysm|gracias|merci|danke|obrigad[oa])"
    r"(?:\s+(?:so much|very much|a lot|a bunch|man|bro|bot))?[\s!.]*$"
)
# A change of size and nothing else ("can u make it bigger"): the print can do that.
_RESIZE = re.compile(
    r"^(?:(?:can|could|would|pls|please) (?:(?:you|u) )?(?:(?:pls|please) )?)?(?:make |scale |get )?(?:it |this |that |the model )?"
    r"(?:a (?:bit|little|lot) |much )?(?:bigger|larger|taller|smaller|shorter)(?:,? (?:pls|please))?[\s!?.]*$"
)
# Text that starts like a description of a thing to make.
_DESCRIPTION_START = re.compile(
    r"^(?:(?:hey|hi|hello|ok|okay|yo|so|pls|please)[,!]?\s+)*"
    r"(?:a|an|the|some|one|two)\s+\w|^(?:(?:can|could|would) you (?:please )?)?(?:make|create|build|generate|model|design|sculpt|forge)(?: me| us)? (?:a|an|some)\b"
    r"|\b3d (?:model|version) of\b"
)
# Words that point at the model already made. "that" is left out: in "a robot that commands an
# army" it starts a clause, not a reference.
_POINTER = re.compile(r"\b(it|its|it's|this|him|her|them|my model|the model|the [a-z-]+ one)\b")
# Requests that act on the last model.
_MODEL_ACTIONS = ("stylize", "iterate", "animate", "print", "game_ready", "rig", "poster", "ar")
# Words a bare command may contain; anything else left over means the text names a new thing.
_COMMAND_WORDS = {
    "please", "pls", "plz", "now", "can", "you", "could", "would", "make", "do", "try", "give", "me", "a", "an", "in",
    "as", "style", "version", "look", "again", "another", "different", "new", "other", "one", "thanks", "thank",
    "print", "printable", "stl", "3d", "animate", "animated", "dance", "dancing", "walk", "walking", "run", "running",
    "wave", "waving", "jump", "jumping", "idle", "rig", "rigged", "ar", "poster", "game", "ready", "game-ready",
    "lod", "lods", "for", "unity", "unreal", "godot", "mm", "cm", "inch", "inches", "tall", "high", "at", "with",
    "base", "to", "like", "and", "low", "poly", "low-poly", "lowpoly", "clay", "realistic", "real", "cartoon", "toon",
    "pixar", "anime", "voxel", "lego", "brick", "voronoi", "toy", "statue", "plush", "marble",
}


# Words that name nothing on their own: "a", "the one", "pls make it".
_FILLER = {
    "a", "an", "the", "some", "one", "two", "my", "me", "it", "its", "this", "that", "these", "those", "pls", "plz",
    "please", "make", "do", "can", "could", "you", "u", "i", "want", "like", "of", "and", "or", "to", "for", "with",
    "in", "as", "now", "just", "lol", "ok", "okay", "hmm", "um", "uh", "so", "yes", "no", "what", "why", "how",
}


def _names_a_thing(lowered: str) -> bool:
    """At least one word that could name a thing: "mug", "a cat" and "a gun" do; "a", "the one" and
    "?!" don't. The welcome message suggests "a mug", so single nouns must get through (to the
    safety check, which refuses "a gun" as a weapon)."""
    return any(w not in _FILLER for w in re.findall(r"[a-z][a-z'-]*[a-z]|[a-z]{2,}", lowered))


# Words that may sit around a style name in a bare style pick: "clay please", "the plush one",
# "go with low poly", "number 2", "make it realistic".
_STYLE_PICK_WORDS = {
    "please", "pls", "plz", "the", "a", "an", "one", "style", "make", "it", "in", "as", "go", "with", "lets", "let's",
    "do", "i", "want", "like", "pick", "choose", "option", "number", "ok", "okay", "yes", "that", "is", "fine",
    "looks", "good", "sounds", "would", "be", "try", "for", "me", "version", "thanks", "thank", "you",
}


def _only_style(lowered: str) -> bool:
    """True when the message is a style and nothing else ("clay", "2", "low poly please")."""
    if styles.find(lowered) is None:
        return False
    rest = lowered
    for style in styles.STYLES:
        for alias in sorted((style.label.lower(), *style.aliases), key=len, reverse=True):
            rest = re.sub(r"(?<![a-z])" + re.escape(alias) + r"(?![a-z])", " ", rest)
    return all(w in _STYLE_PICK_WORDS or w.isdigit() for w in re.findall(r"[a-z0-9']+", rest))


def _only_command(lowered: str) -> bool:
    words = re.findall(r"[a-z0-9-]+", lowered)
    return bool(words) and all(w in _COMMAND_WORDS or w.isdigit() or re.fullmatch(r"\d+(?:mm|cm)", w) for w in words)


# The parser's style names (forge_bot/intent/schema.py) that match one of this bot's styles.
_STYLE_MAP = {
    "realistic": styles.BY_ID["real"],
    "clay": styles.BY_ID["clay"],
    "lowpoly": styles.BY_ID["lowpoly"],
    "cartoon": styles.BY_ID["toy"],
    "pixar": styles.BY_ID["toy"],
}
# What an animation shows for each motion the parser knows ("dance" keeps its own wording).
_MOTION_ACTION = {
    "walk": "walks forward a few steps",
    "run": "runs in place",
    "wave": "waves hello",
    "jump": "jumps happily",
    "idle": "stands and looks around",
}


def _without_style_words(caption: str) -> str:
    """The caption minus style words, so "toy" alone needs no paid check but "toy <celebrity name>" does."""
    words = []
    for w in caption.split():
        if styles.find(w) is None and w.lower() not in ("please", "make", "it", "a", "as", "in", "style"):
            words.append(w)
    return " ".join(words).strip()


def _name_from_caption(caption: str) -> str:
    """'this is Biscuit' / 'my dog Biscuit' -> 'Biscuit'. Only short captions become names."""
    m = re.search(r"(?:named|called|this is|meet|name is)\s+([A-Za-z][\w' -]{0,30})", caption, flags=re.I)
    if m:
        return textfilter.clean_name(m.group(1).split(",")[0])
    words = caption.strip().split()
    if 1 <= len(words) <= 3 and all(w[:1].isupper() for w in words):
        return textfilter.clean_name(caption)
    return ""
