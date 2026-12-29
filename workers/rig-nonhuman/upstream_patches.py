"""Small fixes to the pinned UniRig and SkinTokens checkouts.

    python3 upstream_patches.py path/to/UniRig path/to/SkinTokens

1. UniRig, src/inference/merge.py: make_armature reads 4 influences per vertex.
   A skeleton with fewer than 4 joints has fewer columns, so it raises
   IndexError. merge.sh runs Python in the background and exits 0, so the only
   symptom is a missing file. The patch caps the number at the joint count and
   changes nothing for skeletons with 4 or more joints.

2. SkinTokens, src/server/bpy_server.py: demo.py starts a helper that unpickles
   whatever is posted to it, and it listens on every network interface. Anyone
   who can reach the port could run code. The patch makes it listen on this
   machine only.

A patch fails when upstream has changed the line it looks for, so moving to a
newer commit cannot drop it silently.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

_ANCHOR = re.compile(r"^(?P<indent>[ \t]*)argsorted = np\.argsort\(-skin, axis=1\)[ \t]*$", re.M)
_PATCH_LINE = "group_per_vertex = min(group_per_vertex, skin.shape[1])"

_OPEN_HOST = "host='0.0.0.0', port=BPY_PORT"
_LOCAL_HOST = "host='127.0.0.1', port=BPY_PORT"


class PatchError(RuntimeError):
    """The upstream source no longer contains the line the patch looks for."""


def patch_merge_source(source: str) -> str:
    """Return `source` with the influence count capped at the joint count."""
    if _PATCH_LINE in source:
        return source
    match = _ANCHOR.search(source)
    if match is None:
        raise PatchError("merge.py no longer contains `argsorted = np.argsort(-skin, axis=1)`; check the UniRig commit")
    indent = match.group("indent")
    comment = f"{indent}# Patched: a skeleton with fewer than group_per_vertex joints has fewer skin columns.\n"
    return source[: match.start()] + comment + f"{indent}{_PATCH_LINE}\n" + source[match.start():]


def patch_bpy_server_source(source: str) -> str:
    """Return `source` with the helper listening on the loopback address."""
    if _LOCAL_HOST in source:
        return source
    if source.count(_OPEN_HOST) != 1:
        raise PatchError(f"bpy_server.py no longer contains `{_OPEN_HOST}`; check the SkinTokens commit")
    return source.replace(_OPEN_HOST, _LOCAL_HOST)


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print("usage: upstream_patches.py <UniRig folder> <SkinTokens folder>", file=sys.stderr)
        return 2
    for path, patch in (
        (Path(argv[1]) / "src/inference/merge.py", patch_merge_source),
        (Path(argv[2]) / "src/server/bpy_server.py", patch_bpy_server_source),
    ):
        path.write_text(patch(path.read_text()))
        print(f"patched {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
