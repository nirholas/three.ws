#!/usr/bin/env python3
"""Cuts the raw screen recording from scripts/record-demo.ts down to a 30-60 s MP4.

    python3 media/cut-demo.py <recording dir> <out.mp4>    (or run media/record-demo.sh, which does both steps)

Reads raw.webm and marks.json from the recording dir. The parts where something happens on screen play at
normal speed; the waits (the video rendering, the capture working through the frames) are sped up, with
the speed shown in the corner. A fixture recording says so in a banner for its whole length.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

src, out = Path(sys.argv[1]), Path(sys.argv[2])
info = json.loads((src / "marks.json").read_text())
# The marks count from the recorder's start; the video starts when the recording page opened.
zero = info["marks"].get("recording", 0.0)
m = {name: t - zero for name, t in info["marks"].items()}
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

# (start, end, target seconds on screen). Each segment is sped up to fit its target, never slowed down.
segments = [
    (m["open"], m["start"] + 1.5, None),
    (m["start"] + 1.5, m["filmed"], 7.0),
    (m["filmed"], m["captured"], 9.0),
    (m["captured"], m["saved"] + 1.0, 6.0),
    # The result plays at normal speed for its first seconds; the scrubbing and orbiting after that are sped
    # up, because on a busy machine without a GPU they can take minutes of screen time.
    (m["saved"] + 1.0, m["play"] + 7.0, None),
    (m["play"] + 7.0, m["end"], 12.0),
]


def esc(text: str) -> str:
    return text.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")


parts = []
for i, (a, b, target) in enumerate(segments):
    length = max(0.1, b - a)
    speed = 1.0 if target is None else max(1.0, length / target)
    chain = f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=(PTS-STARTPTS)/{speed:.4f}"
    if speed >= 1.2:
        label = esc(f"{speed:.0f}x speed" if speed >= 2 else f"{speed:.1f}x speed")
        chain += f",drawtext=fontfile={FONT}:text='{label}':x=w-tw-24:y=h-th-24:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10"
    parts.append(chain + f"[v{i}]")
graph = ";".join(parts) + ";" + "".join(f"[v{i}]" for i in range(len(segments))) + f"concat=n={len(segments)}:v=1:a=0[cat]"
if info.get("fixture"):
    banner = esc("Fixture recording: mocked API answers and a Commons test clip. Capture, retargeting, and export are real.")
    # A bar above the page, so the banner doesn't cover any of it.
    graph += f";[cat]pad=iw:ih+48:0:48:color=black,drawtext=fontfile={FONT}:text='{banner}':x=(w-tw)/2:y=14:fontsize=20:fontcolor=white[outv]"
else:
    graph += ";[cat]null[outv]"
# Encode next to the target and move it into place only once it's whole, so an interrupted cut or a copy made
# while ffmpeg is still writing never leaves a broken demo behind.
part = out.with_name(out.stem + ".part" + out.suffix)
subprocess.run(
    ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(src / "raw.webm"), "-filter_complex", graph, "-map", "[outv]",
     "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(part)],
    check=True,
)
# Decoding the whole file proves it's complete; ffmpeg prints its duration while doing it.
check = subprocess.run(["ffmpeg", "-nostdin", "-v", "info", "-xerror", "-i", str(part), "-f", "null", "-"], capture_output=True, text=True)
duration = re.search(r"Duration: (\d+):(\d+):([\d.]+)", check.stderr)
if check.returncode != 0 or not duration:
    part.unlink(missing_ok=True)
    sys.exit(f"The cut video doesn't decode:\n{check.stderr[-2000:]}")
part.replace(out)
h, m, sec = duration.groups()
print(f"{out}: {int(h) * 3600 + int(m) * 60 + float(sec):.1f} s")
