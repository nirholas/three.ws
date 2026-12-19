"""Small file helpers (always close what they open)."""

from __future__ import annotations

import json
from typing import Any


def read_json(path: str) -> Any:
    with open(path) as f:
        return json.load(f)


def read_bytes(path: str) -> bytes:
    with open(path, "rb") as f:
        return f.read()


def write_bytes(path: str, data: bytes) -> None:
    with open(path, "wb") as f:
        f.write(data)


def write_text(path: str, text: str) -> None:
    with open(path, "w") as f:
        f.write(text)
