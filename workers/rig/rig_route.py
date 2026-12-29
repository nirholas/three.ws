"""Which rigger a mesh goes to: the human one (Make-It-Animatable) or a
separate service for everything else.

The shape test in mesh_classify.py is a guess: a sword is tall and symmetric
too. A caller who knows what the model is can send `subject`, which decides.
"""

from __future__ import annotations

from typing import Optional

HUMAN_ENGINE = "human"
NONHUMAN_ENGINE = "nonhuman"

# mesh_classify.HUMANOID, repeated so this module needs no numpy.
_SILHOUETTE_HUMANOID = "humanoid"
_SUBJECTS = ("humanoid", "creature")


def normalize_subject(subject: Optional[str]) -> Optional[str]:
    """The subject when it is one the router knows, else None."""
    if not isinstance(subject, str):
        return None
    value = subject.strip().lower()
    return value if value in _SUBJECTS else None


def choose_engine(classification: str, subject: Optional[str], nonhuman_configured: bool) -> str:
    """HUMAN_ENGINE or NONHUMAN_ENGINE for one mesh.

    classification: mesh_classify.classify_mesh's answer for the mesh.
    subject: what the caller says the model is ("humanoid" | "creature"), or None.
    nonhuman_configured: whether RIG_NONHUMAN_URL is set; without it every
    mesh takes the human rigger.
    """
    if not nonhuman_configured:
        return HUMAN_ENGINE
    named = normalize_subject(subject)
    if named == "humanoid":
        return HUMAN_ENGINE
    if named == "creature":
        return NONHUMAN_ENGINE
    return HUMAN_ENGINE if classification == _SILHOUETTE_HUMANOID else NONHUMAN_ENGINE
