"""EXT_meshopt_compression decoding for caller-supplied glTF input.

A compressed asset stores its geometry in compressed buffer views and declares
a second, empty "fallback" buffer, which the glTF reader here cannot use. The
gltfpack command line tool, from the project that defines the format, rewrites
it as plain glTF first.

The Dockerfile installs gltfpack, pinned by release tag and checksum. Outside
Docker, put it on PATH or point GLTFPACK_BIN at it.
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

log = logging.getLogger("gltf-meshopt")

MESHOPT_EXTENSION = "EXT_meshopt_compression"
GLTFPACK_BIN = os.environ.get("GLTFPACK_BIN", "gltfpack")
GLTFPACK_TIMEOUT_S = int(os.environ.get("GLTFPACK_TIMEOUT_S", "120"))


def gltf_document(data: bytes, suffix: str = ".glb") -> Optional[dict]:
    """The glTF JSON of a .glb/.gltf payload, or None when it is neither."""
    if suffix == ".gltf":
        try:
            return json.loads(data)
        except ValueError:
            return None
    if suffix != ".glb" or len(data) < 20 or data[:4] != b"glTF":
        return None
    chunk_length = int.from_bytes(data[12:16], "little")
    if data[16:20] != b"JSON":
        return None
    try:
        return json.loads(data[20:20 + chunk_length])
    except ValueError:
        return None


def uses_meshopt(document: Optional[dict]) -> bool:
    """True when the asset needs a meshopt decode before any reader can use it.

    Checked against both extension lists: an asset that only *uses* the
    extension still stores its geometry in the compressed views, and its
    fallback buffer stays empty until something decodes into it.
    """
    if not document:
        return False
    declared = set(document.get("extensionsRequired") or []) | set(document.get("extensionsUsed") or [])
    return MESHOPT_EXTENSION in declared


def external_references(document: Optional[dict]) -> list[str]:
    """Every buffer or image URI that would make a reader touch a resource
    outside the payload itself.

    gltfpack (cgltf) resolves buffers[].uri and images[].uri relative to the
    input file's directory and reads absolute paths verbatim, so a caller
    naming "../../etc/passwd" would get that file back inside the decoded GLB.
    Only inline `data:` URIs are self-contained; a GLB buffer with no uri is
    its own BIN chunk.
    """
    if not isinstance(document, dict):
        return []
    found: list[str] = []
    for field in ("buffers", "images"):
        entries = document.get(field)
        if not isinstance(entries, list):
            continue
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            uri = entry.get("uri")
            if uri is None:
                continue
            if not isinstance(uri, str) or not uri.startswith("data:"):
                found.append(str(uri))
    return found


def self_contained(data: bytes, suffix: str = ".glb") -> bytes:
    """The same asset with its JSON written out again from the checked document.

    A crafted file can repeat a key or escape it so that Python and gltfpack
    read different values, which would let a path past external_references().
    After this, gltfpack can only see what was checked.
    """
    document = gltf_document(data, suffix)
    if not isinstance(document, dict):
        raise ValueError("input is not a readable glTF asset")
    external = external_references(document)
    if external:
        shown = ", ".join(repr(uri[:80]) for uri in external[:3])
        raise ValueError(
            f"input references external resources ({shown}); only self-contained glTF is accepted"
        )
    text = json.dumps(document, separators=(",", ":"), allow_nan=False).encode("ascii")
    if suffix == ".gltf":
        return text
    text += b" " * (-len(text) % 4)
    chunks = len(text).to_bytes(4, "little") + b"JSON" + text
    at = 20 + int.from_bytes(data[12:16], "little")
    if data[at + 4:at + 8] == b"BIN\0":
        body = data[at + 8:at + 8 + int.from_bytes(data[at:at + 4], "little")]
        body += b"\0" * (-len(body) % 4)
        chunks += len(body).to_bytes(4, "little") + b"BIN\0" + body
    return b"glTF" + (2).to_bytes(4, "little") + (12 + len(chunks)).to_bytes(4, "little") + chunks


def transcode_meshopt(data: bytes, suffix: str = ".glb") -> bytes:
    """Rewrite a meshopt-compressed asset as a plain GLB with gltfpack.

    `-noq` keeps the source quantization instead of re-quantizing on the way
    out, so downstream geometry is derived from what the author shipped.

    Inputs that reference external files are refused before the binary runs,
    because gltfpack would read those paths off the worker's filesystem.
    """
    data = self_contained(data, suffix)
    with tempfile.TemporaryDirectory() as tmpdir:
        src = Path(tmpdir) / f"input{suffix}"
        dst = Path(tmpdir) / "decoded.glb"
        src.write_bytes(data)
        try:
            proc = subprocess.run(
                [GLTFPACK_BIN, "-i", str(src), "-o", str(dst), "-noq"],
                capture_output=True,
                cwd=tmpdir,
                # Untrusted input: the decoder gets none of this service's settings.
                env={"PATH": os.environ.get("PATH", os.defpath)},
                timeout=GLTFPACK_TIMEOUT_S,
            )
        except FileNotFoundError as exc:
            raise ValueError(
                f"input uses {MESHOPT_EXTENSION} and the gltfpack decoder is not installed"
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise ValueError(f"{MESHOPT_EXTENSION} decode timed out") from exc
        if proc.returncode != 0 or not dst.exists():
            detail = (proc.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            raise ValueError(f"{MESHOPT_EXTENSION} decode failed: {detail[-1][:200] if detail else 'no output'}")
        return dst.read_bytes()


def decode_if_meshopt(data: bytes, suffix: str = ".glb") -> tuple[bytes, str]:
    """Return (data, suffix) ready for the reader, decoding meshopt when present.

    A payload that is not compressed glTF is handed back untouched, so this is
    safe to call on every input path.
    """
    if not uses_meshopt(gltf_document(data, suffix)):
        return data, suffix
    log.info("input declares %s; decoding with gltfpack before load", MESHOPT_EXTENSION)
    return transcode_meshopt(data, suffix), ".glb"
