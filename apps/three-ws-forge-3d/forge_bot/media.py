"""Inbound image hygiene and short-lived temp files.

Every inbound photo is decoded with a pixel cap (decompression bombs), checked for a real
image format, flattened to RGB, downscaled, and re-encoded as JPEG. Re-encoding drops EXIF,
so GPS tags and device data never reach a model or the disk. Files are written mode 600
under DATA_DIR/tmp, with random names that say nothing about whose they are, and unlinked as
soon as nothing references them.
"""

from __future__ import annotations

import io
import json
import os
import secrets
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from PIL import Image, ImageOps

MAX_INPUT_BYTES = 16 * 1024 * 1024
MAX_PIXELS = 40_000_000  # ~ 8000 x 5000
MAX_SIDE = 1536
MIN_SIDE = 64
ALLOWED = {"JPEG", "PNG", "WEBP", "GIF", "MPO"}

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class BadImage(Exception):
    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


def normalize_image(data: bytes) -> bytes:
    """Validate and re-encode an untrusted image. Raises BadImage with a short reason."""
    if len(data) > MAX_INPUT_BYTES:
        raise BadImage("too_large")
    try:
        probe = Image.open(io.BytesIO(data))
        fmt = probe.format or ""
        if fmt not in ALLOWED:
            raise BadImage("unsupported_format")
        width, height = probe.size
        if width * height > MAX_PIXELS:
            raise BadImage("too_many_pixels")
        probe.seek(0)  # first frame of a GIF
        probe.load()
        image = ImageOps.exif_transpose(probe)
    except BadImage:
        raise
    except Image.DecompressionBombError:
        raise BadImage("too_many_pixels") from None
    except Exception:  # noqa: BLE001 - any decoder failure means "not an image we take"
        raise BadImage("unreadable") from None
    if min(image.size) < MIN_SIDE:
        raise BadImage("too_small")
    if image.mode in ("RGBA", "LA", "P"):
        rgba = image.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, (255, 255, 255))
        canvas.paste(rgba, mask=rgba.split()[3])
        image = canvas
    else:
        image = image.convert("RGB")
    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=90, optimize=True)  # no exif= argument: metadata dropped
    return out.getvalue()


def private_dir(root: Path | str) -> Path:
    base = Path(root)
    base.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(base, 0o700)
    return base


def write_private(directory: Path | str, data: bytes, suffix: str) -> str:
    path = Path(directory) / f"{secrets.token_hex(12)}{suffix}"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    return str(path)


def store_upload(data: bytes, tmp_root: Path | str) -> str:
    clean = normalize_image(data)
    return write_private(private_dir(tmp_root), clean, ".jpg")


def read(path: str) -> bytes:
    return Path(path).read_bytes()


def unlink_all(paths: Iterable[str | None]) -> int:
    n = 0
    for p in paths:
        if not p:
            continue
        try:
            os.unlink(p)
            n += 1
        except FileNotFoundError:
            pass
    return n


def sweep_orphans(tmp_root: Path | str, keep: set[str], older_than_s: float, now: float) -> int:
    """Delete temp files nothing references (crash leftovers) and empty folders. Returns how many files."""
    root = Path(tmp_root)
    if not root.exists():
        return 0
    n = 0
    for path in root.rglob("*"):
        if path.is_file() and str(path) not in keep:
            try:
                if now - path.stat().st_mtime > older_than_s:
                    path.unlink()
                    n += 1
            except FileNotFoundError:
                pass
    for path in root.iterdir():
        if path.is_dir():
            try:
                if now - path.stat().st_mtime > older_than_s:
                    path.rmdir()
            except OSError:  # still holds files, or already gone
                pass
    return n


def image_size(data: bytes) -> tuple[int, int]:
    with Image.open(io.BytesIO(data)) as im:
        return im.size


def video_info(path: str) -> tuple[int, int, int] | None:
    """(width, height, duration_ms) of a video file's first video stream, or None if ffprobe can't tell.

    Imagine video does not keep the reference image's size (a 832x1248 reference came back as 768x1168),
    so the attachment's dimensions and duration are read from the file itself.
    """
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None
    try:
        out = subprocess.run(  # noqa: S603 - fixed argv, our own file
            [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
             "-of", "json", path],
            capture_output=True, timeout=20, check=True,
        ).stdout
        doc = json.loads(out)
        stream = (doc.get("streams") or [{}])[0]
        w, h = int(stream["width"]), int(stream["height"])
        ms = int(round(float((doc.get("format") or {})["duration"]) * 1000))
    except (subprocess.SubprocessError, OSError, ValueError, KeyError, IndexError, TypeError):
        return None
    if w <= 0 or h <= 0 or ms <= 0:
        return None
    return w, h, ms


def loop_clip(data: bytes, tmp_dir: Path, fade: float = 0.5) -> bytes:
    """The clip with its end faded into its beginning, so it repeats without a jump (and `fade` seconds shorter).

    Imagine is asked to end on the starting pose and gets close, not exact. The first half second is played last, under
    a fade that is over two frames before the end, so the last frame runs straight into the first. On any trouble the clip comes back as it was."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return data
    with tempfile.TemporaryDirectory(dir=tmp_dir) as folder:
        source, out = Path(folder) / "in.mp4", Path(folder) / "out.mp4"
        source.write_bytes(data)
        info = video_info(str(source))
        if info is None or info[2] < 4000 * fade:
            return data
        length = info[2] / 1000
        picture = (f"[0:v:0]fps=24,split[a][b];[a]trim=start={fade},setpts=PTS-STARTPTS[rest];"
                   f"[b]trim=end={fade},setpts=PTS-STARTPTS[first];"
                   f"[rest][first]xfade=transition=fade:duration={fade - 0.1:.3f}:offset={length - 2 * fade:.3f}[v]")
        sound = (f";[0:a:0]atrim=start={fade},asetpts=PTS-STARTPTS,afade=t=in:d=0.05,"
                 f"afade=t=out:st={length - 2 * fade:.3f}:d={fade}[s]")
        for graph, maps in ((picture + sound, ["-map", "[v]", "-map", "[s]", "-c:a", "aac"]), (picture, ["-map", "[v]"])):
            try:  # with its sound; then without, for a silent clip
                subprocess.run(  # noqa: S603 - fixed argv, our own file
                    [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-filter_complex", graph, *maps,
                     "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                     str(out)], capture_output=True, timeout=120, check=True)
                if video_info(str(out)):
                    return out.read_bytes()
            except (subprocess.SubprocessError, OSError):
                continue
    return data


def parse_time(value: Any) -> float | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)) or (isinstance(value, str) and value.isdigit()):
        v = float(value)
        return v / 1000.0 if v > 1e11 else v
    text = str(value).strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp()
