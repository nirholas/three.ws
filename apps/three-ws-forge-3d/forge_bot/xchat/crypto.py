"""chatxdk 0.8.4 wrapper: identity, decrypt, encrypt with per-message file keys, key changes.

Pinned to chatxdk 0.8.4 because (per xdevplatform/xchat-grokbot-helper):
  * 0.7+ reads per-message keys (contents_encryption_version 1), which X clients send;
  * 0.8+ includes connected-app key copies in key uploads (otherwise X answers
    400 INVALID_PARTICIPANT_KEY_LIST for users who answer through a connected app);
  * 0.7 renamed event fields (`conversation_key_version`, `target_message_sequence_id`).

Facts verified against chatxdk 0.8.4 in tests/test_crypto.py:
  * `media_type` is an int: 1 image, 2 gif, 3 video, 4 audio, 5 file, 6 svg.
  * Several attachments must all be image/gif/video; any other attachment (a file) must be
    the message's only attachment.
  * A file is encrypted from its message (EncryptFileParams(file, event_b64, media_hash_key)),
    so the upload is initialized first, the message built next, the file encrypted last.
"""

from __future__ import annotations

import base64
import functools
import logging
import threading
from dataclasses import dataclass
from typing import Any, Callable

import chat_xdk
from chat_xdk import (
    Chat,
    ConversationKeyChangeParams,
    DecryptEventsParams,
    DecryptFileParams,
    EncryptFileParams,
    EncryptMessageParams,
    ImportKeysParams,
    RecoverSendParams,
    SetIdentityParams,
)

logger = logging.getLogger("forge.crypto")

PINNED_CHATXDK = "0.8.4"
MEDIA_TYPES = {"image": 1, "gif": 2, "video": 3, "audio": 4, "file": 5, "svg": 6}
GROUPABLE = {"image", "gif", "video"}


def canonical(conversation_id: str) -> str:
    """1:1 ids as events carry them: two user ids, numerically ordered, colon-joined."""
    if conversation_id.startswith("g"):
        return conversation_id
    parts = conversation_id.replace("-", ":").split(":")
    if len(parts) == 2 and all(p.isdigit() for p in parts):
        a, b = sorted(parts, key=lambda p: (len(p), p))
        return f"{a}:{b}"
    return conversation_id


@dataclass
class Prepared:
    """A message encrypted and ready to send, plus what its files need."""

    payload: Any  # chat_xdk.SendPayload
    key: bytes | None
    key_version: str | None


def _locked(fn):
    """Serialize every use of the shared chatxdk Chat (delivery, dispatcher and worker threads)."""

    @functools.wraps(fn)
    def wrapper(self, *args, **kwargs):
        with self._lock:
            return fn(self, *args, **kwargs)

    return wrapper


class Crypto:
    def __init__(self, chat: Chat, bot_user_id: str, signing_key_version: str) -> None:
        self._lock = threading.RLock()
        self.chat = chat
        self.bot_user_id = bot_user_id
        self.version = signing_key_version
        self.chat.set_identity(SetIdentityParams(bot_user_id, signing_key_version))
        self.chat.set_cache_keys(True)
        self._keys: dict[str, dict[str, bytes]] = {}
        self._key_events: dict[str, list[str]] = {}
        version = getattr(chat_xdk, "__version__", "")
        if version and version != PINNED_CHATXDK:
            logger.warning("chatxdk_version_unpinned", extra={"fields": {"have": version, "want": PINNED_CHATXDK}})

    @classmethod
    def from_blob(cls, blob_b64: str, bot_user_id: str, signing_key_version: str) -> Crypto:
        chat = Chat()
        chat.import_keys(ImportKeysParams(base64.b64decode(blob_b64), signing_key_version=signing_key_version))
        return cls(chat, bot_user_id, signing_key_version)

    @classmethod
    def from_pin(cls, juicebox_config_json: str, pin: str, bot_user_id: str, signing_key_version: str) -> Crypto:
        chat = Chat(juicebox_config_json)
        chat.unlock(pin)
        return cls(chat, bot_user_id, signing_key_version)

    @_locked
    def fingerprint(self) -> str:
        return str(self.chat.get_public_key_fingerprint())

    @_locked
    def set_key_resolver(self, fetch: Callable[[str], list[dict[str, Any]]]) -> None:
        """Let chatxdk fetch senders' and recipients' public keys on demand."""

        def hook(user_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
            out: dict[str, list[dict[str, Any]]] = {}
            for uid in user_ids:
                records = fetch(str(uid))
                if records:
                    out[str(uid)] = records
            return out

        self.chat.set_resolve_public_keys(hook)

    @_locked
    def refresh_public_keys(self, records: dict[str, list[dict[str, Any]]]) -> None:
        self.chat.add_public_keys(records)

    # -- inbound --------------------------------------------------------------------------

    @_locked
    def decrypt(self, events_b64: list[str]) -> dict[str, Any]:
        """Decrypt a batch (key-change events first). Verified events only; the rest are errors."""
        if not events_b64:
            return {"events": [], "errors": {}}
        result = self.chat.decrypt_events(DecryptEventsParams(list(events_b64)))
        keys = result.get("conversation_keys") or {}
        for conv, by_version in (keys.get("keys_by_conversation") or {}).items():
            self._keys.setdefault(canonical(conv), {}).update(by_version)
        events: list[dict[str, Any]] = []
        for item in result.get("events") or []:
            event = dict(item.get("event") or {})
            if event.get("type") == "KeyChange" and item.get("original_b64"):
                conv = canonical(str(event.get("conversation_id") or ""))
                self._key_events.setdefault(conv, [])
                if item["original_b64"] not in self._key_events[conv]:
                    self._key_events[conv].append(item["original_b64"])
            events.append({"event": event, "original_b64": item.get("original_b64")})
        for index, change in (result.get("unverified_key_changes") or {}).items():
            logger.warning("unverified_key_change", extra={"fields": {"index": index, "reason": change.get("reason")}})
        return {"events": events, "errors": dict(result.get("errors") or {})}

    @_locked
    def remember_key_events(self, conversation_id: str, events_b64: list[str]) -> None:
        conv = canonical(conversation_id)
        bucket = self._key_events.setdefault(conv, [])
        for e in events_b64:
            if e not in bucket:
                bucket.append(e)

    @_locked
    def conversation_keys(self, conversation_id: str) -> dict[str, bytes]:
        return dict(self._keys.get(canonical(conversation_id), {}))

    @_locked
    def decrypt_file(self, ciphertext: bytes, message_original_b64: str, conversation_id: str, hash_key: str) -> bytes:
        return self.chat.decrypt_file(
            DecryptFileParams(ciphertext, message_original_b64, self.conversation_keys(conversation_id), hash_key)
        )

    # -- outbound -------------------------------------------------------------------------

    @_locked
    def has_key(self, conversation_id: str) -> bool:
        return bool(self._keys.get(canonical(conversation_id)))

    @_locked
    def prepare_key_change(self, conversation_id: str) -> dict[str, Any]:
        """A new conversation key for a 1:1 thread (first contact or rotation).

        Returns the prepared change; its `request_body` goes to POST .../keys as is, and it
        includes connected-app copies when a participant answers through a connected app.
        """
        prep = self.chat.prepare_conversation_key_change(
            ConversationKeyChangeParams(conversation_id=canonical(conversation_id))
        )
        key, version = prep.get("conversation_key"), prep.get("conversation_key_version")
        if key and version:
            self._keys.setdefault(canonical(conversation_id), {})[str(version)] = bytes(key)
        if prep.get("skipped_connected_apps"):
            logger.warning("connected_apps_skipped", extra={"fields": {"n": len(prep["skipped_connected_apps"])}})
        return dict(prep)

    @_locked
    def forget_key(self, conversation_id: str, version: str) -> None:
        """Drop a prepared key that X never registered."""
        self._keys.get(canonical(conversation_id), {}).pop(version, None)

    @_locked
    def encrypt(
        self,
        conversation_id: str,
        text: str,
        *,
        attachments: list[dict[str, Any]] | None = None,
        quick_reply: dict[str, Any] | None = None,
        ctas: list[dict[str, str]] | None = None,
        key: bytes | None = None,
        key_version: str | None = None,
    ) -> Prepared:
        kwargs: dict[str, Any] = {}
        if attachments:
            kwargs["attachments"] = attachments
        if quick_reply:
            kwargs["quick_reply"] = quick_reply
        if ctas:
            kwargs["ctas"] = ctas
        if key is not None and key_version:
            kwargs["conversation_key"] = key
            kwargs["conversation_key_version"] = key_version
        else:
            latest = self._latest(conversation_id)
            if latest:
                kwargs["conversation_key_version"], kwargs["conversation_key"] = latest
        entities = _entities(text)
        if entities:
            kwargs["entities"] = entities
        payload = self.chat.encrypt_message(EncryptMessageParams(canonical(conversation_id), text, **kwargs))
        return Prepared(payload, kwargs.get("conversation_key"), kwargs.get("conversation_key_version"))

    @_locked
    def encrypt_file(self, prepared: Prepared, data: bytes, hash_key: str) -> bytes:
        kwargs: dict[str, Any] = {}
        if prepared.key is not None and prepared.key_version:
            kwargs = {"conversation_key": prepared.key, "conversation_key_version": prepared.key_version}
        return self.chat.encrypt_file(EncryptFileParams(data, prepared.payload.event_b64, hash_key, **kwargs))

    @_locked
    def recover(self, conversation_id: str, problem: str, public_keys: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
        """What to do after a send problem: re-encrypt under a newer key, or rotate the key."""
        conv = canonical(conversation_id)
        records = [
            {"key_version": None, "conversation_id": conv, "encoded_event": e} for e in self._key_events.get(conv, [])
        ]
        params = RecoverSendParams(
            conv,
            chat_xdk.SendProblem(problem),
            conversation_keys=records or None,
            public_keys=public_keys or None,
            sender_id=self.bot_user_id,
            signing_key_version=self.version,
        )
        recovery = dict(self.chat.recover_send(params))
        change = recovery.get("key_change")
        if change and change.get("conversation_key") and change.get("conversation_key_version"):
            self._keys.setdefault(conv, {})[str(change["conversation_key_version"])] = bytes(change["conversation_key"])
        return recovery

    @_locked
    def _latest(self, conversation_id: str) -> tuple[str, bytes] | None:
        keys = self._keys.get(canonical(conversation_id)) or {}
        if not keys:
            return None
        version = max(keys, key=lambda v: int(v) if str(v).isdigit() else 0)
        return str(version), keys[version]


def _entities(text: str) -> list[tuple[int, int, str]] | None:
    """Mark https links so X Chat renders them as links (UTF-16 offsets, as X apps do)."""
    import re

    spans = []
    for m in re.finditer(r"https://[^\s<>\"']+", text):
        url = m.group(0).rstrip(".,;:!?)")
        start = len(text[: m.start()].encode("utf-16-le")) // 2
        end = start + len(url.encode("utf-16-le")) // 2
        spans.append((start, end, "url"))
    return spans or None


def attachment(kind: str, hash_key: str, data: bytes, filename: str, width: int = 0, height: int = 0,
               duration_ms: int | None = None) -> dict[str, Any]:
    import hashlib

    att: dict[str, Any] = {
        "attachment_type": "media",
        "media_hash_key": hash_key,
        "filename": filename,
        # Receivers read filesize_bytes as the size of the encrypted download.
        "filesize_bytes": chat_xdk.encrypted_file_size(len(data)),
        "media_type": MEDIA_TYPES[kind],
        "width": int(width),
        "height": int(height),
        "plaintext_sha256": base64.b64encode(hashlib.sha256(data).digest()).decode(),
    }
    if duration_ms is not None:
        att["duration_millis"] = int(duration_ms)
    return att
