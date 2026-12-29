"""The intent contract: names, arguments, validation. Grok's structured output and the
command parser both produce an `Intent`, and nothing reaches a pipeline without passing
`validate`, so a message, caption or post can never set an argument outside this schema."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

INTENTS = (
    "generate_text", "generate_photos", "generate_sketch", "generate_from_post", "iterate", "stylize",
    "game_ready", "rig", "animate", "print", "poster", "ar", "status", "my_models", "help", "privacy",
    "delete", "link_account", "chat",
)
STYLES = ("pixar", "cartoon", "anime", "clay", "realistic", "lowpoly", "voxel", "brick", "voronoi")
GEOMETRIC_STYLES = ("lowpoly", "voxel", "brick", "voronoi")  # Forge stylize worker filters
ENGINES = ("unity", "unreal", "godot", "gltf")
MOTIONS = ("dance", "walk", "run", "wave", "jump", "idle")
HEIGHT_MIN_MM, HEIGHT_MAX_MM = 10.0, 300.0

ARG_KEYS = ("prompt", "instruction", "style", "engine", "motion", "height_mm", "base", "model_ref", "post_id")

JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["intent", "prompt", "instruction", "style", "engine", "motion", "height_mm", "base", "model_ref", "post_id"],
    "properties": {
        "intent": {"type": "string", "enum": list(INTENTS)},
        "prompt": {"type": ["string", "null"], "description": "The object to make, as a short noun phrase, for generate_*."},
        "instruction": {"type": ["string", "null"], "description": "The change to apply, for iterate."},
        "style": {"type": ["string", "null"], "enum": [*STYLES, None]},
        "engine": {"type": ["string", "null"], "enum": [*ENGINES, None]},
        "motion": {"type": ["string", "null"], "enum": [*MOTIONS, None]},
        "height_mm": {"type": ["number", "null"]},
        "base": {"type": ["boolean", "null"]},
        "model_ref": {"type": ["string", "null"], "description": "Words naming an earlier model, e.g. 'fox'."},
        "post_id": {"type": ["string", "null"]},
    },
}


@dataclass
class Intent:
    name: str
    args: dict[str, Any] = field(default_factory=dict)
    source: str = "rules"  # rules | command | grok
    notes: list[str] = field(default_factory=list)


_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def clean_text(value: Any, limit: int) -> str | None:
    if not isinstance(value, str):
        return None
    text = _CTRL.sub(" ", value).strip()
    text = re.sub(r"\s+", " ", text)
    return text[:limit] or None


def validate(intent: Intent) -> Intent:
    """Drop or clamp anything outside the schema; record why in notes."""
    if intent.name not in INTENTS:
        return Intent("chat", {}, intent.source, ["unknown intent"])
    out: dict[str, Any] = {}
    a = intent.args
    for key in ("prompt", "instruction"):
        v = clean_text(a.get(key), 300)
        if v:
            out[key] = v
    if a.get("style") in STYLES:
        out["style"] = a["style"]
    if a.get("engine") in ENGINES:
        out["engine"] = a["engine"]
    if a.get("motion") in MOTIONS:
        out["motion"] = a["motion"]
    h = a.get("height_mm")
    if isinstance(h, (int, float)) and not isinstance(h, bool):
        if HEIGHT_MIN_MM <= float(h) <= HEIGHT_MAX_MM:
            out["height_mm"] = round(float(h), 1)
        else:
            intent.notes.append(f"height {h} mm is outside {HEIGHT_MIN_MM:.0f}-{HEIGHT_MAX_MM:.0f} mm")
    if a.get("base") is True:
        out["base"] = True
    ref = clean_text(a.get("model_ref"), 40)
    if ref:
        out["model_ref"] = ref.lower()
    pid = a.get("post_id")
    if isinstance(pid, str) and re.fullmatch(r"\d{5,25}", pid):
        out["post_id"] = pid
    intent.args = out
    return intent
