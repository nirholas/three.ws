#!/usr/bin/env python3
"""Cuts the Grok x three.ws launch film. Every segment becomes a 1920x1080 30 fps clip
with short fades; sped-up footage carries a visible "xN" marker. Writes two cuts:
launch-full.mp4 (four beats) and launch-no-ptp.mp4 (without the private photo-to-part beat).

    python3 scripts/grok-3d-launch/build-film.py <repo root> <work dir>

<work dir> holds rec/raw.webm and rec/marks.json (a prompt-to-3d-animation run recorded
with KEEP=<work dir>/rec), hero.mp4 (hero-render.mjs) and cards/ (cards.mjs). The cuts and
their segments are written into <work dir>. See marketing/grok-3d-launch/README.md.
"""
import json, subprocess, sys
from pathlib import Path

repo, film = Path(sys.argv[1]), Path(sys.argv[2])
cards = film / "cards"
segdir = film / "segs"
segdir.mkdir(exist_ok=True)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
G = repo / "integrations/grok"
REC = film / "rec/raw.webm"
marks = json.loads((film / "rec/marks.json").read_text())["marks"]
z = marks["recording"]
M = {k: v - z for k, v in marks.items()}
V2M = G / "three-ws-video-to-motion/listings/images/demo.mp4"
TK = G / "three-ws-3d-toolkit/listings/assets/demo.mp4"
PTP = G / "photo-to-printable-part/docs/demo.mp4"
HERO = film / "hero.mp4"

# Fit any source to 1920x1080 on the brand background.
FIT = "scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0d10"
# The video-to-motion page is 1280x800 with its players on top: fill the width, keep the top.
FIT_TK = "crop=670:720:610:0,scale=-2:1080:flags=lanczos,pad=1920:1080:ow-iw-70:0:color=0x0b0d10"
FIT_V2M = "scale=1920:-2:flags=lanczos,crop=1920:1080:0:20"


def seg(name, src=None, start=0.0, end=None, out=None, fit=FIT, card=None, lower=None, lower_at=0.35, still=None, group="all"):
    """out = seconds on screen. Footage longer than out is sped up to fit (never slowed)."""
    return dict(name=name, src=src, start=start, end=end, out=out, fit=fit, card=card, lower=lower,
                lower_at=lower_at, still=still, group=group)


SEGS = [
    seg("01-cold", HERO, 0.0, 4.0, 4.0, lower="l0"),
    seg("02-title", card="title", out=3.6, group="fullonly"),
    seg("02-title3", card="title3", out=3.6, group="noptp"),
    seg("03-s1", card="s1", out=1.8),
    seg("04-type", REC, M["open"] + 2.6, M["start"] + 1.5, 2.8),
    seg("05-plan", REC, M["start"] + 1.5, M["planned"], 2.2, lower="l1a", lower_at=0.2),
    seg("06-film", REC, M["planned"], M["filmed"], 2.2, lower="l1a", lower_at=0.0),
    seg("07-pose", REC, M["filmed"], M["captured"], 2.4, lower="l1a", lower_at=0.0),
    seg("08-check", REC, M["captured"], M["saved"] + 0.8, 1.8),
    seg("09-result", REC, M["play"], M["play"] + 4.5, 4.5),
    seg("10-hero", HERO, 4.0, 8.0, 4.0, lower="l1c", lower_at=0.25),
    seg("11-s2", card="s2", out=1.8),
    seg("12-v2m-a", V2M, 17.0, 22.5, 5.5, fit=FIT_V2M, lower="l2a"),
    seg("13-v2m-b", V2M, 45.0, 50.5, 5.5, fit=FIT_V2M, lower="l2b"),
    seg("14-s3", card="s3", out=1.8, group="ptp"),
    seg("15-ptp-photo", PTP, 0.3, 2.3, 2.0, lower="l3a", lower_at=0.1, group="ptp"),
    seg("16-ptp-model", PTP, 10.5, 13.5, 3.0, lower="l3a", lower_at=0.0, group="ptp"),
    seg("17-ptp-part", PTP, 19.6, 22.6, 3.0, lower="l3b", group="ptp"),
    seg("18-ptp-print", PTP, 24.0, 27.0, 3.0, lower="l3b", lower_at=0.0, group="ptp"),
    seg("19-s4", card="s4", out=1.8, group="fullonly"),
    seg("19-s4n", card="s4n", out=1.8, group="noptp"),
    seg("20-tk-black", TK, 4.5, 8.0, 3.5, fit=FIT_TK, lower="l4a"),
    seg("21-tk-fixed", TK, 18.0, 21.5, 3.5, fit=FIT_TK, lower="l4a", lower_at=0.0),
    seg("22-tk-opt", TK, 29.0, 33.0, 4.0, fit=FIT_TK, lower="l4b"),
    seg("23-tk-views", TK, 44.0, 47.0, 3.0, fit=FIT_TK, lower="l4b", lower_at=0.0),
    seg("24-hero-end", HERO, 0.0, 3.0, 3.0),
    seg("25-close", card="close", out=4.2),
    seg("26-legal", card="legal", out=2.6),
]


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"ffmpeg failed: {' '.join(map(str, cmd))}\n{r.stderr[-2000:]}")


def render(s):
    out = segdir / f"{s['name']}.mp4"
    D = s["out"]
    fade = f"fade=t=in:st=0:d=0.22,fade=t=out:st={D - 0.22:.2f}:d=0.22"
    if s["card"]:
        cmd = ["ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", f"{D}", "-i", str(cards / f"{s['card']}.png"),
               "-vf", f"fps=30,format=yuv420p,{fade}"]
        speed = 1.0
    else:
        src_len = s["end"] - s["start"]
        speed = max(1.0, src_len / D)
        chain = f"trim=start={s['start']}:end={s['end']},setpts=(PTS-STARTPTS)/{speed:.4f},fps=30,{s['fit']},setsar=1"
        if speed >= 1.5:
            chain += (f",drawtext=fontfile={FONT}:text='×{speed:.0f}':x=w-tw-56:y=44:fontsize=34:"
                      f"fontcolor=white@0.9:box=1:boxcolor=0x0b0d10@0.75:boxborderw=14")
        inputs = ["-i", str(s["src"])]
        if s["lower"]:
            inputs += ["-loop", "1", "-i", str(cards / f"{s['lower']}.png")]
            la = s["lower_at"]
            fc = (f"[0:v]{chain},trim=duration={D}[v];"
                  f"[1:v]format=rgba,fade=t=in:st={la}:d=0.3:alpha=1,trim=duration={D}[l];"
                  f"[v][l]overlay=0:0:shortest=1,format=yuv420p,{fade}[o]")
        else:
            fc = f"[0:v]{chain},trim=duration={D},format=yuv420p,{fade}[o]"
        cmd = ["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", fc, "-map", "[o]"]
    cmd += ["-t", f"{D}", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-r", "30", str(out)]
    run(cmd)
    return out, speed


def concat(names, dest):
    lst = segdir / f"{dest.stem}.txt"
    lst.write_text("".join(f"file '{segdir / n}.mp4'\n" for n in names))
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
         "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dest)])


log = []
for s in SEGS:
    _, sp = render(s)
    log.append((s["name"], s["out"], round(sp, 1)))
    print(f"{s['name']:16} {s['out']:>4}s  speed x{sp:.1f}")
concat([s["name"] for s in SEGS if s["group"] != "noptp"], film / "launch-full.mp4")
concat([s["name"] for s in SEGS if s["group"] not in ("ptp", "fullonly")], film / "launch-no-ptp.mp4")
for f in ("launch-full.mp4", "launch-no-ptp.mp4"):
    d = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(film / f)],
                       capture_output=True, text=True).stdout.strip()
    print(f, d, "s")
