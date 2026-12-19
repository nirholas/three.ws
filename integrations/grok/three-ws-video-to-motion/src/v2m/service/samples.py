"""CC0 sample motions shipped with the service (captured with this pipeline from CC0 videos)."""

from __future__ import annotations

import os
import re

from ..util import read_json

SAMPLES_DIR = os.environ.get("V2M_SAMPLES", os.path.join(os.path.dirname(__file__), "..", "samples_data"))
_ID = re.compile(r"^sample_[a-z0-9_]{1,40}$")


def sample_dir(sample_id: str) -> str:
    if not _ID.match(sample_id):
        return os.path.join(SAMPLES_DIR, "_invalid_")
    return os.path.join(SAMPLES_DIR, sample_id)


def list_samples(public_url: str) -> list[dict]:
    out: list[dict] = []
    if not os.path.isdir(SAMPLES_DIR):
        return out
    for sid in sorted(os.listdir(SAMPLES_DIR)):
        d = sample_dir(sid)
        meta_path = os.path.join(d, "sample.json")
        if not _ID.match(sid) or not os.path.exists(meta_path):
            continue
        meta = read_json(meta_path)
        manifest = read_json(os.path.join(d, "manifest.json"))
        files = {n: f"{public_url}/samples/{sid}/{n}" for n in manifest["files"] if n != "manifest.json"}
        out.append({"motion_id": sid, "title": meta["title"], "description": meta["description"],
                    "duration_s": manifest["duration_s"], "license": "CC0-1.0", "source": meta["source"],
                    "preview_url": f"{public_url}/m/{sid}", "files": files})
    return out
