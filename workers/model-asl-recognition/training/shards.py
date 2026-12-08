"""Read the landmark shards prepare_popsign.py writes, from GCS or a local dir.

Layout under the dataset root (gs://three-ws-datasets/popsign_v1_0 or ./data):

    landmarks/<split>/<sign>.npz   frames (sum T, 390) float32, NaN = missing,
                                   lengths (n,), signers (n,), files (n,), fps (n,)
    manifest/<split>/<sign>.json   archive sha256, counts, signer ids

Shared by train_islr.py and eval_islr.py so both see the same samples.
"""

from __future__ import annotations

import json
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np


def _split_uri(uri: str) -> tuple[str, str]:
    bucket, _, prefix = uri[5:].partition("/")
    return bucket, prefix.rstrip("/")


def list_signs(root: str, split: str) -> list[str]:
    """Sign names that have a landmark shard in this split."""
    if root.startswith("gs://"):
        from google.cloud import storage

        bucket, prefix = _split_uri(root)
        blobs = storage.Client().list_blobs(bucket, prefix=f"{prefix}/landmarks/{split}/")
        names = [b.name.rsplit("/", 1)[-1] for b in blobs]
    else:
        names = [p.name for p in (Path(root) / "landmarks" / split).glob("*.npz")]
    return sorted(n[: -len(".npz")] for n in names if n.endswith(".npz"))


def fetch(root: str, split: str, signs: list[str], cache: str) -> dict[str, Path]:
    """Local paths of the shards, downloading from GCS into cache when needed."""
    if not root.startswith("gs://"):
        return {s: Path(root) / "landmarks" / split / f"{s}.npz" for s in signs}
    from google.cloud import storage

    bucket_name, prefix = _split_uri(root)
    bucket = storage.Client().bucket(bucket_name)
    dest_dir = Path(cache) / split
    dest_dir.mkdir(parents=True, exist_ok=True)

    def one(sign: str) -> tuple[str, Path]:
        dest = dest_dir / f"{sign}.npz"
        if not dest.exists():
            tmp = dest.with_suffix(".part")
            bucket.blob(f"{prefix}/landmarks/{split}/{sign}.npz").download_to_filename(str(tmp))
            os.replace(tmp, dest)
        return sign, dest

    with ThreadPoolExecutor(16) as pool:
        return dict(pool.map(one, signs))


@dataclass
class Split:
    """Every clip of one split: raw (T, 390) frames plus label, signer, file."""

    name: str
    clips: list[np.ndarray] = field(default_factory=list)
    labels: list[int] = field(default_factory=list)
    signers: list[str] = field(default_factory=list)
    files: list[str] = field(default_factory=list)

    def __len__(self) -> int:
        return len(self.clips)


def load_split(
    root: str,
    split: str,
    label_map: dict[str, int],
    cache: str,
    dtype=np.float32,
    max_per_class: int | None = None,
) -> Split:
    """Load a split's shards; a sign missing from label_map is an error, since
    the label file and the data must describe the same vocabulary."""
    signs = list_signs(root, split)
    unknown = sorted(set(signs) - set(label_map))
    if unknown:
        raise ValueError(f"{split} has signs outside the label map: {unknown[:5]}")
    out = Split(split)
    for sign, path in sorted(fetch(root, split, signs, cache).items()):
        with np.load(path, allow_pickle=False) as z:
            frames, lengths = z["frames"], z["lengths"]
            signers, files = z["signers"], z["files"]
        offsets = np.concatenate([[0], np.cumsum(lengths)])
        n = len(lengths) if max_per_class is None else min(len(lengths), max_per_class)
        for i in range(n):
            if lengths[i] <= 0:
                continue
            out.clips.append(frames[offsets[i] : offsets[i + 1]].astype(dtype, copy=False))
            out.labels.append(label_map[sign])
            out.signers.append(str(signers[i]))
            out.files.append(str(files[i]))
    return out


def label_map_from(root: str, split: str = "train") -> dict[str, int]:
    """{sign: index}, sorted by name, from the signs present in a split."""
    return {s: i for i, s in enumerate(list_signs(root, split))}


def read_json(uri: str) -> dict:
    if uri.startswith("gs://"):
        from google.cloud import storage

        bucket, key = _split_uri(uri)
        return json.loads(storage.Client().bucket(bucket).blob(key).download_as_text())
    return json.loads(Path(uri).read_text())


def upload_dir(local: Path, uri: str) -> None:
    """Copy every file under local to uri (gs://) or a local directory."""
    files = [p for p in local.rglob("*") if p.is_file()]
    if not uri.startswith("gs://"):
        dest = Path(uri)
        for p in files:
            target = dest / p.relative_to(local)
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.resolve() != p.resolve():
                target.write_bytes(p.read_bytes())
        return
    from google.cloud import storage

    bucket_name, prefix = _split_uri(uri)
    bucket = storage.Client().bucket(bucket_name)
    for p in files:
        bucket.blob(f"{prefix}/{p.relative_to(local).as_posix()}").upload_from_filename(str(p))
