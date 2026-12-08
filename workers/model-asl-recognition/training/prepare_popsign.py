"""Extract PopSign ASL v1.0 videos into landmark shards for train_islr.py.

One run handles one (split, sign) archive of the public PopSign release
(https://signdata.cc.gatech.edu/data/popsign_v1_0/game/<split>/<sign>.tar,
CC BY 4.0). It streams the tar once and, in the same pass:

  * mirrors the untouched archive to GCS (raw/, Coldline) and hashes it,
  * runs every video through MediaPipe HolisticLandmarker (the same
    holistic_landmarker.task and tasks-vision release the browser uses in
    src/sign-input.js), reduced to the 390-column layout GET /schema serves
    (columns.py), so training sees exactly what the browser sends,
  * writes landmarks/<split>/<sign>.npz and a manifest/<split>/<sign>.json
    with the archive sha256, byte count, video count and every signer id.

Runs as a Cloud Run job task (CLOUD_RUN_TASK_INDEX picks the archive from the
sorted plan of every split and sign), or locally for one archive:

    python prepare_popsign.py --split test --sign TV --out gs://three-ws-datasets/popsign_v1_0
    python prepare_popsign.py --split test --sign TV --out ./data --limit 5

A task whose manifest already exists is skipped, so a re-run only redoes
failed archives. Only the "game" videos are used: PopSign files the other
recordings under non-game because they show a different sign than the label.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import random
import re
import shutil
import sys
import queue
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

BASE_URL = "https://signdata.cc.gatech.edu/data/popsign_v1_0/game"
SPLITS = ("train", "val", "test")
# Frames are downscaled so the long side is at most this many pixels before
# detection. PopSign is 1080x1920 portrait; the browser captures 640x480, so
# 960 keeps more detail than serving ever sees while halving decode cost.
MAX_SIDE = 960
SIGNER_RE = re.compile(r"4a\.(\d+)-")
LISTING_RE = re.compile(r'href="([^"/?]+)\.tar/?"')
USER_AGENT = "three.ws-popsign-prep/1.0 (+https://three.ws/sign-language)"


def parse_listing(html: str) -> list[str]:
    """Sign names from a PopSign split directory listing, sorted and unique."""
    return sorted(set(LISTING_RE.findall(html)))


def signer_from_filename(name: str) -> str:
    """'TV/gtsignstudy4a.8039-TV-2023_...mp4' -> '8039'. PopSign names every
    clip after the participant, which is what the signer-disjoint split needs."""
    m = SIGNER_RE.search(Path(name).name)
    if not m:
        raise ValueError(f"no signer id in {name!r}")
    return m.group(1)


def plan(listings: dict[str, list[str]]) -> list[tuple[str, str]]:
    """Every (split, sign) archive in a stable order: the task index space."""
    return [(split, sign) for split in SPLITS for sign in listings[split]]


RETRY_STATUS = {429, 500, 502, 503, 504}


def fetch(url: str, timeout: float = 60.0, attempts: int = 9):
    """GET with patient retries. The PopSign host is a single lighttpd server
    that answers 503 when it is busy, so back off (jittered, capped at two
    minutes) instead of failing the task."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(attempts):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            if e.code not in RETRY_STATUS or attempt == attempts - 1:
                raise
        except OSError:
            if attempt == attempts - 1:
                raise
        time.sleep(min(120.0, 2.0 ** attempt) * (0.5 + random.random()))
    raise RuntimeError("unreachable")


def fetch_listing(split: str) -> list[str]:
    with fetch(f"{BASE_URL}/{split}/") as r:
        return parse_listing(r.read().decode("utf-8", "replace"))


def read_text(uri: str) -> str:
    if uri.startswith("gs://"):
        from google.cloud import storage

        bucket, _, key = uri[5:].partition("/")
        return storage.Client().bucket(bucket).blob(key).download_as_text()
    return Path(uri).read_text()


def load_plan(uri: str | None) -> list[tuple[str, str]]:
    """The task index space. Read from a saved plan when one is given, so a
    job's tasks do not each hit the host's directory listings at start-up."""
    if uri:
        return [tuple(t) for t in json.loads(read_text(uri))["plan"]]
    return plan({s: fetch_listing(s) for s in SPLITS})


class TeeReader(io.RawIOBase):
    """Read-through wrapper: every byte read is hashed and copied to a sink."""

    def __init__(self, src, sink=None):
        self.src, self.sink = src, sink
        self.sha = hashlib.sha256()
        self.bytes = 0

    def readable(self) -> bool:
        return True

    def readinto(self, b) -> int:
        chunk = self.src.read(len(b))
        if not chunk:
            return 0
        n = len(chunk)
        b[:n] = chunk
        self.sha.update(chunk)
        self.bytes += n
        if self.sink is not None:
            self.sink.write(chunk)
        return n


class ThreadedSink:
    """Hands writes to a background thread, so mirroring the archive to GCS
    (a blocking resumable upload) never stalls the download it copies."""

    def __init__(self, writer, depth: int = 32):
        self.writer = writer
        self.q: queue.Queue = queue.Queue(maxsize=depth)
        self.error: BaseException | None = None
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self) -> None:
        while (chunk := self.q.get()) is not None:
            if self.error is None:
                try:
                    self.writer.write(chunk)
                except BaseException as e:  # surfaced by write()/close()
                    self.error = e

    def write(self, chunk: bytes) -> None:
        if self.error is not None:
            raise self.error
        self.q.put(bytes(chunk))

    def close(self) -> None:
        self.q.put(None)
        self.thread.join()
        if self.error is not None:
            raise self.error
        self.writer.close()


# --- per-video work, run in worker processes --------------------------------

_landmark_model = None
_parsed = None


def _init_worker(model_path: str) -> None:
    global _landmark_model, _parsed
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from columns import load_columns, parse_columns

    _landmark_model = model_path
    _parsed = parse_columns(load_columns())


def extract_video(path: str) -> tuple[np.ndarray, float]:
    """One video -> ((frames, 390) float32 with NaN for absent landmarks, fps).

    A fresh landmarker per clip so tracking state never leaks between clips,
    in VIDEO mode with the clip's own timestamps, as the browser runs it."""
    import cv2
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    from columns import result_to_row

    options = vision.HolisticLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=_landmark_model),
        running_mode=vision.RunningMode.VIDEO,
    )
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    if not np.isfinite(fps) or fps <= 1:
        fps = 30.0
    rows = []
    with vision.HolisticLandmarker.create_from_options(options) as lm:
        i = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            h, w = frame.shape[:2]
            s = MAX_SIDE / max(h, w)
            if s < 1:
                frame = cv2.resize(frame, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            rows.append(result_to_row(lm.detect_for_video(image, int(i * 1000 / fps)), _parsed))
            i += 1
    cap.release()
    arr = np.stack(rows) if rows else np.zeros((0, len(_parsed)), dtype=np.float32)
    return arr, float(fps)


def _extract_safe(path: str):
    try:
        arr, fps = extract_video(path)
        return path, arr, fps, None
    except Exception as e:  # one unreadable clip must not sink the archive
        return path, None, 0.0, f"{type(e).__name__}: {e}"
    finally:
        # The clip sits on the job's in-memory disk; free it as soon as it is read.
        Path(path).unlink(missing_ok=True)


# --- output -----------------------------------------------------------------


class Output:
    """A local directory or a gs:// prefix, behind the same three calls."""

    def __init__(self, root: str):
        self.root = root.rstrip("/")
        self.gcs = self.root.startswith("gs://")
        if self.gcs:
            from google.cloud import storage

            bucket, _, prefix = self.root[5:].partition("/")
            self.bucket = storage.Client().bucket(bucket)
            self.prefix = prefix.strip("/")

    def _key(self, rel: str) -> str:
        return f"{self.prefix}/{rel}" if self.prefix else rel

    def exists(self, rel: str) -> bool:
        if self.gcs:
            return self.bucket.blob(self._key(rel)).exists()
        return Path(self.root, rel).exists()

    def put_file(self, rel: str, local: str) -> None:
        if self.gcs:
            self.bucket.blob(self._key(rel)).upload_from_filename(local, timeout=600)
        else:
            dest = Path(self.root, rel)
            dest.parent.mkdir(parents=True, exist_ok=True)
            Path(local).replace(dest)

    def put_json(self, rel: str, obj) -> None:
        data = json.dumps(obj, indent=1, sort_keys=True)
        if self.gcs:
            self.bucket.blob(self._key(rel)).upload_from_string(data, content_type="application/json")
        else:
            dest = Path(self.root, rel)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(data, encoding="utf-8")

    def raw_sink(self, rel: str):
        """Writable stream that mirrors the archive (Coldline: an archive copy)."""
        if not self.gcs:
            return None
        blob = self.bucket.blob(self._key(rel))
        blob.storage_class = "COLDLINE"
        return ThreadedSink(blob.open("wb", chunk_size=64 * 1024 * 1024, content_type="application/x-tar"))


def _download(url: str, split: str, sign: str, out: "Output", limit: int | None, on_file=None):
    """Stream one archive: extract its mp4s to a temp dir while hashing it and
    mirroring it to raw/ in the same pass. on_file(path) is called as each clip
    lands, so landmark extraction overlaps the rest of the download.

    Returns (tmp_dir, files, tee, truncated). `truncated` is True when the host
    sent every byte it advertised but the tar stops inside a member (PopSign's
    test/into.tar is published that way): the complete clips are kept and the
    cut one is dropped, because no retry can fetch more. A stream that ends
    short of its Content-Length is a dropped connection and raises, so the
    caller retries; tarfile alone would read a cut inside a header as a clean
    end of archive."""
    tmp = Path(tempfile.mkdtemp(prefix=f"popsign-{split}-{sign}-"))
    sink = out.raw_sink(f"raw/game/{split}/{sign}.tar") if limit is None else None
    files: list[str] = []
    truncated = False
    try:
        with fetch(url, timeout=120) as resp:
            advertised = int(resp.headers.get("Content-Length") or 0)
            tee = TeeReader(resp, sink)
            dest = None
            try:
                with tarfile.open(fileobj=io.BufferedReader(tee, 8 * 1024 * 1024), mode="r|") as tar:
                    for member in tar:
                        if not member.isfile() or not member.name.lower().endswith(".mp4"):
                            continue
                        if limit is not None and len(files) >= limit:
                            break
                        dest = tmp / Path(member.name).name
                        with tar.extractfile(member) as src, open(dest, "wb") as dst:
                            while True:
                                buf = src.read(1 << 20)
                                if not buf:
                                    break
                                dst.write(buf)
                        files.append(str(dest))
                        dest = None
                        if on_file is not None:
                            on_file(files[-1])
            except (tarfile.ReadError, EOFError):
                if limit is not None or not advertised or tee.bytes < advertised:
                    raise
                truncated = True
                if dest is not None:
                    dest.unlink(missing_ok=True)
            if limit is None:
                # Drain any tar padding so the hash and the mirror cover the whole file.
                while tee.read(1 << 20):
                    pass
                if advertised and tee.bytes != advertised:
                    raise OSError(f"{split}/{sign}: stream ended at {tee.bytes} of {advertised} bytes")
        if sink is not None:
            sink.close()
    except BaseException:
        # The job runs on an in-memory disk: never leak a failed attempt's clips.
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return tmp, files, tee, truncated


def process_archive(split: str, sign: str, out: Output, model_path: str, workers: int, limit: int | None) -> dict:
    manifest_rel = f"manifest/{split}/{sign}.json"
    if limit is None and out.exists(manifest_rel):
        print(json.dumps({"skip": f"{split}/{sign}", "reason": "manifest exists"}), flush=True)
        return {}
    url = f"{BASE_URL}/{split}/{sign}.tar"
    t0 = time.time()
    seqs, signers, names, fps_list, failures = [], [], [], [], []
    with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker, initargs=(model_path,)) as pool:
        for attempt in range(4):
            futures = []
            try:
                tmp, files, tee, truncated = _download(
                    url, split, sign, out, limit, on_file=lambda p: futures.append(pool.submit(_extract_safe, p))
                )
                break
            except (OSError, tarfile.TarError, EOFError) as e:
                # A dropped stream restarts the archive from byte 0; the half
                # written mirror upload is abandoned (never finalised) and the
                # clips already queued are dropped with their temp dir.
                for f in futures:
                    f.cancel()
                print(json.dumps({"retry": f"{split}/{sign}", "attempt": attempt + 1, "error": repr(e)}), flush=True)
                if attempt == 3:
                    raise
                time.sleep(30 * (attempt + 1))
        t_dl = time.time() - t0
        results = sorted((f.result() for f in futures), key=lambda r: r[0])
    for path, arr, fps, err in results:
        name = Path(path).name
        Path(path).unlink(missing_ok=True)
        if err is not None or arr is None or len(arr) == 0:
            failures.append({"file": name, "error": err or "no frames decoded"})
            continue
        seqs.append(arr)
        signers.append(signer_from_filename(name))
        names.append(name)
        fps_list.append(fps)
    tmp.rmdir()
    if files and len(seqs) < 0.5 * len(files):
        # A broken environment fails every clip the same way. Writing that
        # manifest would mark the archive done forever, so fail the task.
        raise RuntimeError(f"{split}/{sign}: only {len(seqs)}/{len(files)} clips extracted; first error: {failures[0]['error']}")

    lengths = np.array([len(s) for s in seqs], dtype=np.int32)
    frames = np.concatenate(seqs) if seqs else np.zeros((0, 390), dtype=np.float32)
    with tempfile.NamedTemporaryFile(suffix=".npz", delete=False) as f:
        local_npz = f.name
    np.savez_compressed(
        local_npz,
        frames=frames.astype(np.float32),
        lengths=lengths,
        signers=np.array(signers),
        files=np.array(names),
        fps=np.array(fps_list, dtype=np.float32),
    )
    out.put_file(f"landmarks/{split}/{sign}.npz", local_npz)
    Path(local_npz).unlink(missing_ok=True)

    hand_cols = _hand_x_columns()
    hands_seen = float(np.mean([np.isfinite(s[:, hand_cols]).any(axis=1).mean() for s in seqs])) if seqs else 0.0
    manifest = {
        "split": split,
        "sign": sign,
        "source_url": url,
        "licence": "CC BY 4.0",
        "archive_sha256": tee.sha.hexdigest() if limit is None else None,
        "archive_bytes": tee.bytes,
        "videos": len(files),
        "truncated_source": truncated,
        "extracted": len(seqs),
        "failed": failures,
        "frames_total": int(lengths.sum()),
        "frames_median": int(np.median(lengths)) if len(lengths) else 0,
        "hand_frame_fraction": round(hands_seen, 4),
        "signers": sorted(set(signers)),
        "download_s": round(t_dl, 1),
        "total_s": round(time.time() - t0, 1),
        "landmark_model": Path(model_path).name,
        "landmark_model_sha256": _sha256_file(model_path),
        "mediapipe": _mediapipe_version(),
        "max_side": MAX_SIDE,
    }
    if limit is None:
        out.put_json(manifest_rel, manifest)
    print(json.dumps({k: v for k, v in manifest.items() if k not in ("failed", "signers")}), flush=True)
    return manifest


def _hand_x_columns() -> list[int]:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from columns import load_columns, parse_columns

    return [i for i, (c, g, _) in enumerate(parse_columns(load_columns())) if c == "x" and g.endswith("hand")]


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _mediapipe_version() -> str:
    from importlib.metadata import version

    return version("mediapipe")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="gs://bucket/prefix or a local directory")
    ap.add_argument("--holistic-model", default=os.environ.get("HOLISTIC_MODEL", "holistic_landmarker.task"))
    ap.add_argument("--split", choices=SPLITS)
    ap.add_argument("--sign")
    ap.add_argument("--task-index", type=int, default=int(os.environ.get("CLOUD_RUN_TASK_INDEX", "-1")))
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 1)
    ap.add_argument("--limit", type=int, help="local trial: only the first N clips, nothing mirrored")
    ap.add_argument("--plan", default=os.environ.get("PLAN_URI"), help="saved plan JSON (local or gs://) from --print-plan")
    ap.add_argument("--print-plan", action="store_true")
    args = ap.parse_args()

    if args.split and args.sign:
        jobs = [(args.split, args.sign)]
    else:
        tasks = load_plan(None if args.print_plan else args.plan)
        if args.print_plan:
            print(json.dumps({"tasks": len(tasks), "plan": tasks}))
            return
        if args.task_index < 0:
            ap.error("give --split and --sign, or run as a Cloud Run job task")
        count = int(os.environ.get("CLOUD_RUN_TASK_COUNT", "1"))
        # Fewer tasks than archives is allowed: task i takes every count-th one.
        jobs = tasks[args.task_index :: count]
    out = Output(args.out)
    for split, sign in jobs:
        process_archive(split, sign, out, args.holistic_model, args.workers, args.limit)


if __name__ == "__main__":
    main()
