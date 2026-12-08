"""The pinned Kimodo weight tree: what is staged, where it lives, and how a cold
start proves it before loading a byte.

Shared by stage_weights.py (which builds the tree in the weights bucket) and
kimodo_sampler.py (which refuses to load a tree that drifted). Standard library
only, so the staging step runs on a bare python image.

Layout under the weights root (gs://three-ws-model-weights-euw4/kimodo, mounted
read-only at /weights/kimodo):

  checkpoints/Kimodo-SOMA-SEED-v1.1/                         CHECKPOINT_DIR for kimodo
  text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp/
  text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised/
  text-encoders/meta-llama/Meta-Llama-3-8B-Instruct/          TEXT_ENCODERS_DIR for kimodo
  MANIFEST.json   every file with its staged size and SHA-256
  REVISION        STAGED_REVISION, written last: its presence marks the tree complete
"""

from __future__ import annotations

import json
import os
import threading
import time

# Every repository is pinned to a commit, so an upstream re-upload can never
# change what serves without a code change. Only the SOMA-SEED checkpoint is
# listed (the one checkpoint work order 872 cleared); the research-only
# Kimodo-SMPLX-RP-v1 and every other variant are never staged.
PINS = (
    {
        "repo": "nvidia/Kimodo-SOMA-SEED-v1.1",
        "revision": "aae3af194322c60d21bc44062b64c3fec912be50",
        "dest": "checkpoints/Kimodo-SOMA-SEED-v1.1",
        "license": "NVIDIA Open Model License",
        "gated": False,
    },
    {
        "repo": "McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp",
        "revision": "31474e395ada192e8ed1586db6be79fb3b70c9c0",
        "dest": "text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp",
        "license": "MIT",
        "gated": False,
    },
    {
        "repo": "McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised",
        "revision": "baa8ebf04a1c2500e61288e7dad65e8ae42601a7",
        "dest": "text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised",
        "license": "MIT",
        "gated": False,
    },
    {
        # Gated on the Hub ("manual" approval): the owner accepts the Llama 3
        # Community License once, and the staging build reads a token from
        # Secret Manager. Only the transformers-format shards are staged; the
        # 16 GB original/consolidated.00.pth duplicate is skipped.
        "repo": "meta-llama/Meta-Llama-3-8B-Instruct",
        "revision": "8afb486c1db24fe5011ec46dfbe5b5dccdb575c2",
        "dest": "text-encoders/meta-llama/Meta-Llama-3-8B-Instruct",
        "license": "Meta Llama 3 Community License",
        "gated": True,
    },
)

# Hub bookkeeping nothing at runtime reads. LICENSE / USE_POLICY.md are kept:
# the licenses travel with the weights they govern.
SKIP_FILES = frozenset({".gitattributes", "README.md"})
SKIP_PREFIXES = ("original/",)

LLAMA_DEST = PINS[3]["dest"]
# The adapters whose `base_model_name_or_path` names the gated Hub repo.
# transformers resolves that name when it loads the mntp adapter, so staging
# rewrites it to the mounted copy (with HF_HUB_OFFLINE set, a Hub name would be
# a load error). config.json's `_name_or_path` is NOT touched: LLM2Vec compares
# it to "meta-llama/Meta-Llama-3-8B-Instruct" to pick the Llama 3 prompt
# template.
ADAPTER_CONFIGS = (
    PINS[1]["dest"] + "/adapter_config.json",
    PINS[2]["dest"] + "/adapter_config.json",
)

STAGED_REVISION = "+".join(f"{p['repo']}@{p['revision'][:12]}" for p in PINS)
DEFAULT_MOUNT_ROOT = "/weights/kimodo"


def wanted(path: str) -> bool:
    return path not in SKIP_FILES and not path.startswith(SKIP_PREFIXES)


def verify_tree(root: str, expected: str = STAGED_REVISION) -> dict:
    """Prove the staged tree before loading it: REVISION names this code's pins
    and every file MANIFEST.json lists is present at its recorded size. (The
    SHA-256 of every byte was checked against the Hub when it was staged.)
    Returns the manifest. Raises FileNotFoundError / ValueError with a message
    that says what to run."""
    try:
        with open(os.path.join(root, "REVISION")) as fh:
            have = fh.read().strip()
    except FileNotFoundError as exc:
        raise FileNotFoundError(
            f"{root}/REVISION is missing: Kimodo weights are not staged (run cloudbuild.weights.yaml)"
        ) from exc
    if have != expected:
        raise ValueError(f"{root} holds {have}; this image pins {expected} (re-run cloudbuild.weights.yaml)")
    with open(os.path.join(root, "MANIFEST.json")) as fh:
        manifest = json.load(fh)
    if manifest.get("revision") != expected:
        raise ValueError(f"MANIFEST.json is for {manifest.get('revision')}, expected {expected}")
    for name, meta in manifest["files"].items():
        path = os.path.join(root, name)
        if not os.path.isfile(path):
            raise FileNotFoundError(f"{name} is listed in MANIFEST.json but missing from {root}")
        size = os.path.getsize(path)
        if size != meta["size"]:
            raise ValueError(f"{name}: {size} bytes on disk, MANIFEST.json says {meta['size']}")
    return manifest


def warm_page_cache(root: str, manifest: dict, min_bytes: int = 64 << 20) -> dict:
    """Read every large file once, sequentially, one thread per file.

    torch and safetensors fault weights in page by page, which GCS FUSE serves
    as small random reads (model-cosmos-reason measured 196 s per 5.3 GB shard
    that way on 2026-11-16). One sequential reader per file is the access
    pattern gcsfuse streams fast; the ~18 GB lands in the page cache of the
    32 GiB instance, and the model load that follows reads from memory.
    Returns {"files", "bytes", "seconds"}.
    """
    paths = [os.path.join(root, n) for n, m in sorted(manifest["files"].items()) if m["size"] >= min_bytes]
    errors: list[str] = []

    def warm(path: str) -> None:
        try:
            with open(path, "rb", buffering=0) as fh:
                while fh.read(64 << 20):
                    pass
        except OSError as exc:
            errors.append(f"{os.path.basename(path)}: {exc}")

    started = time.monotonic()
    threads = [threading.Thread(target=warm, args=(p,)) for p in paths]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if errors:
        raise OSError("page-cache warm failed: " + "; ".join(errors))
    total = sum(os.path.getsize(p) for p in paths)
    return {"files": len(paths), "bytes": total, "seconds": round(time.monotonic() - started, 1)}
