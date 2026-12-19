"""List the license of every package the runtime depends on (not the dev tools).

    python scripts/license_audit.py

Walks the installed dependency tree from photo-to-printable-part and prints
each distribution's license, from its License-Expression, License or
classifier metadata. Fails if any license is outside the allowed families.
"""

from __future__ import annotations

import re
import sys
from importlib import metadata

from packaging.requirements import Requirement

# The project's policy: Apache, MIT, BSD, CC0 and CC-BY. Other permissive licenses (ISC, PSF,
# Zlib, HPND, ...) are listed separately; weak copyleft (LGPL, MPL) needs the owner's sign-off;
# strong copyleft (GPL, AGPL) fails the audit.
POLICY = re.compile(r"^(MIT|BSD|Apache|CC0|CC-BY|0BSD)", re.I)
PERMISSIVE = re.compile(
    r"^(ISC|PSF|Python Software Foundation|Zlib|HPND|MIT-CMU|Unicode|libpng|bzip2|FTL|dtoa|"
    r"Bitstream|FreeImage|libtiff|LicenseRef-|The Unlicense|Unlicense)",
    re.I,
)
WEAK_COPYLEFT = re.compile(r"LGPL|MPL|Mozilla Public", re.I)
STRONG_COPYLEFT = re.compile(r"(?<!L)GPL|AGPL", re.I)
# Read by hand where the metadata doesn't say.
REVIEWED = {"ocpsvg": "Apache-2.0 (LICENSE file in the wheel)"}


def classify(text: str) -> str:
    if STRONG_COPYLEFT.search(text.replace("LGPL", "")):
        return "FAIL"
    if WEAK_COPYLEFT.search(text):
        return "weak copyleft"
    terms = [t.strip(" ()") for t in re.split(r"\bAND\b|\bOR\b|;|\bWITH\b", text) if t.strip(" ()")]
    if all(POLICY.search(t) for t in terms):
        return "policy"
    if all(POLICY.search(t) or PERMISSIVE.search(t) for t in terms):
        return "other permissive"
    return "UNKNOWN"


def license_of(dist: metadata.Distribution) -> str:
    meta = dist.metadata
    expression = meta.get("License-Expression")
    if expression:
        return expression
    classifiers = [
        c.split(" :: ")[-1] for c in meta.get_all("Classifier") or [] if c.startswith("License ::")
    ]
    if classifiers:
        return "; ".join(classifiers)
    text = (meta.get("License") or "").strip().splitlines()
    return text[0][:80] if text else "UNKNOWN"


def closure(root: str) -> dict[str, metadata.Distribution]:
    seen: dict[str, metadata.Distribution] = {}
    todo = [root]
    while todo:
        name = todo.pop()
        key = re.sub(r"[-_.]+", "-", name).lower()
        if key in seen:
            continue
        try:
            dist = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            continue
        seen[key] = dist
        for raw in dist.requires or []:
            requirement = Requirement(raw)
            if requirement.marker and not requirement.marker.evaluate({"extra": ""}):
                continue
            todo.append(requirement.name)
    return seen


def main() -> int:
    groups: dict[str, list[str]] = {}
    for key, dist in sorted(closure("photo-to-printable-part").items()):
        if key == "photo-to-printable-part":
            continue
        text = REVIEWED.get(key) or license_of(dist)
        group = classify(text)
        groups.setdefault(group, []).append(key)
        print(f"{group:16} {key:36} {dist.version:12} {text[:110]}")
    print()
    for group in ("policy", "other permissive", "weak copyleft", "UNKNOWN", "FAIL"):
        print(
            f"{group}: {len(groups.get(group, []))}"
            + (f" ({', '.join(groups[group])})" if group != "policy" and groups.get(group) else "")
        )
    return 1 if groups.get("FAIL") or groups.get("UNKNOWN") else 0


if __name__ == "__main__":
    sys.exit(main())
