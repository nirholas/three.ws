"""X API v2 calls the bot makes: users, public keys, chat, chat media, activity stream.

Derived from xdevplatform/xchat-agent-skeleton (MIT, Copyright (c) 2026 X Corp.), rewritten
against plain HTTP so every call is testable against the local simulator in sim/.

Conversation id forms (from xchat-grokbot-helper): REST paths take a 1:1 id in its hyphen
form (`111-222`); the chat media upload bodies take the colon form (`111:222`).
"""

from __future__ import annotations

import base64
import json
import logging
import re
import time
from typing import Any, Iterator
from urllib.parse import quote, urlencode, urlparse

from forge_bot.http import HttpError, NetworkError, request

logger = logging.getLogger("forge.x_api")

PUBLIC_KEY_FIELDS = (
    "public_key,public_key_version,signing_public_key,identity_public_key_signature,"
    "connected_apps,juicebox_config"
)
EVENT_FIELDS = "conversation_id,created_at,encoded_event,id,sender_id"
APPEND_BYTES = 4 * 1024 * 1024  # helper: parts of at most 4 MiB


class RateLimited(Exception):
    def __init__(self, retry_after: float, where: str) -> None:
        self.retry_after = retry_after
        self.where = where
        super().__init__(f"rate limited at {where}; retry in {retry_after:.0f}s")


class SendProblem(Exception):
    """A send the X API refused because keys moved: recipient-key-changed or key out of date."""

    def __init__(self, problem: str, where: str) -> None:
        self.problem = problem
        self.where = where
        super().__init__(f"{problem} at {where}")


def hyphen(conversation_id: str) -> str:
    return conversation_id.replace(":", "-")


def colon(conversation_id: str) -> str:
    return conversation_id.replace("-", ":") if not conversation_id.startswith("g") else conversation_id


def _problem(err: HttpError) -> str:
    doc = err.json()
    if not isinstance(doc, dict):
        return ""
    candidates = [doc.get("type"), doc.get("title")]
    for item in doc.get("errors") or []:
        if isinstance(item, dict):
            candidates.extend([item.get("type"), item.get("title"), item.get("code")])
    text = " ".join(str(c) for c in candidates if c)
    if "recipient-key-changed" in text or "RecipientKeyChanged" in text:
        return "recipient_key_changed"
    if "conversation-key-out-of-date" in text or "NonLatestKeyVersion" in text or "key-out-of-date" in text:
        return "conversation_key_out_of_date"
    return ""


class XApi:
    def __init__(self, base_url: str, user_token: str, bearer_token: str = "", timeout: float = 30.0) -> None:
        self.base = base_url.rstrip("/")
        self._user = user_token
        self._bearer = bearer_token
        self.timeout = timeout

    # -- core ------------------------------------------------------------------------------

    def _call(self, method: str, path: str, body: Any = None, *, app: bool = False, raw: bool = False,
              max_bytes: int = 64 * 1024 * 1024) -> Any:
        token = self._bearer if app else self._user
        where = f"{method} {path.split('?', 1)[0]}"
        try:
            resp = request(
                method,
                self.base + path,
                headers={"Authorization": f"Bearer {token}"},
                json_body=body,
                timeout=self.timeout,
                where=where,
                max_bytes=max_bytes,
            )
        except HttpError as err:
            if err.status == 429:
                raise RateLimited(err.retry_after(), where) from None
            problem = _problem(err) if err.status in (400, 409) else ""
            if problem:
                raise SendProblem(problem, where) from None
            logger.warning("x_api_error", extra={"fields": {"where": where, "status": err.status}})
            raise
        if raw:
            return resp.body
        return resp.json()

    # -- users and keys -------------------------------------------------------------------

    def me(self) -> str:
        doc = self._call("GET", "/2/users/me")
        return str((doc.get("data") or {}).get("id") or "")

    def user_id_for(self, handle_or_id: str) -> str:
        value = handle_or_id.strip().lstrip("@")
        if value.isdigit():
            return value
        doc = self._call("GET", f"/2/users/by/username/{quote(value)}")
        uid = str((doc.get("data") or {}).get("id") or "")
        if not uid:
            raise RuntimeError("could not resolve handle")
        return uid

    def public_keys(self, user_id: str) -> list[dict[str, Any]]:
        doc = self._call("GET", f"/2/users/{quote(user_id)}/public_keys?public_key.fields={PUBLIC_KEY_FIELDS}")
        data = doc.get("data") or []
        return [d for d in (data if isinstance(data, list) else [data]) if isinstance(d, dict)]

    # -- public posts ---------------------------------------------------------------------

    def post_photo_urls(self, post_id: str) -> list[str]:
        """Photo URLs of a public post (GET /2/tweets/{id} with the media expansion). A private,
        deleted or missing post, or one without photos, gives an empty list."""
        if not re.fullmatch(r"\d{5,25}", str(post_id or "")):
            return []
        qs = urlencode({"expansions": "attachments.media_keys", "media.fields": "type,url"})
        doc = self._call("GET", f"/2/tweets/{post_id}?{qs}", app=bool(self._bearer))
        if not doc.get("data"):
            return []
        keys = set(((doc["data"].get("attachments") or {}).get("media_keys")) or [])
        media = (doc.get("includes") or {}).get("media") or []
        return [str(m["url"]) for m in media if m.get("media_key") in keys and m.get("type") == "photo" and m.get("url")]

    def fetch_post_photo(self, url: str, max_bytes: int = 16 * 1024 * 1024) -> bytes:
        """The bytes of a post photo, only from X's media host (or this API's own host, the
        simulator): a post can never make the bot fetch an arbitrary address."""
        host = urlparse(url).hostname or ""
        own = urlparse(self.base).hostname or ""
        if not ((url.startswith("https://") and host == "pbs.twimg.com") or (host and host == own)):
            raise ValueError("not an X media URL")
        return request("GET", url, timeout=self.timeout, max_bytes=max_bytes, where="GET post photo",
                       follow_redirects=False).body

    # -- conversations --------------------------------------------------------------------

    def conversations(self, pagination_token: str | None = None) -> dict[str, Any]:
        qs = {"max_results": "100", "chat_conversation.fields": "id,type,updated_at"}
        if pagination_token:
            qs["pagination_token"] = pagination_token
        return self._call("GET", f"/2/chat/conversations?{urlencode(qs)}")

    def conversation(self, conversation_id: str) -> dict[str, Any]:
        qs = urlencode({"chat_conversation.fields": "id,type,updated_at", "expansions": "participant_ids"})
        return self._call("GET", f"/2/chat/conversations/{quote(hyphen(conversation_id))}?{qs}")

    def events(self, conversation_id: str, *, max_results: int = 50, pagination_token: str | None = None) -> dict[str, Any]:
        qs = {"max_results": str(max_results), "chat_message_event.fields": EVENT_FIELDS}
        if pagination_token:
            qs["pagination_token"] = pagination_token
        return self._call("GET", f"/2/chat/conversations/{quote(hyphen(conversation_id))}/events?{urlencode(qs)}")

    def add_conversation_keys(self, conversation_id: str, body: dict[str, Any]) -> dict[str, Any]:
        clean = {k: v for k, v in body.items() if not k.startswith("_local")}
        return self._call("POST", f"/2/chat/conversations/{quote(hyphen(conversation_id))}/keys", clean)

    def send_message(self, conversation_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return self._call("POST", f"/2/chat/conversations/{quote(hyphen(conversation_id))}/messages", body)

    def typing(self, conversation_id: str) -> None:
        self._call("POST", f"/2/chat/conversations/{quote(hyphen(conversation_id))}/typing")

    # -- media ----------------------------------------------------------------------------

    def media_initialize(self, conversation_id: str, total_bytes: int) -> tuple[str, str]:
        doc = self._call(
            "POST",
            "/2/chat/media/upload/initialize",
            {"conversation_id": colon(conversation_id), "total_bytes": int(total_bytes)},
        )
        data = doc.get("data") or {}
        session_id, hash_key = str(data.get("session_id") or ""), str(data.get("media_hash_key") or "")
        if not session_id or not hash_key:
            raise RuntimeError("media initialize returned no session")
        return session_id, hash_key

    def media_append_all(self, conversation_id: str, session_id: str, hash_key: str, ciphertext: bytes) -> int:
        parts = 0
        for index, start in enumerate(range(0, len(ciphertext), APPEND_BYTES)):
            self._call(
                "POST",
                f"/2/chat/media/upload/{quote(session_id)}/append",
                {
                    "conversation_id": colon(conversation_id),
                    "media_hash_key": hash_key,
                    "segment_index": str(index),
                    "media": base64.b64encode(ciphertext[start : start + APPEND_BYTES]).decode("ascii"),
                },
            )
            parts += 1
        return max(parts, 1)

    def media_finalize(self, conversation_id: str, session_id: str, hash_key: str, num_parts: int, message_id: str) -> None:
        self._call(
            "POST",
            f"/2/chat/media/upload/{quote(session_id)}/finalize",
            {
                "conversation_id": colon(conversation_id),
                "media_hash_key": hash_key,
                "num_parts": str(num_parts),
                "message_id": message_id,
            },
        )

    def media_download(self, conversation_id: str, hash_key: str) -> bytes:
        body = self._call(
            "GET", f"/2/chat/media/{quote(hyphen(conversation_id))}/{quote(hash_key)}", raw=True,
            max_bytes=17 * 1024 * 1024,
        )
        if not isinstance(body, (bytes, bytearray)):
            raise RuntimeError("media download returned no bytes")
        return bytes(body)

    # -- activity -------------------------------------------------------------------------

    def subscribe(self, bot_user_id: str) -> None:
        for event_type in ("chat.received", "chat.conversation.join"):
            try:
                self._call(
                    "POST",
                    "/2/activity/subscriptions",
                    {"event_type": event_type, "filter": {"user_id": bot_user_id}},
                    app=bool(self._bearer),
                )
            except (HttpError, NetworkError, RateLimited) as err:
                # Already subscribed is a 4xx; anything else is retried on the next start.
                logger.info("activity_subscribe", extra={"fields": {"event": event_type, "result": type(err).__name__}})

    def activity_stream(self, *, backfill_minutes: int = 5, stop=lambda: False) -> Iterator[dict[str, Any]]:
        """Yield activity events forever, reconnecting with backoff. Needs the app bearer."""
        from urllib.request import Request, urlopen

        backoff = 2.0
        while not stop():
            url = f"{self.base}/2/activity/stream?backfill_minutes={max(0, min(5, backfill_minutes))}"
            req = Request(url, headers={"Authorization": f"Bearer {self._bearer}", "User-Agent": "xchat-forge/0.1"})  # noqa: S310 - base is a validated http(s) setting
            try:
                with urlopen(req, timeout=90) as resp:  # noqa: S310 - base is a validated http(s) setting
                    backoff = 2.0
                    for line in resp:
                        if stop():
                            return
                        line = line.strip()
                        if not line:
                            continue  # keep-alive
                        try:
                            doc = json.loads(line)
                        except ValueError:
                            continue
                        if isinstance(doc, dict):
                            yield doc
            except Exception as err:  # noqa: BLE001 - reconnect on anything
                logger.warning("activity_stream_disconnected", extra={"fields": {"kind": type(err).__name__}})
            if stop():
                return
            time.sleep(backoff)
            backoff = min(backoff * 2, 60.0)
