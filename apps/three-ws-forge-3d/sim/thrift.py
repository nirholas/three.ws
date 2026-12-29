"""Minimal Thrift binary encoding for the server-side event envelope.

The X API stores what a client posts (an encoded create event or key-change detail plus its
signature) inside a MessageEvent envelope:

    1 sequence_id (string)   2 message id (string)   3 sender_id (string)
    4 conversation_id (string, colon form)   6 created_at_msec (string)
    7 detail (union struct)   9 signature {1 signature, 2 public_key_version, 3 signature_version}

Field ids come from xdevplatform/xchat-grokbot-helper's tests (MIT, X Corp.), and the bot's
crypto tests confirm chatxdk 0.8.4 decrypts and verifies envelopes built this way.
"""

from __future__ import annotations

import base64
import struct

STOP, BOOL, I32, I64, STRING, STRUCT, LIST = 0, 2, 8, 10, 11, 12, 15


def field(ftype: int, fid: int, payload: bytes) -> bytes:
    return struct.pack(">bh", ftype, fid) + payload


def string(value: str | bytes) -> bytes:
    raw = value if isinstance(value, bytes) else value.encode()
    return struct.pack(">i", len(raw)) + raw


def struct_(*fields: bytes) -> bytes:
    return b"".join(fields) + bytes([STOP])


def text(fid: int, value: str | bytes) -> bytes:
    return field(STRING, fid, string(value))


def envelope(detail: bytes, *, sequence_id: str, message_id: str, sender_id: str, conversation_id: str,
             created_at_msec: int, signature: tuple[str, str, str] | None = None) -> str:
    fields = [
        text(1, sequence_id),
        text(2, message_id),
        text(3, sender_id),
        text(4, conversation_id),
        text(6, str(created_at_msec)),
        field(STRUCT, 7, detail),
    ]
    if signature:
        fields.append(field(STRUCT, 9, struct_(text(1, signature[0]), text(2, signature[1]), text(3, signature[2]))))
    return base64.b64encode(struct_(*fields)).decode()


def message_detail(encoded_create_event_b64: str) -> bytes:
    return struct_(field(STRUCT, 1, base64.b64decode(encoded_create_event_b64)))


def plaintext_message_detail(message: str) -> bytes:
    """A message-request message: contents in the clear, no key version (helper test vectors)."""
    contents = struct_(field(STRING, 1, string(message)))
    holder = struct_(field(STRUCT, 1, struct_(field(STRUCT, 1, contents))))
    create = struct_(field(STRING, 100, string(holder)), field(BOOL, 102, b"\x01"))
    return struct_(field(STRUCT, 1, create))


# -- reading: enough to pull the key version out of a posted create event ---------------------


def _skip(buf: bytes, pos: int, ttype: int) -> int:
    if ttype == BOOL:
        return pos + 1
    if ttype == 3:  # byte
        return pos + 1
    if ttype == 6:  # i16
        return pos + 2
    if ttype == I32:
        return pos + 4
    if ttype in (I64, 4):  # i64, double
        return pos + 8
    if ttype == STRING:
        (n,) = struct.unpack_from(">i", buf, pos)
        return pos + 4 + n
    if ttype == STRUCT:
        while True:
            ft = buf[pos]
            pos += 1
            if ft == STOP:
                return pos
            pos += 2
            pos = _skip(buf, pos, ft)
    if ttype in (LIST, 14):  # list, set
        et = buf[pos]
        (n,) = struct.unpack_from(">i", buf, pos + 1)
        pos += 5
        for _ in range(n):
            pos = _skip(buf, pos, et)
        return pos
    if ttype == 13:  # map
        kt, vt = buf[pos], buf[pos + 1]
        (n,) = struct.unpack_from(">i", buf, pos + 2)
        pos += 6
        for _ in range(n):
            pos = _skip(buf, pos, kt)
            pos = _skip(buf, pos, vt)
        return pos
    raise ValueError(f"unknown thrift type {ttype}")


def top_strings(raw: bytes) -> dict[int, bytes]:
    """String fields at the top level of a struct."""
    out: dict[int, bytes] = {}
    pos = 0
    while pos < len(raw):
        ft = raw[pos]
        pos += 1
        if ft == STOP:
            break
        (fid,) = struct.unpack_from(">h", raw, pos)
        pos += 2
        if ft == STRING:
            (n,) = struct.unpack_from(">i", raw, pos)
            out[fid] = raw[pos + 4 : pos + 4 + n]
        pos = _skip(raw, pos, ft)
    return out


def create_event_key_version(encoded_create_event_b64: str) -> str | None:
    fields = top_strings(base64.b64decode(encoded_create_event_b64))
    value = fields.get(101)
    return value.decode() if value else None
