"""A local X Chat API simulator for end-to-end tests and the demo.

xdevplatform/playground (checked 2026-12-18) simulates X API v2 from the OpenAPI spec but has
no X Chat semantics (keys, encrypted events, chat media, message requests), so this module
implements the subset the bot uses, faithfully enough to run real chatxdk on both sides:

* events are stored in the server envelope (sim/thrift.py) and returned newest first, with
  `meta.conversation_key_events`;
* `POST .../keys` turns the posted key-change signature into a stored KeyChange event;
* `POST .../messages` rejects sends under a stale key (`conversation-key-out-of-date`) and in
  threads with no key (`encryption-required`), like the documented API;
* message requests are plain text until `POST /2/chat/message_requests/{id}/accept`;
* chat media is stored as the uploaded ciphertext; downloads return it as is;
* `GET /2/activity/stream` streams `chat.received` / `chat.sent` as newline-delimited JSON;
* `GET /2/tweets/{id}` with `expansions=attachments.media_keys` answers public posts (a private
  or missing post answers the documented not-found error object), and `GET /sim/media/{key}`
  serves their photos without a token, like X's public media host.

Gaps versus the real API are listed in docs/SIMULATOR.md.
"""

from __future__ import annotations

import base64
import json
import queue
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

from sim import thrift


def colon_id(a: str, b: str) -> str:
    x, y = sorted([a, b], key=lambda s: (len(s), s))
    return f"{x}:{y}"


@dataclass
class Event:
    sequence_id: str
    sender_id: str
    conversation_id: str  # colon form
    created_at_msec: int
    encoded: str
    kind: str  # message | key_change | request
    message_id: str = ""


@dataclass
class Conversation:
    id: str  # colon form
    members: tuple[str, str]
    events: list[Event] = field(default_factory=list)
    key_versions: list[str] = field(default_factory=list)
    accepted_by: set[str] = field(default_factory=set)
    request_from: str | None = None

    @property
    def encrypted(self) -> bool:
        return bool(self.key_versions)


@dataclass
class Fault:
    method: str
    path_re: str
    status: int
    body: dict[str, Any]
    headers: dict[str, str]
    remaining: int


class SimState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.users: dict[str, dict[str, Any]] = {}
        self.tokens: dict[str, str] = {}  # token -> user id ("app" for the app bearer)
        self.conversations: dict[str, Conversation] = {}
        self.sessions: dict[str, dict[str, Any]] = {}
        self.media: dict[tuple[str, str], bytes] = {}
        self.subscriptions: list[dict[str, Any]] = []
        self.streams: list[queue.Queue] = []
        self.faults: list[Fault] = []
        self.calls: list[tuple[str, str]] = []
        self.posts: dict[str, dict[str, Any]] = {}
        self.post_media: dict[str, bytes] = {}
        self.base_url = ""
        self._seq = 1_800_000_000_000_000_000

    # -- setup -------------------------------------------------------------------------

    def add_user(self, user_id: str, handle: str, token: str | None, key_records: list[dict[str, Any]]) -> None:
        with self.lock:
            self.users[user_id] = {"id": user_id, "username": handle, "keys": list(key_records)}
            if token:
                self.tokens[token] = user_id

    def add_post(self, post_id: str, author_id: str, text: str, photos: list[bytes] | None = None,
                 protected: bool = False) -> None:
        """A post the bot can be sent a link to."""
        with self.lock:
            media = []
            for i, data in enumerate(photos or []):
                key = f"3_{post_id}{i}"
                self.post_media[key] = data
                media.append({"media_key": key, "type": "photo", "url": f"{self.base_url}/sim/media/{key}"})
            self.posts[str(post_id)] = {"id": str(post_id), "author_id": author_id, "text": text,
                                        "media": media, "protected": protected}

    def next_seq(self) -> str:
        with self.lock:
            self._seq += 1
            return str(self._seq)

    def conversation(self, a: str, b: str) -> Conversation:
        cid = colon_id(a, b)
        with self.lock:
            conv = self.conversations.get(cid)
            if conv is None:
                conv = Conversation(cid, tuple(cid.split(":")))  # type: ignore[arg-type]
                self.conversations[cid] = conv
            return conv

    def fail_next(self, method: str, path_re: str, status: int, body: dict | None = None,
                  headers: dict[str, str] | None = None, count: int = 1) -> None:
        with self.lock:
            self.faults.append(Fault(method, path_re, status, body or {}, headers or {}, count))

    def take_fault(self, method: str, path: str) -> Fault | None:
        with self.lock:
            for f in self.faults:
                if f.remaining > 0 and f.method == method and re.search(f.path_re, path):
                    f.remaining -= 1
                    return f
        return None

    # -- events ------------------------------------------------------------------------

    def append(self, conv: Conversation, ev: Event, *, request: bool = False) -> None:
        with self.lock:
            conv.events.append(ev)
            latest_kc = next((e.encoded for e in reversed(conv.events) if e.kind == "key_change"), None)
            for sub in self.subscriptions:
                uid = sub["filter"].get("user_id")
                if uid not in conv.members:
                    continue
                etype = "chat.sent" if uid == ev.sender_id else "chat.received"
                if sub["event_type"] != etype:
                    continue
                payload: dict[str, Any] = {
                    "id": ev.sequence_id,
                    "sender_id": ev.sender_id,
                    "conversation_id": conv.id.replace(":", "-"),
                    "created_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(ev.created_at_msec / 1000)),
                    "created_at_msec": str(ev.created_at_msec),
                    "encoded_event": ev.encoded,
                }
                if request:
                    payload["is_message_request"] = True
                elif latest_kc and ev.kind == "message":
                    payload["conversation_key_change_event"] = latest_kc
                doc = {
                    "data": {
                        "event_uuid": uuid.uuid4().hex,
                        "created_at": payload["created_at"],
                        "filter": {"user_id": uid},
                        "event_type": etype,
                        "payload": payload,
                    }
                }
                for q in list(self.streams):
                    q.put(doc)


class SimServer:
    def __init__(self, host: str = "127.0.0.1", port: int = 0) -> None:
        self.state = SimState()
        handler = _make_handler(self.state)
        self.httpd = ThreadingHTTPServer((host, port), handler)
        self.httpd.daemon_threads = True
        self.thread = threading.Thread(target=self.httpd.serve_forever, name="xchat-sim", daemon=True)

    @property
    def url(self) -> str:
        host, port = self.httpd.server_address[:2]
        host = host.decode() if isinstance(host, bytes) else host
        return f"http://{host}:{port}"

    def start(self) -> SimServer:
        self.state.base_url = self.url
        self.thread.start()
        return self

    def stop(self) -> None:
        for q in list(self.state.streams):
            q.put(None)
        self.httpd.shutdown()
        self.httpd.server_close()


def _make_handler(state: SimState):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            return

        # -- plumbing ----------------------------------------------------------------

        def _send(self, status: int, body: Any = None, *, raw: bytes | None = None,
                  ctype: str = "application/json", headers: dict[str, str] | None = None) -> None:
            data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            for k, v in (headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def _problem(self, status: int, ptype: str, detail: str = "") -> None:
            self._send(status, {"type": f"https://api.x.com/2/problems/{ptype}", "title": ptype, "detail": detail})

        def _caller(self) -> str | None:
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer "):
                return None
            return state.tokens.get(auth[7:])

        def _body(self) -> dict[str, Any]:
            n = int(self.headers.get("Content-Length") or 0)
            if not n:
                return {}
            return json.loads(self.rfile.read(n).decode())

        def _route(self, method: str) -> None:
            parsed = urlparse(self.path)
            path, qs = parsed.path, parse_qs(parsed.query)
            with state.lock:
                state.calls.append((method, path))
            if method == "GET" and path.startswith("/sim/media/"):  # public media host: no token
                blob = state.post_media.get(path.rsplit("/", 1)[-1])
                if blob is None:
                    self._send(404, {"title": "Not Found"})
                else:
                    self._send(200, raw=blob, ctype="image/jpeg")
                return
            fault = state.take_fault(method, path)
            if fault:
                if method == "POST":
                    self._body()
                self._send(fault.status, fault.body, headers=fault.headers)
                return
            caller = self._caller()
            if caller is None:
                self._send(401, {"title": "Unauthorized"})
                return
            try:
                handler = self._dispatch(method, path)
                if handler is None:
                    self._send(404, {"title": "Not Found", "detail": path})
                    return
                handler(caller, path, qs)
            except BrokenPipeError:
                pass

        def do_GET(self) -> None:
            self._route("GET")

        def do_POST(self) -> None:
            self._route("POST")

        def do_PUT(self) -> None:
            self._route("PUT")

        def _dispatch(self, method: str, path: str):
            routes = [
                ("GET", r"^/2/users/me$", self.users_me),
                ("GET", r"^/2/users/by/username/([^/]+)$", self.user_by_name),
                ("GET", r"^/2/users/(\d+)/public_keys$", self.public_keys),
                ("POST", r"^/2/users/(\d+)/public_keys$", self.add_public_key),
                ("GET", r"^/2/chat/conversations$", self.list_conversations),
                ("GET", r"^/2/chat/conversations/([^/]+)/events$", self.events),
                ("GET", r"^/2/chat/conversations/([^/]+)$", self.get_conversation),
                ("POST", r"^/2/chat/conversations/([^/]+)/keys$", self.add_keys),
                ("POST", r"^/2/chat/conversations/([^/]+)/messages$", self.send_message),
                ("POST", r"^/2/chat/conversations/([^/]+)/typing$", self.typing),
                ("POST", r"^/2/chat/message_requests/([^/]+)/accept$", self.accept),
                ("POST", r"^/2/chat/media/upload/initialize$", self.media_init),
                ("POST", r"^/2/chat/media/upload/([^/]+)/append$", self.media_append),
                ("POST", r"^/2/chat/media/upload/([^/]+)/finalize$", self.media_finalize),
                ("GET", r"^/2/chat/media/([^/]+)/([^/]+)$", self.media_download),
                ("POST", r"^/2/activity/subscriptions$", self.subscribe),
                ("POST", r"^/2/bots$", self.create_bot),
                ("PUT", r"^/2/bots/(\d+)$", self.update_bot),
                ("GET", r"^/2/activity/stream$", self.stream),
                ("GET", r"^/2/tweets/(\d+)$", self.tweet),
            ]
            for m, pattern, fn in routes:
                if m == method and re.match(pattern, path):
                    return fn
            return None

        def tweet(self, caller: str, path: str, qs) -> None:
            pid = path.rsplit("/", 1)[-1]
            post = state.posts.get(pid)
            if not post or post["protected"]:
                self._send(200, {"errors": [{"resource_id": pid, "title": "Not Found Error",
                                             "type": "https://api.twitter.com/2/problems/resource-not-found"}]})
                return
            data: dict[str, Any] = {"id": post["id"], "text": post["text"], "author_id": post["author_id"]}
            out: dict[str, Any] = {"data": data}
            if post["media"] and "attachments.media_keys" in (qs.get("expansions") or [""])[0]:
                data["attachments"] = {"media_keys": [m["media_key"] for m in post["media"]]}
                out["includes"] = {"media": [dict(m) for m in post["media"]]}
            self._send(200, out)

        def _conv_for(self, caller: str, raw_id: str) -> Conversation | None:
            ids = re.split(r"[-:]", raw_id)
            if len(ids) == 1 and ids[0].isdigit():
                return state.conversation(caller, ids[0])
            if len(ids) == 2 and caller in ids:
                return state.conversation(ids[0], ids[1])
            return None

        # -- users ---------------------------------------------------------------------

        def users_me(self, caller: str, path: str, qs) -> None:
            u = state.users[caller]
            self._send(200, {"data": {"id": u["id"], "username": u["username"]}})

        def user_by_name(self, caller: str, path: str, qs) -> None:
            name = path.rsplit("/", 1)[1].lower()
            for u in state.users.values():
                if u["username"].lower() == name:
                    self._send(200, {"data": {"id": u["id"], "username": u["username"]}})
                    return
            self._send(404, {"title": "Not Found"})

        def public_keys(self, caller: str, path: str, qs) -> None:
            uid = path.split("/")[3]
            u = state.users.get(uid)
            self._send(200, {"data": list(u["keys"]) if u else []})

        def add_public_key(self, caller: str, path: str, qs) -> None:
            uid = path.split("/")[3]
            if caller != uid and caller != "app":
                self._send(403, {"title": "Forbidden"})
                return
            reg = self._body().get("public_key") or {}
            with state.lock:
                u = state.users[uid]
                version = str(len(u["keys"]) + 1)
                u["keys"].append({
                    "public_key_version": version,
                    "public_key": reg.get("public_key"),
                    "signing_public_key": reg.get("signing_public_key"),
                    "identity_public_key_signature": reg.get("identity_public_key_signature"),
                })
            self._send(201, {"data": {"public_key_version": version}})

        # -- conversations -------------------------------------------------------------

        def list_conversations(self, caller: str, path: str, qs) -> None:
            rows, requests = [], False
            with state.lock:
                for conv in state.conversations.values():
                    if caller not in conv.members or not conv.events:
                        continue
                    if conv.request_from and caller not in conv.accepted_by and conv.request_from != caller:
                        requests = True
                        continue  # message requests stay out of the primary inbox
                    last = conv.events[-1]
                    rows.append({
                        "id": conv.id.replace(":", "-"),
                        "type": "OneToOne",
                        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(last.created_at_msec / 1000))
                        + f"#{last.sequence_id}",
                    })
            self._send(200, {"data": rows, "meta": {"result_count": len(rows), "has_message_requests": requests}})

        def get_conversation(self, caller: str, path: str, qs) -> None:
            conv = self._conv_for(caller, path.split("/")[4])
            if conv is None:
                self._send(404, {"title": "Not Found"})
                return
            self._send(200, {"data": {"id": conv.id.replace(":", "-"), "type": "OneToOne",
                                      "participant_ids": list(conv.members)}})

        def events(self, caller: str, path: str, qs) -> None:
            conv = self._conv_for(caller, path.split("/")[4])
            if conv is None:
                self._send(404, {"title": "Not Found"})
                return
            limit = min(100, int((qs.get("max_results") or ["50"])[0]))
            start = int((qs.get("pagination_token") or ["0"])[0] or 0)
            with state.lock:
                everything = list(reversed(conv.events))
                newest_first = everything[start : start + limit]
                more = start + limit < len(everything)
                key_events = [e.encoded for e in reversed(conv.events) if e.kind == "key_change"]
            rows = [
                {
                    "id": e.sequence_id,
                    "sender_id": e.sender_id,
                    "conversation_id": conv.id,
                    "created_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(e.created_at_msec / 1000)),
                    "encoded_event": e.encoded,
                }
                for e in newest_first
            ]
            meta: dict[str, Any] = {"result_count": len(rows), "conversation_key_events": key_events}
            if more:
                meta["next_token"] = str(start + limit)  # X API v2 style paging: meta.next_token -> pagination_token
            self._send(200, {"data": rows, "meta": meta})

        def add_keys(self, caller: str, path: str, qs) -> None:
            conv = self._conv_for(caller, path.split("/")[4])
            body = self._body()
            if conv is None:
                self._send(404, {"title": "Not Found"})
                return
            recipients = {str(k.get("user_id")) for k in body.get("conversation_participant_keys") or []}
            if not set(conv.members) <= recipients:
                self._problem(400, "invalid-participant-key-list", "every member needs a key copy")
                return
            app_copies = {str(k.get("user_id")) for k in body.get("connected_app_conversation_keys") or []}
            for member in conv.members:
                for rec in state.users[member]["keys"][-1:]:
                    for app in rec.get("connected_apps") or []:
                        if str(app.get("owner_id")) not in app_copies:
                            self._problem(400, "invalid-participant-key-list", "connected app copy missing")
                            return
            if conv.request_from and caller != conv.request_from and caller not in conv.accepted_by:
                self._problem(403, "message-request-not-accepted")
                return
            [action] = body["action_signatures"]
            sig = action["message_event_signature"]
            ev = Event(
                sequence_id=state.next_seq(),
                sender_id=caller,
                conversation_id=conv.id,
                created_at_msec=int(time.time() * 1000),
                encoded="",
                kind="key_change",
                message_id=action["message_id"],
            )
            ev.encoded = thrift.envelope(
                base64.b64decode(action["encoded_message_event_detail"]),
                sequence_id=ev.sequence_id, message_id=action["message_id"], sender_id=caller,
                conversation_id=conv.id, created_at_msec=ev.created_at_msec,
                signature=(sig["signature"], sig["public_key_version"], sig["signature_version"]),
            )
            with state.lock:
                conv.key_versions.append(str(body["conversation_key_version"]))
            state.append(conv, ev)
            self._send(200, {"data": {"conversation_id": conv.id.replace(":", "-")}})

        def send_message(self, caller: str, path: str, qs) -> None:
            conv = self._conv_for(caller, path.split("/")[4])
            body = self._body()
            if conv is None:
                self._send(404, {"title": "Not Found"})
                return
            for key in ("message_id", "encoded_message_create_event", "encoded_message_event_signature", "xdk_version"):
                if not body.get(key):
                    self._problem(400, "invalid-request", f"missing {key}")
                    return
            if not conv.encrypted:
                self._problem(400, "encryption-required")
                return
            version = thrift.create_event_key_version(body["encoded_message_create_event"])
            if version != conv.key_versions[-1]:
                self._problem(400, "conversation-key-out-of-date")
                return
            sig = thrift.top_strings(base64.b64decode(body["encoded_message_event_signature"]))
            now = int(time.time() * 1000)
            seq = state.next_seq()
            encoded = thrift.envelope(
                thrift.message_detail(body["encoded_message_create_event"]),
                sequence_id=seq, message_id=body["message_id"], sender_id=caller,
                conversation_id=conv.id, created_at_msec=now,
                signature=(sig.get(1, b"").decode(), sig.get(2, b"").decode(), sig.get(3, b"").decode()),
            )
            state.append(conv, Event(seq, caller, conv.id, now, encoded, "message", body["message_id"]))
            self._send(201, {"data": {"message_id": body["message_id"], "id": seq}})

        def typing(self, caller: str, path: str, qs) -> None:
            self._send(204, raw=b"")

        def accept(self, caller: str, path: str, qs) -> None:
            conv = self._conv_for(caller, path.split("/")[4])
            if conv is None or not conv.request_from or caller in conv.accepted_by or conv.request_from == caller:
                self._send(404, {"title": "Not Found"})
                return
            with state.lock:
                conv.accepted_by.add(caller)
            self._send(200, {"data": {"accepted": True}})

        # -- media ---------------------------------------------------------------------

        def media_init(self, caller: str, path: str, qs) -> None:
            body = self._body()
            conv_id = str(body.get("conversation_id") or "")
            if ":" not in conv_id:
                self._problem(400, "invalid-request", "conversation_id must use the colon form")
                return
            total = int(body.get("total_bytes") or 0)
            if total <= 0 or total > 100 * 1024 * 1024:
                self._problem(400, "invalid-request", "total_bytes out of range")
                return
            sid, hk = uuid.uuid4().hex, base64.urlsafe_b64encode(uuid.uuid4().bytes)[:10].decode()
            with state.lock:
                state.sessions[sid] = {"conv": conv_id, "hash": hk, "total": total, "parts": {}, "done": False}
            self._send(200, {"data": {"session_id": sid, "media_hash_key": hk}})

        def media_append(self, caller: str, path: str, qs) -> None:
            sid = path.split("/")[5]
            body = self._body()
            s = state.sessions.get(sid)
            if not s or body.get("media_hash_key") != s["hash"] or body.get("conversation_id") != s["conv"]:
                self._problem(400, "invalid-request", "unknown upload session")
                return
            idx = int(body.get("segment_index") or -1)
            if not 0 <= idx <= 999:
                self._problem(400, "invalid-request", "segment_index out of range")
                return
            s["parts"][idx] = base64.b64decode(body.get("media") or "")
            self._send(204, raw=b"")

        def media_finalize(self, caller: str, path: str, qs) -> None:
            sid = path.split("/")[5]
            body = self._body()
            s = state.sessions.get(sid)
            if not s or body.get("media_hash_key") != s["hash"]:
                self._problem(400, "invalid-request", "unknown upload session")
                return
            if not str(body.get("num_parts") or "").isdigit() or int(body["num_parts"]) != len(s["parts"]):
                self._problem(400, "invalid-request", "num_parts mismatch")
                return
            data = b"".join(s["parts"][i] for i in sorted(s["parts"]))
            if len(data) != s["total"]:
                self._problem(400, "invalid-request", "size mismatch")
                return
            with state.lock:
                state.media[(s["conv"], s["hash"])] = data
                s["done"] = True
            self._send(200, {"data": {"media_hash_key": s["hash"]}})

        def media_download(self, caller: str, path: str, qs) -> None:
            parts = path.split("/")
            conv_id, hk = parts[4].replace("-", ":"), parts[5]
            if caller not in conv_id.split(":"):
                self._send(403, {"title": "Forbidden"})
                return
            data = state.media.get((conv_id, hk))
            if data is None:
                self._send(404, {"title": "Not Found"})
                return
            self._send(200, raw=data, ctype="application/octet-stream")

        # -- bots (POST /2/bots, docs.x.com/xchat/bots.md) ------------------------------

        def create_bot(self, caller: str, path: str, qs) -> None:
            if caller != "app":
                self._send(403, {"title": "app bearer required"})
                return
            body = self._body()
            handle = str(body.get("handle") or "")
            if not re.fullmatch(r"[A-Za-z0-9_]{5,20}", handle):
                self._problem(400, "invalid-request", "bad handle")
                return
            with state.lock:
                existing = next((u for u in state.users.values() if u["username"] == handle), None)
                uid = existing["id"] if existing else str(7_000_000_000 + len(state.users))
                if not existing:
                    state.users[uid] = {"id": uid, "username": handle, "keys": [], "bot": True}
                for t, u in list(state.tokens.items()):
                    if u == uid:
                        del state.tokens[t]  # re-creating mints a new token and revokes the old one
                token = "xcbot_" + uuid.uuid4().hex
                state.tokens[token] = uid
            self._send(201, {"data": {"id": uid, "name": body.get("display_name") or handle, "token": token,
                                      "scopes": ["dm.read", "dm.write", "tweet.read", "users.read", "media"]}})

        def update_bot(self, caller: str, path: str, qs) -> None:
            body = self._body()
            if caller != "app" or body.get("dm_permission") not in ("everyone", "premium"):
                self._problem(400, "invalid-request")
                return
            self._send(200, {"data": {"id": path.rsplit("/", 1)[1], "dm_permission": body["dm_permission"]}})

        # -- activity ------------------------------------------------------------------

        def subscribe(self, caller: str, path: str, qs) -> None:
            body = self._body()
            with state.lock:
                if not any(s["event_type"] == body.get("event_type") and s["filter"] == body.get("filter")
                           for s in state.subscriptions):
                    state.subscriptions.append({"event_type": body.get("event_type"), "filter": body.get("filter") or {}})
                    self._send(201, {"data": {"id": uuid.uuid4().hex}})
                    return
            self._problem(409, "duplicate-subscription")

        def stream(self, caller: str, path: str, qs) -> None:
            if caller != "app":
                self._send(403, {"title": "app bearer required"})
                return
            q: queue.Queue = queue.Queue()
            with state.lock:
                state.streams.append(q)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()

            def chunk(data: bytes) -> None:
                self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
                self.wfile.flush()

            try:
                while True:
                    try:
                        doc = q.get(timeout=5)
                    except queue.Empty:
                        chunk(b"\r\n")  # keep-alive
                        continue
                    if doc is None:
                        break
                    chunk(json.dumps(doc).encode() + b"\r\n")
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                with state.lock:
                    if q in state.streams:
                        state.streams.remove(q)
            try:
                self.wfile.write(b"0\r\n\r\n")
            except OSError:
                pass

    return Handler
