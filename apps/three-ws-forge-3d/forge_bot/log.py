"""Structured JSON logs with no message content and no key material.

Callers log events with ids, counts and timings only. As a second line of defense, a filter
scrubs anything that looks like a bearer token, an API key or a long base64 blob from every
record before it is written.
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time

_SCRUB = [
    (re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]{8,}"), "Bearer [redacted]"),
    (re.compile(r"(?i)\b(xai|sk|fal|msy)[-_][A-Za-z0-9_-]{12,}"), "[redacted-key]"),
    (re.compile(r"[A-Za-z0-9+/]{120,}={0,2}"), "[redacted-blob]"),
    (re.compile(r"(?i)(pin|password|secret|token|api_key)=([^\s&,]+)"), r"\1=[redacted]"),
]


def scrub(text: str) -> str:
    for pattern, repl in _SCRUB:
        text = pattern.sub(repl, text)
    return text


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        message = record.getMessage()
        out = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
            + f".{int(record.msecs):03d}Z",
            "level": record.levelname.lower(),
            "logger": record.name,
            "msg": scrub(message),
        }
        fields = getattr(record, "fields", None)
        if isinstance(fields, dict):
            for key, value in fields.items():
                out[key] = scrub(value) if isinstance(value, str) else value
        if record.exc_info and record.exc_info[0] is not None:
            # Type and location only: exception messages can echo request bodies.
            exc_type = record.exc_info[0].__name__
            tb = record.exc_info[2]
            while tb is not None and tb.tb_next is not None:
                tb = tb.tb_next
            where = f"{tb.tb_frame.f_code.co_filename.rsplit('/', 1)[-1]}:{tb.tb_lineno}" if tb else ""
            out["exc"] = exc_type
            out["at"] = where
        return json.dumps(out, ensure_ascii=False, default=str)


def setup(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    # Third-party HTTP debug logs can include headers; keep them quiet.
    for noisy in ("urllib3", "PIL", "trimesh", "OpenGL"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def event(logger: logging.Logger, name: str, level: int = logging.INFO, **fields: object) -> None:
    logger.log(level, name, extra={"fields": fields})
