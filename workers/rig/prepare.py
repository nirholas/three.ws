"""Download and check one model, in a process of its own.

    echo '{"url": ..., "folder": ..., "allow_local": false}' | python prepare.py

children.py runs this with limits on memory and time, so a hostile file can
only take this process down. It writes two files into the folder:
  input.glb     the caller's model, decompressed if it used meshopt
  geometry.glb  the triangles alone, which is all the predictor needs
and prints one JSON line: {"silhouette": ...}, {"invalid": reason} when the
caller sent something unusable, or {"failed": message}.
"""

from __future__ import annotations

import json
import logging
import os
import resource
import sys
from pathlib import Path

import httpx

from worker_security import fetch_remote_bytes, safe_error

MAX_GLB_BYTES = 64 * 1024 * 1024
MEMORY_BYTES = 4 * 1024 * 1024 * 1024
MAX_DECODED_BYTES = 512 * 1024 * 1024
USER_AGENT = "rig-worker/1.0"
FETCH_TIMEOUT_S = 60.0


def fetch(url: str, allow_local: bool) -> bytes:
    headers = {"User-Agent": USER_AGENT}
    if not allow_local:
        return fetch_remote_bytes(url, timeout=FETCH_TIMEOUT_S, max_bytes=MAX_GLB_BYTES, headers=headers)
    data = bytearray()
    with httpx.stream("GET", url, follow_redirects=True, timeout=FETCH_TIMEOUT_S, headers=headers) as resp:
        resp.raise_for_status()
        for chunk in resp.iter_bytes(65536):
            data += chunk
            if len(data) > MAX_GLB_BYTES:
                raise ValueError(f"response exceeded {MAX_GLB_BYTES} bytes")
    return bytes(data)


def prepare(url: str, folder: Path, allow_local: bool) -> dict:
    from gltf_meshopt import decode_if_meshopt
    from mesh_classify import classify_mesh
    from rig_glb import validate_input_mesh

    try:
        data = fetch(url, allow_local)
    except httpx.HTTPStatusError as exc:
        return {"invalid": f"glb_url returned HTTP {exc.response.status_code}"}
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        # Only the type: the text holds the URL, which may be signed.
        return {"invalid": f"could not fetch glb_url: {type(exc).__name__}"}
    # Refused addresses, oversized files, failed decodes and InvalidMeshError
    # are all ValueErrors with a message about the caller's input.
    data, _ = decode_if_meshopt(data, ".glb")
    mesh = validate_input_mesh(data)
    (folder / "input.glb").write_bytes(data)
    (folder / "geometry.glb").write_bytes(mesh.export(file_type="glb"))
    return {"silhouette": classify_mesh(mesh.vertices)}


def main() -> None:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s %(message)s")
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_DECODED_BYTES, MAX_DECODED_BYTES))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    job = json.load(sys.stdin)
    try:
        answer = prepare(job["url"], Path(job["folder"]), bool(job.get("allow_local")))
    except MemoryError:
        answer = {"invalid": "this model needs more memory to read than the limit allows"}
    except ValueError as exc:
        answer = {"invalid": str(exc)[:500]}
    except Exception as exc:
        answer = {"failed": safe_error(exc, context="preparing the model")}
    print(json.dumps(answer), flush=True)
    os._exit(0)  # nothing to clean up, and a stuck library thread must not keep us


if __name__ == "__main__":
    main()
