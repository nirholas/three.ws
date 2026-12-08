"""Stage the pinned Kimodo weight tree from the Hugging Face Hub and prove every byte.

For each repository in kimodo_weights.PINS, at its pinned commit, this lists
the files with the Hub's own records (`/api/models/<repo>/revision/<sha>?blobs=true`),
downloads each wanted file from `/<repo>/resolve/<sha>/<path>`, and checks it:
LFS files against their SHA-256, every other file against its git blob id
(SHA-1 of "blob <size>\\0" + bytes). Then it rewrites the two LLM2Vec adapter
configs to name the mounted Llama 3 copy (see kimodo_weights.ADAPTER_CONFIGS)
and writes MANIFEST.json (staged size + SHA-256 of every file, and the Hub
digest it was proven against) and REVISION.

The Llama 3 base model is gated: HF_TOKEN must belong to an account that has
accepted the Meta Llama 3 Community License on its model page. Run by
cloudbuild.weights.yaml; by hand:

    HF_TOKEN=hf_... python3 stage_weights.py --out /workspace/kimodo
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from kimodo_weights import (
    ADAPTER_CONFIGS,
    DEFAULT_MOUNT_ROOT,
    LLAMA_DEST,
    PINS,
    STAGED_REVISION,
    wanted,
)

HUB = "https://huggingface.co"
CHUNK = 8 * 1024 * 1024
USER_AGENT = "three.ws-model-kimodo-stager"


def _request(url: str, token: str | None) -> urllib.request.Request:
    req = urllib.request.Request(url, headers={"user-agent": USER_AGENT})
    if token:
        req.add_header("authorization", f"Bearer {token}")
    return req


def hub_files(pin: dict, token: str | None, opener=urllib.request.urlopen) -> list[dict]:
    """Every wanted file at the pinned commit, with its size and the digest to check."""
    url = f"{HUB}/api/models/{pin['repo']}/revision/{pin['revision']}?blobs=true"
    with opener(_request(url, token), timeout=60) as resp:
        body = json.load(resp)
    if body.get("sha") != pin["revision"]:
        raise SystemExit(f"{pin['repo']}: the Hub answered for {body.get('sha')}, not the pinned {pin['revision']}")
    files = []
    for sib in body.get("siblings", []):
        path = sib["rfilename"]
        if not wanted(path):
            continue
        lfs = sib.get("lfs")
        if lfs:
            files.append({"path": path, "size": int(lfs["size"]), "algo": "sha256", "digest": lfs["sha256"]})
        else:
            files.append({"path": path, "size": int(sib["size"]), "algo": "git-sha1", "digest": sib["blobId"]})
    if not any(f["path"].endswith(".safetensors") for f in files):
        raise SystemExit(f"{pin['repo']}@{pin['revision']}: no .safetensors file listed; refusing to stage")
    return files


def file_digest(path: Path, algo: str) -> str:
    if algo == "sha256":
        h = hashlib.sha256()
    elif algo == "git-sha1":
        h = hashlib.sha1()
        h.update(f"blob {path.stat().st_size}\0".encode())
    else:
        raise ValueError(f"unknown digest {algo}")
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def sha256_file(path: Path) -> str:
    return file_digest(path, "sha256")


def download(pin: dict, name: str, dest: Path, token: str | None, opener=urllib.request.urlopen) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    url = f"{HUB}/{pin['repo']}/resolve/{pin['revision']}/{name}"
    try:
        with opener(_request(url, token), timeout=900) as resp, tmp.open("wb") as out:
            for block in iter(lambda: resp.read(CHUNK), b""):
                out.write(block)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403) and pin["gated"]:
            raise SystemExit(
                f"{pin['repo']} is gated and the Hub refused the download ({exc.code}). Accept the "
                f"{pin['license']} at {HUB}/{pin['repo']} with the account that owns HF_TOKEN, then re-run."
            ) from exc
        raise
    tmp.replace(dest)


def verify(entry: dict, path: Path) -> None:
    size = path.stat().st_size
    if size != entry["size"]:
        raise SystemExit(f"{entry['path']}: size {size} != Hub size {entry['size']}")
    digest = file_digest(path, entry["algo"])
    if digest != entry["digest"]:
        raise SystemExit(f"{entry['path']}: {entry['algo']} {digest} != Hub {entry['digest']}")


def rewrite_adapter_base(path: Path, mount_root: str) -> str:
    """Point an LLM2Vec adapter at the mounted Llama 3 copy. Returns the new base path."""
    config = json.loads(path.read_text())
    if config.get("base_model_name_or_path") != "meta-llama/Meta-Llama-3-8B-Instruct":
        raise SystemExit(
            f"{path}: base_model_name_or_path is {config.get('base_model_name_or_path')!r}, "
            "expected 'meta-llama/Meta-Llama-3-8B-Instruct'; the adapter changed upstream"
        )
    base = f"{mount_root.rstrip('/')}/{LLAMA_DEST}"
    config["base_model_name_or_path"] = base
    path.write_text(json.dumps(config, indent=2, sort_keys=True) + "\n")
    return base


def stage(out: Path, token: str | None, mount_root: str = DEFAULT_MOUNT_ROOT, opener=urllib.request.urlopen) -> dict:
    files: dict[str, dict] = {}
    for pin in PINS:
        if pin["gated"] and not token:
            raise SystemExit(f"HF_TOKEN is required: {pin['repo']} is gated ({pin['license']})")
        for entry in hub_files(pin, token, opener):
            rel = f"{pin['dest']}/{entry['path']}"
            path = out / rel
            if not (path.exists() and path.stat().st_size == entry["size"]):
                print(f"download {pin['repo']}/{entry['path']} ({entry['size']} bytes)", flush=True)
                download(pin, entry["path"], path, token, opener)
            verify(entry, path)
            files[rel] = {"hub": f"{entry['algo']}:{entry['digest']}"}
            print(f"ok {rel}", flush=True)
    for rel in ADAPTER_CONFIGS:
        if rel not in files:
            raise SystemExit(f"{rel} was not staged; the adapter repository layout changed upstream")
        base = rewrite_adapter_base(out / rel, mount_root)
        files[rel]["rewritten"] = f"base_model_name_or_path={base}"
    for rel, meta in files.items():
        path = out / rel
        meta["size"] = path.stat().st_size
        meta["sha256"] = sha256_file(path)
    manifest = {
        "revision": STAGED_REVISION,
        "mount_root": mount_root,
        "sources": [{k: p[k] for k in ("repo", "revision", "license", "dest")} for p in PINS],
        "files": files,
    }
    (out / "MANIFEST.json").write_text(json.dumps(manifest, indent=2, sort_keys=True))
    (out / "REVISION").write_text(STAGED_REVISION + "\n")
    return manifest


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--mount-root", default=DEFAULT_MOUNT_ROOT)
    args = ap.parse_args(argv)
    manifest = stage(args.out, os.environ.get("HF_TOKEN") or None, args.mount_root)
    total = sum(f["size"] for f in manifest["files"].values())
    print(f"staged {len(manifest['files'])} files, {total} bytes, {STAGED_REVISION}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
