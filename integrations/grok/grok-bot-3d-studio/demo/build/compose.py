"""Compose the demo MP4 from scene stills plus the real turntable and wave videos.
python3 compose.py <scenes dir> <assets dir> <out.mp4>"""
import json
import subprocess
import sys
from pathlib import Path

scenes_dir, assets, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
plan = json.loads((scenes_dir / "plan.json").read_text())
videos = {"turntable": assets / "chair-turntable.mp4", "dance": assets / "avatar-dance.mp4"}
segs = []
for s in plan:
    seg = scenes_dir / f"seg-{s['id']}.mp4"
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-framerate", "30", "-t", str(s["secs"]), "-i", s["file"]]
    filt = "[0:v]scale=1920:1080,setsar=1,format=yuv420p[base0]"
    last = "base0"
    for i, b in enumerate(s["boxes"]):
        cmd += ["-stream_loop", "-1", "-i", str(videos[b["video"]])]
        filt += f";[{i + 1}:v]scale={b['w']}:{b['h']},setsar=1[v{i}];[{last}][v{i}]overlay={b['x']}:{b['y']}:shortest=0[base{i + 1}]"
        last = f"base{i + 1}"
    filt += f";[{last}]trim=duration={s['secs']},fps=30,format=yuv420p[out]"
    cmd += ["-filter_complex", filt, "-map", "[out]", "-t", str(s["secs"]), "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", str(seg)]
    subprocess.run(cmd, check=True)
    segs.append(seg)
lst = scenes_dir / "concat.txt"
lst.write_text("".join(f"file '{p.resolve()}'\n" for p in segs))
subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(out)], check=True)
print("wrote", out)
