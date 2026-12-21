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
    shape: str = ""  # cues a mesh can keep: proportions, big forms, solid colors, thick seams
    restyled: bool = False  # the style changes the proportions; otherwise the photo's are kept

    recolored: bool = False  # the style has its own color, so the photo's must not be asked for

    @property
    def fills_open_shapes(self) -> bool:
        """Wire, rods and open frames become thick solid forms, which one picture can be turned into 3D from."""
        return self.id != "real"


STYLES: tuple[Style, ...] = (
    Style("real", "Realistic", "a realistic 3D model with true-to-life materials and colors",
          ("realistic", "real", "as is", "as-is", "normal", "photo", "photoreal"),
          "Every part is solid and clearly separated from the next, with crisp edges between colors. If the photo is a "
          "drawing, the drawing's own colors, markings and proportions are kept."),
    Style("toy", "Toy", "a chunky designer vinyl toy",
          ("toy", "vinyl", "figure", "figurine", "collectible"),
          "Rounder and chunkier than the real thing, with oversized features, fine details turned into a few big simple "
          "shapes, and a few flat solid colors with clean "
          "painted edges. Smooth satin plastic, with no fur, fabric or surface texture.", restyled=True),
    Style("clay", "Clay", "a stop-motion claymation figure made of modelling clay",
          ("clay", "claymation", "plasticine", "sculpt"),
          "Built from simple chunky balls and rolls of clay pressed together, with visible thumbprints, dents and soft "
          "uneven edges, in a few solid matte clay colors. Markings are flat patches of colored clay. No fur, hair "
          "strokes, fabric, metal or fine lines.", restyled=True),
    Style("lowpoly", "Low-poly", "a low-poly game asset",
          ("low-poly", "lowpoly", "low poly", "polygon", "game", "game asset"),
          "Built from a small number of large flat triangular facets with hard edges, each facet one solid color from "
          "a simple palette.", restyled=True),
    Style("statue", "Statue", "a statue carved from one block of white marble",
          ("statue", "marble", "stone", "sculpture", "bust"),
          "Everything is the same plain white stone from top to bottom, eyes, hair and markings included, with the details "
          "carved as deep relief and no other colors.", recolored=True),
    Style("plush", "Plush", "a stuffed plush toy sewn from soft fleece",
          ("plush", "plushie", "stuffed", "soft toy", "teddy"),
          "Puffy, overstuffed, pillow-like shapes with short thick rounded parts, made of fleece panels in solid colors. "
          "Thick raised seams with large contrasting stitches run along every panel edge, and details are "
          "sewn-on felt patches. Parts that are hard in real life (soles, wheels, metal, glass, horns) are stuffed fleece "
          "too. Nothing is hard, shiny or thin.", restyled=True),
)

BY_ID = {s.id: s for s in STYLES}

FRAMING = (
    "Show the whole subject, centered, from a three-quarter front view with the camera level with the middle of the "
    "subject, not looking down on it, on a plain light gray seamless background. "
    "It stands level and upright the way it would on a table, with nothing under it: no base, plinth, stand or patch "
    "of ground. "
    "Flat, even, diffuse lighting: matte surfaces with no reflections, glare, shiny highlights or cast shadows. "
    "One subject only: no other objects, no ground clutter, no text, no logos, no watermark, nothing cropped."
)


# One picture can't show an open framework from every side, so every style that may change the shape closes it.
FILL_IN = "If the subject is made of wire, rods or an open frame, fill it in as thick solid forms with no gaps."


def _shape(style: Style) -> str:
    return f"{style.shape} {FILL_IN}" if style.fills_open_shapes else style.shape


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
    colors = "" if style.recolored else "colors, "
    if is_person:
        subject = (
            "the person in this photo as a fully clothed, non-sexualized full-body figure in a neutral standing pose, "
            "keeping their face, hair and outfit recognizable"
        )
    elif style.restyled:
        subject = (
            "the main subject of this photo, keeping it clearly recognizable: the same kind of thing with the same "
            f"overall layout, {colors}markings and distinctive details"
        )
    else:
        subject = (
            "the main subject of this photo, keeping it clearly recognizable: the same shape, proportions, "
            f"{colors}and distinctive details"
        )
    return f"Recreate {subject}, as {style.look}. {_shape(style)} {FRAMING}"


def text_prompt(style: Style, description: str) -> str:
    return f"{style.look[0].upper()}{style.look[1:]} of: {description.strip()}. {_shape(style)} {FRAMING}"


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
