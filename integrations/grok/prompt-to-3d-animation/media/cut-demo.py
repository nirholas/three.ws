#!/usr/bin/env python3
"""Cuts the raw screen recording from scripts/record-demo.ts down to a 30-60 s MP4.

    python3 media/cut-demo.py <recording dir> <out.mp4>

Reads raw.webm and marks.json from the recording dir. The parts where something happens on screen play at
normal speed; the waits (the video rendering, the capture working through the frames) are sped up, with
the speed shown in the corner. A fixture recording says so in a banner for its whole length.
"""
import json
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
    (m["saved"] + 1.0, m["end"], None),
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
subprocess.run(
    ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(src / "raw.webm"), "-filter_complex", graph, "-map", "[outv]",
     "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)],
    check=True,
)
probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)], capture_output=True, text=True, check=True)
print(f"{out}: {float(probe.stdout):.1f} s")
