"""Identities and a simulated human user for the X Chat simulator.

`make_identity` does what a real bot's first-time setup does (docs.x.com/xchat/bots.md):
chatxdk `generate_keypairs`, register the public key, `export_keys`. The returned blob is what
CHAT_PRIVATE_KEYS_B64 holds in production.
"""

from __future__ import annotations

import base64
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from chat_xdk import Chat

from forge_bot.store import Store
from forge_bot.xchat.api import XApi, hyphen
from forge_bot.xchat.crypto import Crypto, canonical
from forge_bot.xchat.transport import Media, Outbound, Transport
from sim import thrift
from sim.server import Event, SimServer


@dataclass
class Identity:
    user_id: str
    handle: str
    token: str
    blob_b64: str
    version: str
    record: dict[str, Any]


def make_identity(sim: SimServer, user_id: str, handle: str, token: str | None = None,
                  connected_apps: list[dict[str, Any]] | None = None) -> Identity:
    chat = Chat()
    reg = chat.generate_keypairs().public_key
    record = {
        "public_key_version": "1",
        "public_key": reg.public_key,
        "signing_public_key": reg.signing_public_key,
        "identity_public_key_signature": reg.identity_public_key_signature,
    }
    if connected_apps:
        record["connected_apps"] = connected_apps
    token = token or f"tok-{handle}"
    sim.state.add_user(user_id, handle, token, [record])
    blob = base64.b64encode(bytes(chat.export_keys())).decode()
    return Identity(user_id, handle, token, blob, "1", record)


@dataclass
class Received:
    text: str
    media: list[dict[str, Any]] = field(default_factory=list)  # {kind, filename, data}
    quick_reply: dict[str, Any] | None = None
    ctas: list[dict[str, str]] | None = None
    sequence_id: str = ""


class SimUser:
    """A person chatting with the bot, using real chatxdk crypto over the simulator's HTTP API."""

    def __init__(self, sim: SimServer, ident: Identity, bot_user_id: str, workdir: Path) -> None:
        self.sim = sim
        self.ident = ident
        self.bot_user_id = bot_user_id
        self.api = XApi(sim.url, ident.token)
        self.crypto = Crypto.from_blob(ident.blob_b64, ident.user_id, ident.version)
        self.store = Store(workdir / f"peer-{ident.user_id}.sqlite")
        self.transport = Transport(self.api, self.crypto, self.store, ident.user_id, workdir / "peer-tmp")
        self.conv = hyphen(canonical(f"{ident.user_id}:{bot_user_id}"))
        self._seen: set[str] = set()

    # -- sending -------------------------------------------------------------------------

    def send_request_text(self, text: str) -> None:
        """A stranger's first DM: a plain-text message request (text only)."""
        state = self.sim.state
        conv = state.conversation(self.ident.user_id, self.bot_user_id)
        with state.lock:
            conv.request_from = self.ident.user_id
            conv.accepted_by.add(self.ident.user_id)
        now = int(time.time() * 1000)
        seq = state.next_seq()
        encoded = thrift.envelope(
            thrift.plaintext_message_detail(text), sequence_id=seq, message_id=str(uuid.uuid4()),
            sender_id=self.ident.user_id, conversation_id=conv.id, created_at_msec=now,
        )
        state.append(conv, Event(seq, self.ident.user_id, conv.id, now, encoded, "request"), request=True)

    def send_text(self, text: str, *, selection: tuple[str, str] | None = None) -> None:
        qr = None
        if selection:
            qr = {"response": {"options": {"request_id": selection[0], "selected_option_id": selection[1]}}}
        self._sync_keys()
        self.transport.send(self.conv, Outbound(text=text, quick_reply=qr))

    def send_photo(self, image: bytes, caption: str = "", filename: str = "photo.jpg") -> None:
        import io

        from PIL import Image

        w, h = Image.open(io.BytesIO(image)).size
        self._sync_keys()
        self.transport.send(self.conv, Outbound(text=caption, media=[Media("image", image, filename, w, h)]))

    def choose(self, received: Received, option_id: str) -> None:
        """Tap a quick-reply option the bot offered."""
        req = ((received.quick_reply or {}).get("request") or {}).get("options") or {}
        label = next((o.get("label") for o in req.get("options") or [] if o.get("id") == option_id), option_id)
        self.send_text(str(label), selection=(str(req.get("id")), option_id))

    def _sync_keys(self) -> None:
        doc = self.api.events(self.conv, max_results=20)
        key_events = list((doc.get("meta") or {}).get("conversation_key_events") or [])
        if key_events:
            self.crypto.remember_key_events(self.conv, key_events)
            self.crypto.decrypt(key_events)

    # -- reading -------------------------------------------------------------------------

    def inbox(self) -> list[Received]:
        """New messages from the bot, oldest first, with media decrypted."""
        doc = self.api.events(self.conv, max_results=100)
        rows = [r for r in doc.get("data") or [] if r.get("sender_id") == self.bot_user_id]
        key_events = list((doc.get("meta") or {}).get("conversation_key_events") or [])
        rows = [r for r in reversed(rows) if r["id"] not in self._seen]
        if not rows:
            return []
        self.crypto.remember_key_events(self.conv, key_events)
        result = self.crypto.decrypt(key_events + [r["encoded_event"] for r in rows])
        by_b64 = {item.get("original_b64"): item for item in result["events"]}
        out: list[Received] = []
        for r in rows:
            self._seen.add(r["id"])
            item = by_b64.get(r["encoded_event"])
            if not item or item["event"].get("type") != "Message":
                continue
            ev = item["event"]
            assert ev.get("verified") is True, "bot message failed signature verification"
            content = ev.get("content") or {}
            received = Received(
                text=str(content.get("text") or ""),
                quick_reply=content.get("quick_reply"),
                ctas=content.get("ctas"),
                sequence_id=r["id"],
            )
            for att in content.get("attachments") or []:
                m = att.get("media") or {}
                cipher = self.api.media_download(self.conv, m["media_hash_key"])
                plain = self.crypto.decrypt_file(cipher, item["original_b64"], self.conv, m["media_hash_key"])
                received.media.append({"kind": str(m.get("type")).lower(), "filename": m.get("filename"),
                                       "data": plain, "duration_ms": m.get("duration_millis"),
                                       "width": (m.get("dimensions") or {}).get("width"),
                                       "height": (m.get("dimensions") or {}).get("height")})
            out.append(received)
        return out

    def wait_for(self, predicate, timeout: float = 30.0, poll: float = 0.1) -> list[Received]:
        """Collect bot messages until `predicate(all_so_far)` is true."""
        got: list[Received] = []
        deadline = time.time() + timeout
        while time.time() < deadline:
            got.extend(self.inbox())
            if predicate(got):
                return got
            time.sleep(poll)
        raise TimeoutError(f"bot did not answer in {timeout}s; got {[g.text[:60] for g in got]}")
