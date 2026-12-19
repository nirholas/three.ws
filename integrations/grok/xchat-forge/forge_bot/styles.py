"""Styles and the reference-image prompts.

The reference image is what the image-to-3D model sees, so every prompt asks for the same
"3D-ready" framing: one subject, whole and centered, three-quarter view, plain light background,
soft even light, no text. That framing is what makes image-to-3D output clean.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Style:
    id: str
    label: str
    look: str
    aliases: tuple[str, ...] = ()


STYLES: tuple[Style, ...] = (
    Style("real", "Realistic", "a realistic 3D model with true-to-life materials and colors",
          ("realistic", "real", "as is", "as-is", "normal", "photo", "photoreal")),
    Style("toy", "Toy", "a smooth glossy vinyl toy with soft rounded shapes and clean colors",
          ("toy", "vinyl", "figure", "figurine", "collectible")),
    Style("clay", "Clay", "a handmade clay sculpture with soft finger-pressed texture",
          ("clay", "claymation", "plasticine", "sculpt")),
    Style("lowpoly", "Low-poly", "a low-poly game asset with flat-shaded facets and a simple color palette",
          ("low-poly", "lowpoly", "low poly", "polygon", "game", "game asset")),
    Style("statue", "Statue", "a carved white marble statue standing on a simple round plinth",
          ("statue", "marble", "stone", "sculpture", "bust")),
    Style("plush", "Plush", "a soft plush toy with fabric texture and visible stitching",
          ("plush", "plushie", "stuffed", "soft toy", "teddy")),
)

BY_ID = {s.id: s for s in STYLES}

FRAMING = (
    "Show the whole subject, centered, from a three-quarter front view slightly above eye level, "
    "on a plain light gray seamless background with soft even studio lighting. "
    "One subject only: no other objects, no ground clutter, no text, no logos, no watermark, nothing cropped."
)


def find(text: str) -> Style | None:
    """A style named in free text ("make it clay", "2", "low poly please")."""
    t = text.strip().lower()
    if t.isdigit() and 1 <= int(t) <= len(STYLES):
        return STYLES[int(t) - 1]
    if t in BY_ID:
        return BY_ID[t]
    for style in STYLES:
        for alias in (style.label.lower(), *style.aliases):
            if re.search(r"(?<![a-z])" + re.escape(alias) + r"(?![a-z])", t):
                return style
    return None


def photo_prompt(style: Style, is_person: bool) -> str:
    subject = (
        "the person in this photo as a fully clothed, non-sexualized full-body figure in a neutral standing pose, "
        "keeping their face, hair and outfit recognizable"
        if is_person
        else "the main subject of this photo, keeping it clearly recognizable: the same shape, proportions, "
        "colors and distinctive details"
    )
    return f"Recreate {subject} as {style.look}. {FRAMING}"


def text_prompt(style: Style, description: str) -> str:
    return f"{style.look[0].upper()}{style.look[1:]} of: {description.strip()}. {FRAMING}"


def animate_prompt(action: str) -> str:
    action = action.strip() or "comes to life with a short playful move"
    return (
        f"The subject {action}, then returns to its starting pose. Static camera, plain light gray background, "
        "the whole subject stays in frame, smooth natural motion."
    )


def quick_reply(request_id: str) -> dict:
    return {
        "request": {
            "options": {
                "id": request_id,
                "options": [{"id": s.id, "label": s.label} for s in STYLES],
            }
        }
    }
