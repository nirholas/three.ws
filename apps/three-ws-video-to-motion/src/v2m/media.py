"""Untrusted video handling: sniffing, probing, decoding and preview encoding.

Every call into ffmpeg/ffprobe:

* passes arguments as a list (never a shell string),
* reads only local files (``-protocol_whitelist file,pipe``),
* runs with kernel resource limits (address space, CPU seconds, file size,
  open files, no core dumps) and a wall-clock timeout,
* is told exactly which demuxers and decoders it may use.
"""

from __future__ import annotations

import json
import math
import os
import resource
import shutil
import subprocess
import tempfile
from collections.abc import Iterator
from dataclasses import dataclass

import numpy as np

FFMPEG = os.environ.get("V2M_FFMPEG", shutil.which("ffmpeg") or "ffmpeg")
FFPROBE = os.environ.get("V2M_FFPROBE", shutil.which("ffprobe") or "ffprobe")

MAX_INPUT_BYTES = 200 * 1024 * 1024
MAX_SECONDS = 30.0
MAX_SOURCE_SIDE = 4096  # larger inputs are refused before decoding
MAX_PROCESS_SIDE = 1080  # inputs are downscaled to at most this before processing
ALLOWED_CODECS = {"h264", "hevc", "vp8", "vp9", "av1", "mpeg4"}
ALLOWED_FORMATS = {"mov", "mp4", "m4a", "3gp", "3g2", "mj2", "matroska", "webm"}
DEMUXERS = "mov,matroska"


class MediaError(Exception):
    """A video we refuse to process. ``code`` is stable; the message is safe to show users."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def sniff(path: str) -> str:
    """Identify the container from magic bytes. Returns ``"mp4"`` or ``"webm"``."""
    with open(path, "rb") as f:
        head = f.read(64)
    if len(head) < 12:
        raise MediaError("not_video", "The file is too small to be a video.")
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    # ISO base media (MP4/MOV): a box size followed by a known box type.
    if head[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"):
        return "mp4"
    raise MediaError("unsupported_format", "Only MP4, MOV and WebM videos are supported.")


def _limits(mem_bytes: int, cpu_seconds: int, fsize_bytes: int):
    def apply() -> None:
        resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds + 5))
        resource.setrlimit(resource.RLIMIT_FSIZE, (fsize_bytes, fsize_bytes))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        os.setsid()

    return apply


@dataclass
class VideoInfo:
    container: str
    codec: str
    width: int  # display width (after rotation)
    height: int  # display height (after rotation)
    fps: float
    duration: float
    frames: int | None
    rotation: int
    has_audio: bool


def probe(path: str, timeout: float = 20.0) -> VideoInfo:
    container = sniff(path)
    size = os.path.getsize(path)
    if size > MAX_INPUT_BYTES:
        raise MediaError("too_large", f"The video is larger than {MAX_INPUT_BYTES // (1024 * 1024)} MB.")
    args = [
        FFPROBE, "-v", "error", "-hide_banner",
        "-protocol_whitelist", "file", "-format_whitelist", DEMUXERS + ",mp4,webm",
        "-probesize", "20000000", "-analyzeduration", "20000000",
        "-print_format", "json", "-show_format", "-show_streams", "--", path,
    ]
    try:
        r = subprocess.run(args, capture_output=True, timeout=timeout, check=False,
                           preexec_fn=_limits(1 << 30, int(timeout), 1 << 20))
    except subprocess.TimeoutExpired as e:
        raise MediaError("probe_timeout", "The video could not be read in time.") from e
    if r.returncode != 0:
        raise MediaError("unreadable", "The video file is damaged or not a supported format.")
    try:
        meta = json.loads(r.stdout)
    except json.JSONDecodeError as e:
        raise MediaError("unreadable", "The video file could not be read.") from e
    fmt = meta.get("format", {})
    names = set(str(fmt.get("format_name", "")).split(","))
    if not names & ALLOWED_FORMATS:
        raise MediaError("unsupported_format", "Only MP4, MOV and WebM videos are supported.")
    streams = meta.get("streams", [])
    videos = [s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")]
    if not videos:
        raise MediaError("no_video_stream", "The file has no video track.")
    v = videos[0]
    codec = str(v.get("codec_name", ""))
    if codec not in ALLOWED_CODECS:
        raise MediaError("unsupported_codec", f"Video codec '{codec}' is not supported (use H.264, HEVC, VP8, VP9 or AV1).")
    w, h = int(v.get("width") or 0), int(v.get("height") or 0)
    if w <= 0 or h <= 0:
        raise MediaError("unreadable", "The video has no frame size.")
    if max(w, h) > MAX_SOURCE_SIDE or w * h > MAX_SOURCE_SIDE * 2304:
        raise MediaError("too_large", f"The video is larger than {MAX_SOURCE_SIDE} pixels on a side.")
    rotation = 0
    for sd in v.get("side_data_list") or []:
        if "rotation" in sd:
            rotation = int(round(float(sd["rotation"]))) % 360
    if "rotate" in (v.get("tags") or {}):
        rotation = int(v["tags"]["rotate"]) % 360
    if rotation in (90, 270):
        w, h = h, w
    fps = _rate(v.get("avg_frame_rate")) or _rate(v.get("r_frame_rate")) or 30.0
    if not (1.0 <= fps <= 240.0):
        raise MediaError("bad_frame_rate", "The video frame rate is outside 1 to 240 fps.")
    duration = _float(v.get("duration")) or _float(fmt.get("duration")) or 0.0
    if not (0.2 <= duration <= 3 * 3600):
        raise MediaError("bad_duration", "The video is too short or its length can't be read.")
    frames = int(v["nb_frames"]) if str(v.get("nb_frames", "")).isdigit() else None
    return VideoInfo(
        container=container, codec=codec, width=w, height=h, fps=fps, duration=duration, frames=frames,
        rotation=rotation, has_audio=any(s.get("codec_type") == "audio" for s in streams),
    )


def _rate(s: object) -> float | None:
    if not isinstance(s, str) or "/" not in s:
        return None
    a, b = s.split("/", 1)
    try:
        num, den = float(a), float(b)
    except ValueError:
        return None
    return num / den if den > 0 and num > 0 else None


def _float(s: object) -> float | None:
    try:
        f = float(s)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def processing_size(info: VideoInfo, max_side: int) -> tuple[int, int]:
    scale = min(1.0, max_side / max(info.width, info.height))
    w = max(2, int(round(info.width * scale / 2)) * 2)
    h = max(2, int(round(info.height * scale / 2)) * 2)
    return w, h


def decode(path: str, info: VideoInfo, *, fps: float, size: tuple[int, int], start: float = 0.0,
           duration: float | None = None, cpu_seconds: int = 600, mem_bytes: int = 1536 << 20,
           threads: int = 1) -> Iterator[np.ndarray]:
    """Yield RGB frames (H, W, 3 uint8) at ``fps`` scaled to ``size``."""
    w, h = size
    args = [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error",
            "-protocol_whitelist", "file,pipe", "-format_whitelist", DEMUXERS + ",mp4,webm",
            "-threads", str(threads)]
    if start > 0:
        args += ["-ss", f"{start:.3f}"]
    args += ["-i", path]
    if duration is not None:
        args += ["-t", f"{duration:.3f}"]
    args += ["-an", "-sn", "-dn", "-map", "0:v:0",
             "-vf", f"fps={fps:.6f},scale={w}:{h}:flags=area,format=rgb24",
             "-threads", str(threads), "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]
    # stderr goes to a temp file, not a pipe: a corrupt stream can log more than a pipe holds, and ffmpeg would
    # block on it while we wait for frames.
    errf = tempfile.TemporaryFile()  # noqa: SIM115 - closed in the generator's finally
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=errf,
                            preexec_fn=_limits(mem_bytes, cpu_seconds, 1 << 20))  # 1 MB: only the stderr log is a file
    frame_bytes = w * h * 3
    assert proc.stdout is not None
    try:
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)
    finally:
        proc.stdout.close()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        errf.seek(0, os.SEEK_END)
        errf.seek(max(0, errf.tell() - 2000))
        err = errf.read().decode("utf-8", "replace")
        errf.close()
    if proc.returncode not in (0, None) and proc.returncode != -13:  # -13: SIGPIPE when we stop early
        raise MediaError("decode_failed", "The video could not be decoded." + (" (" + err.strip().splitlines()[-1] + ")" if err.strip() else ""))


def encode_preview(path: str, out_path: str, *, start: float, duration: float, height: int = 480,
                   fps: float = 30.0, timeout: float = 300.0) -> None:
    """Write a silent, metadata-free VP9 WebM copy used only by the preview page."""
    args = [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
            "-protocol_whitelist", "file", "-format_whitelist", DEMUXERS + ",mp4,webm",
            "-threads", "1"]
    if start > 0:
        args += ["-ss", f"{start:.3f}"]
    args += ["-i", path, "-t", f"{duration:.3f}", "-map", "0:v:0", "-an", "-sn", "-dn",
             "-map_metadata", "-1", "-map_chapters", "-1",
             "-vf", f"fps={min(fps, 30.0):.6f},scale=-2:'min({height},ih)':flags=area,format=yuv420p",
             "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1",
             "-b:v", "0", "-crf", "36", "-threads", "1", "-f", "webm", out_path]
    try:
        r = subprocess.run(args, capture_output=True, timeout=timeout, check=False,
                           preexec_fn=_limits(1536 << 20, int(timeout), 64 << 20))
    except subprocess.TimeoutExpired as e:
        raise MediaError("preview_timeout", "The preview video took too long to encode.") from e
    if r.returncode != 0:
        raise MediaError("preview_failed", "The preview video could not be encoded.")
