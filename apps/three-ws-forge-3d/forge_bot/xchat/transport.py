"""X Chat delivery: find conversations, decrypt inbound messages, send encrypted replies.

Structure follows xdevplatform/xchat-agent-skeleton's bot.py (MIT, Copyright (c) 2026 X Corp.):
activity stream for discovery (including message requests), periodic sweeps as a fallback,
decrypt -> hand off -> encrypt -> send. Updated for chatxdk 0.8.4 (per-message file keys,
connected apps, send recovery) and for message requests (accept, then key the thread).

Inbound messages are written to the store's inbox *before* they are acknowledged, so a
crash never drops or double-handles a message.
"""

from __future__ import annotations

import logging
import queue
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from forge_bot import media as media_mod
from forge_bot.http import HttpError, NetworkError
from forge_bot.log import event
from forge_bot.store import Store
from forge_bot.xchat.api import RateLimited, SendProblem, XApi, hyphen
from forge_bot.xchat.crypto import GROUPABLE, Crypto, attachment, canonical

logger = logging.getLogger("forge.transport")

RECENT_S = 30 * 60  # on first sight of a thread, only its newest inbound message within this window counts
MAX_DOWNLOAD = 16 * 1024 * 1024
POLL_EVENTS = 20  # DM event reads are billed per event (PRICE_X_EVENT_USD)
# A burst longer than one page is read page by page, but only while every event on the page is new,
# so the extra reads are paid only for messages that would otherwise be dropped.
POLL_MAX_PAGES = 5
STREAM_GRACE_S = 300.0


@dataclass
class Media:
    kind: str  # image | gif | video | file
    data: bytes
    filename: str
    width: int = 0
    height: int = 0
    duration_ms: int | None = None


@dataclass
class Outbound:
    text: str = ""
    media: list[Media] = field(default_factory=list)
    quick_reply: dict[str, Any] | None = None
    ctas: list[dict[str, str]] | None = None

    def validate(self) -> None:
        kinds = {m.kind for m in self.media}
        if len(self.media) > 1 and not kinds <= GROUPABLE:
            raise ValueError("a file must be the only attachment in its message")
        if len(self.media) > 10:
            raise ValueError("at most 10 attachments per message")


class Transport:
    def __init__(
        self,
        api: XApi,
        crypto: Crypto,
        store: Store,
        bot_user_id: str,
        tmp_dir,
        *,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
        meter: Callable[[str, int], None] | None = None,
    ) -> None:
        self.meter = meter or (lambda item, n: None)  # billed X API usage -> the spend ledger
        self.api = api
        self.crypto = crypto
        self.store = store
        self.bot_user_id = bot_user_id
        self.tmp_dir = tmp_dir
        self.clock = clock
        self.sleep = sleep
        self.stream_enabled = False
        self._discovered: queue.Queue[dict[str, Any]] = queue.Queue()
        self._cool_until: dict[str, float] = {}
        self._next_sweep = 0.0
        self._updated: dict[str, str] = {}
        self._keys_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
        self._send_lock = threading.Lock()
        self._stream_seen: dict[str, float] = {}
        self._last_version: dict[str, str] = {}
        self.crypto.set_key_resolver(self.public_keys)

    # -- helpers --------------------------------------------------------------------------

    def public_keys(self, user_id: str) -> list[dict[str, Any]]:
        cached = self._keys_cache.get(user_id)
        if cached and self.clock() - cached[0] < 300:
            return cached[1]
        records = self.api.public_keys(user_id)
        self._keys_cache[user_id] = (self.clock(), records)
        return records

    def _cooling(self, key: str = "global") -> bool:
        return self.clock() < self._cool_until.get(key, 0.0)

    def _cool(self, err: RateLimited, key: str = "global") -> None:
        self._cool_until[key] = max(self._cool_until.get(key, 0.0), self.clock() + err.retry_after)
        event(logger, "rate_limited", logging.WARNING, where=err.where, retry_after=round(err.retry_after))

    def peer_of(self, conversation_id: str) -> str:
        parts = canonical(conversation_id).split(":")
        others = [p for p in parts if p != self.bot_user_id]
        return others[0] if others else ""

    # -- discovery ------------------------------------------------------------------------

    def note_activity(self, doc: dict[str, Any]) -> None:
        """Called by the activity-stream thread for each event; cheap and non-blocking."""
        data: dict[str, Any] = doc["data"] if isinstance(doc.get("data"), dict) else doc
        payload = data.get("payload")
        if not isinstance(payload, dict):
            return
        if not payload.get("conversation_id") and not payload.get("sender_id"):
            return
        self._discovered.put(
            {
                "event_type": str(data.get("event_type") or ""),
                "event_uuid": str(data.get("event_uuid") or ""),
                "payload": payload,
            }
        )

    def pending(self) -> bool:
        return not self._discovered.empty()

    def tick(self, sweep_every: float) -> None:
        """One delivery pass: drain stream events, then sweep the inbox when due."""
        while True:
            try:
                item = self._discovered.get_nowait()
            except queue.Empty:
                break
            try:
                self._handle_stream_item(item)
            except RateLimited as err:
                self._cool(err)
                self._discovered.put(item)
                break
            except Exception:  # noqa: BLE001
                logger.exception("stream_item_failed")
        if self._cooling() or self.clock() < self._next_sweep:
            return
        self._next_sweep = self.clock() + sweep_every
        try:
            self.sweep()
        except RateLimited as err:
            self._cool(err)

    def _handle_stream_item(self, item: dict[str, Any]) -> None:
        payload = item["payload"]
        conv = hyphen(str(payload.get("conversation_id") or ""))
        sender = str(payload.get("sender_id") or "")
        if item.get("event_uuid") and conv and self.store.seen(conv, "uuid:" + item["event_uuid"]):
            return
        if not conv and sender and sender != self.bot_user_id:
            conv = hyphen(canonical(f"{sender}:{self.bot_user_id}"))
        if not conv:
            return
        encoded = payload.get("encoded_event")
        if encoded and self.store.bootstrapped(conv):
            key_events = payload.get("conversation_key_change_event")
            key_events = key_events if isinstance(key_events, list) else ([key_events] if key_events else [])
            self.ingest(
                conv,
                [
                    {
                        "id": str(payload.get("id") or ""),
                        "sender_id": sender,
                        "encoded_event": encoded,
                        "created_at": payload.get("created_at"),
                    }
                ],
                key_events,
                is_request=bool(payload.get("is_message_request")),
                stream=True,
            )
        else:
            self.poll(conv, is_request=bool(payload.get("is_message_request")))
        # Only once the item is fully handled may the sweep treat this thread as covered.
        self._stream_seen[conv] = self.clock()
        if item.get("event_uuid"):
            self.store.mark_seen(conv, "uuid:" + item["event_uuid"])

    def sweep(self) -> None:
        """List the primary inbox; poll threads that changed since the last sweep."""
        doc = self.api.conversations()
        changed: list[tuple[str, str]] = []
        for row in doc.get("data") or []:
            if not isinstance(row, dict):
                continue
            conv = hyphen(str(row.get("id") or row.get("conversation_id") or ""))
            if not conv or conv.startswith("g"):
                continue  # groups are out of scope: the bot works 1:1
            updated = str(row.get("updated_at") or "")
            # With the activity stream on, the sweep is a safety net: skip threads the stream
            # reported recently, since DM event reads are billed per event.
            recently_streamed = self.stream_enabled and self.clock() - self._stream_seen.get(conv, -1e9) < STREAM_GRACE_S
            if (self._updated.get(conv) != updated or not updated) and not recently_streamed:
                changed.append((conv, updated))
            elif recently_streamed:
                self._updated[conv] = updated
        for conv, updated in changed:
            if self._cooling():
                return
            try:
                self.poll(conv)
            except RateLimited:
                raise
            except Exception:  # noqa: BLE001 - one bad thread must not hide the others
                logger.warning("poll_failed", exc_info=True)
                continue  # not recorded as seen: the next sweep polls it again
            self._updated[conv] = updated  # recorded only after a successful poll
            self.sleep(0.2)

    def poll(self, conversation_id: str, *, is_request: bool = False) -> None:
        conv = hyphen(conversation_id)
        first_time = not self.store.bootstrapped(conv)
        doc = self.api.events(conv, max_results=POLL_EVENTS)
        rows = [r for r in (doc.get("data") or []) if isinstance(r, dict)]
        key_events = list((doc.get("meta") or {}).get("conversation_key_events") or [])
        page, pages = rows, 1
        # First sight answers only the newest message, so older pages are never needed then.
        while not first_time and pages < POLL_MAX_PAGES and page:
            token = (doc.get("meta") or {}).get("next_token")
            if not token or any(self.store.seen(conv, str(r.get("id") or "")) for r in page):
                break
            doc = self.api.events(conv, max_results=POLL_EVENTS, pagination_token=str(token))
            page = [r for r in (doc.get("data") or []) if isinstance(r, dict)]
            rows += page
            key_events += [k for k in (doc.get("meta") or {}).get("conversation_key_events") or [] if k not in key_events]
            pages += 1
        self.ingest(conv, rows, key_events, bootstrap=first_time, is_request=is_request)
        if first_time:
            self.store.set_bootstrapped(conv)

    # -- inbound --------------------------------------------------------------------------

    def ingest(
        self,
        conversation_id: str,
        rows: list[dict[str, Any]],
        key_events: list[str],
        *,
        bootstrap: bool = False,
        is_request: bool = False,
        stream: bool = False,
    ) -> int:
        """Decrypt new events and record inbound messages in the inbox. Returns how many."""
        conv = hyphen(conversation_id)
        source = "received" if stream else "event_read"
        fresh = [r for r in rows if r.get("encoded_event") and not self.store.seen(conv, str(r.get("id") or ""))]
        if fresh:
            self.meter(source, len(fresh))  # chat.received events and DM event reads are billed per event
        if not fresh and not key_events:
            return 0
        fresh.sort(key=lambda r: (str(r.get("created_at") or ""), str(r.get("id") or "")))
        self.crypto.remember_key_events(conv, key_events)
        batch = list(key_events) + [r["encoded_event"] for r in fresh]
        result = self.crypto.decrypt(batch)
        decoded: dict[str, dict[str, Any]] = {}
        by_b64 = {r["encoded_event"]: r for r in fresh}
        for item in result["events"]:
            row = by_b64.get(item.get("original_b64") or "")
            ev = item["event"]
            api_id = str((row or {}).get("id") or ev.get("sequence_id") or ev.get("id") or "")
            if api_id:
                decoded[api_id] = item
        for index in result["errors"]:
            i = int(index) - len(key_events)
            if 0 <= i < len(fresh):
                # Undecryptable or unverifiable events are never retried.
                self.store.mark_seen(conv, str(fresh[i].get("id") or ""))
        inbound = []
        for row in fresh:
            api_id = str(row.get("id") or "")
            item = decoded.get(api_id)
            if item is None:
                continue
            ev = item["event"]
            sender = str(ev.get("sender_id") or row.get("sender_id") or "")
            if ev.get("type") != "Message" or not sender or sender == self.bot_user_id:
                self.store.mark_seen(conv, api_id)
                continue
            inbound.append((api_id, sender, ev, item.get("original_b64") or row["encoded_event"], row))
        if bootstrap and inbound:
            # First sight of a thread: answer only its newest inbound message, and only if recent.
            for api_id, *_ in inbound[:-1]:
                self.store.mark_seen(conv, api_id)
            last = inbound[-1]
            created = media_mod.parse_time(last[4].get("created_at") or last[2].get("created_at_msec"))
            inbound = [last] if created is None or self.clock() - created <= RECENT_S else []
            if not inbound:
                self.store.mark_seen(conv, last[0])
        added = 0
        for api_id, sender, ev, original_b64, _row in inbound:
            request = is_request or (not ev.get("verified") and not ev.get("conversation_key_version"))
            if self._record(conv, api_id, sender, ev, original_b64, request):
                added += 1
        return added

    def _record(self, conv: str, api_id: str, sender: str, ev: dict[str, Any], original_b64: str, request: bool) -> bool:
        content: dict[str, Any] = ev["content"] if isinstance(ev.get("content"), dict) else {}
        text = str(content.get("text") or "")
        selection = None
        qr: dict[str, Any] | None = content["quick_reply"] if isinstance(content.get("quick_reply"), dict) else None
        if qr and isinstance(qr.get("response"), dict):
            opts = qr["response"].get("options") or {}
            selection = {"request_id": opts.get("request_id"), "option_id": opts.get("selected_option_id")}
        images: list[str] = []
        unsupported: list[str] = []
        for m in _attachments_of(ev, content):
            if m is None:
                unsupported.append("other")
                continue
            kind = str(m.get("type") or "").upper()
            if kind not in {"IMAGE", "GIF"}:
                unsupported.append(kind.lower() or "file")
                continue
            try:
                size = int(m.get("filesize_bytes") or 0)  # sender-controlled: parse defensively
            except (TypeError, ValueError):
                unsupported.append("unreadable")
                continue
            if size > MAX_DOWNLOAD:
                unsupported.append("too_large")
                continue
            try:
                cipher = self.api.media_download(conv, str(m.get("media_hash_key")))
                plain = self.crypto.decrypt_file(cipher, original_b64, conv, str(m.get("media_hash_key")))
                images.append(media_mod.store_upload(plain, self.tmp_dir))
            except media_mod.BadImage as err:
                unsupported.append(err.reason)
            except RateLimited:
                raise
            except Exception:  # noqa: BLE001
                logger.warning("inbound_media_failed", exc_info=True)
                unsupported.append("download_failed")
        payload = {
            "text": text[:2000],
            "images": images,
            "unsupported": unsupported,
            "selection": selection,
            "request": request,
            "created_at_msec": ev.get("created_at_msec"),
        }
        added = self.store.inbox_add(conv, api_id, sender, payload)
        if not added:
            media_mod.unlink_all(images)
        else:
            event(logger, "inbound", conv=conv, images=len(images), text_len=len(text), request=request)
        return added

    # -- outbound -------------------------------------------------------------------------

    def accept_request(self, conversation_id: str) -> None:
        try:
            self.api._call("POST", f"/2/chat/message_requests/{hyphen(conversation_id)}/accept")
            event(logger, "request_accepted", conv=hyphen(conversation_id))
        except HttpError as err:
            if err.status != 404:  # 404: nothing pending (already accepted)
                raise

    def ensure_keys(self, conversation_id: str) -> None:
        if self.crypto.has_key(conversation_id):
            return
        # A thread we have not keyed: read its latest key change first, if any.
        try:
            doc = self.api.events(hyphen(conversation_id), max_results=20)
            key_events = list((doc.get("meta") or {}).get("conversation_key_events") or [])
            if key_events:
                self.crypto.remember_key_events(conversation_id, key_events)
                self.crypto.decrypt(key_events)
        except (HttpError, NetworkError):
            logger.warning("key_lookup_failed", exc_info=True)
        if self.crypto.has_key(conversation_id):
            return
        self._upload_key(conversation_id, self.crypto.prepare_key_change(conversation_id))
        event(logger, "conversation_keyed", conv=hyphen(conversation_id))

    def _upload_key(self, conversation_id: str, change: dict[str, Any]) -> None:
        """Register a new conversation key with X. One X did not accept is dropped, so the next send starts over."""
        try:
            self.api.add_conversation_keys(
                change.get("rest_conversation_id") or hyphen(conversation_id), change["request_body"]
            )
        except Exception:
            self.crypto.forget_key(conversation_id, str(change.get("conversation_key_version")))
            raise

    def typing(self, conversation_id: str) -> None:
        try:
            self.api.typing(conversation_id)
        except Exception:  # noqa: BLE001 - a typing indicator is cosmetic
            logger.debug("typing_failed", exc_info=True)

    def send(self, conversation_id: str, out: Outbound) -> str:
        """Encrypt and send one message (uploading its media). Returns the message id."""
        out.validate()
        with self._send_lock:
            self.ensure_keys(conversation_id)
            for attempt in range(3):
                try:
                    return self._send_once(conversation_id, out)
                except SendProblem as err:
                    if attempt == 2:
                        raise
                    self._recover(conversation_id, err.problem)
            raise RuntimeError("unreachable")

    def _send_once(self, conversation_id: str, out: Outbound) -> str:
        conv = hyphen(conversation_id)
        uploads = []
        attachments = []
        for m in out.media:
            from chat_xdk import encrypted_file_size

            session_id, hash_key = self.api.media_initialize(conv, encrypted_file_size(len(m.data)))
            uploads.append((m, session_id, hash_key))
            attachments.append(
                attachment(m.kind, hash_key, m.data, m.filename, m.width, m.height, m.duration_ms)
            )
        prepared = self.crypto.encrypt(
            conv, out.text, attachments=attachments or None, quick_reply=out.quick_reply, ctas=out.ctas
        )
        self._last_version[conv] = str(prepared.payload.conversation_key_version or "")
        for m, session_id, hash_key in uploads:
            cipher = self.crypto.encrypt_file(prepared, m.data, hash_key)
            parts = self.api.media_append_all(conv, session_id, hash_key, cipher)
            self.api.media_finalize(conv, session_id, hash_key, parts, prepared.payload.message_id)
        body = dict(prepared.payload.request_body)
        self.api.send_message(conv, body)
        self.meter("send", 1)
        event(
            logger,
            "sent",
            conv=conv,
            media=[m.kind for m in out.media],
            bytes=sum(len(m.data) for m in out.media),
            text_len=len(out.text),
        )
        return str(prepared.payload.message_id)

    def _recover(self, conversation_id: str, problem: str) -> None:
        peer = self.peer_of(conversation_id)
        self._keys_cache.pop(peer, None)
        self._keys_cache.pop(self.bot_user_id, None)
        keys = {uid: self.public_keys(uid) for uid in (peer, self.bot_user_id) if uid}
        self.crypto.refresh_public_keys(keys)
        # Read the thread's newest key changes so a re-encrypt uses the current key.
        try:
            doc = self.api.events(hyphen(conversation_id), max_results=20)
            key_events = list((doc.get("meta") or {}).get("conversation_key_events") or [])
            self.crypto.remember_key_events(conversation_id, key_events)
            self.crypto.decrypt(key_events)
        except (HttpError, NetworkError):
            logger.warning("recover_key_refresh_failed", exc_info=True)
        latest = self.crypto._latest(conversation_id)
        used = self._last_version.get(hyphen(conversation_id), "")
        if problem == "conversation_key_out_of_date" and latest and latest[0] != used:
            # The thread's newer key is now known: re-encrypting under it is the whole fix.
            event(logger, "send_recovered", conv=hyphen(conversation_id), problem=problem, action="reencrypt")
            return
        recovery = self.crypto.recover(conversation_id, problem, keys)
        action = str(getattr(recovery.get("action"), "value", recovery.get("action")))
        change = recovery.get("key_change")
        if action == "rotate_key" and change:
            self._upload_key(conversation_id, change)
        event(logger, "send_recovered", conv=hyphen(conversation_id), problem=problem, action=action)


def _attachments_of(ev: dict[str, Any], content: dict[str, Any]) -> list[dict[str, Any] | None]:
    """The media of a decrypted message, whichever shape it arrived in: `content.attachments[].media`
    or a top-level `attachments` list, wrapped in `media` or flat.
    Duplicates by media_hash_key are dropped; None marks an attachment that is
    not media at all."""
    out: list[dict[str, Any] | None] = []
    seen: set[str] = set()
    nested = list(content.get("attachments") or [])
    raw = nested + list(ev.get("attachments") or [])
    for i, att in enumerate(raw):
        m = None
        if isinstance(att, dict):
            m = att.get("media") if isinstance(att.get("media"), dict) else (att if att.get("media_hash_key") else None)
        if m is None:
            if i < len(nested):
                out.append(None)  # something sent in the message that is not media
            continue  # a top-level entry that is not media (a link card, say) is not the sender's attachment
        key = str(m.get("media_hash_key") or "")
        if key and key in seen:
            continue
        seen.add(key)
        out.append(m)
    return out
