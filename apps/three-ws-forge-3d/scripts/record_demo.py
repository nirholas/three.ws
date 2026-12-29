"""Record the demo: a real conversation with the bot over the X Chat simulator, drawn as a vertical video.

What is real: the bot code, X Chat crypto (chatxdk on both ends), the simulator's API, the 3D model
(from the image-to-3D backend at --backend-url; TripoSR by default), the turntable render and the STL.
What is a fixture: the xAI responses (sim/xai_sim.py) unless --live is given. The stand-in's safety check is
fake (it allows any ordinary photo) and its bill is simulated; the video and the final line say so.

    python scripts/record_demo.py --photo eval/subjects/dog-puppy.jpg --backend-url http://127.0.0.1:8090 \
        --out demo/out/demo.mp4
"""

from __future__ import annotations

import argparse
import io
import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

W, H, FPS = 720, 1280, 24
BG = (16, 17, 21)
BOT_BUBBLE = (40, 42, 50)
USER_BUBBLE = (29, 155, 240)
TEXT = (236, 236, 240)
MUTED = (150, 152, 160)


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf",):
        for base in ("/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/dejavu"):
            p = Path(base) / name
            if p.exists():
                return ImageFont.truetype(str(p), size)
    return ImageFont.load_default(size)


@dataclass
class Item:
    who: str  # "user" | "bot"
    text: str = ""
    images: list[Image.Image] = field(default_factory=list)
    video: bytes | None = None
    file: str = ""
    buttons: list[str] = field(default_factory=list)
    at: float = 0.0  # seconds into the demo when it appears


def wrap(draw: ImageDraw.ImageDraw, text: str, f, width: int) -> list[str]:
    lines: list[str] = []
    for para in text.split("\n"):
        words, line = para.split(), ""
        for w in words:
            trial = f"{line} {w}".strip()
            if draw.textlength(trial, font=f) <= width:
                line = trial
            else:
                lines.append(line)
                line = w
        lines.append(line)
    return lines


def video_frames(video: bytes, width: int) -> list[Image.Image]:
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "v.mp4"
        p.write_bytes(video)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(p), "-vf", f"scale={width}:-2,fps={FPS}",
                              "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
        probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                "stream=width,height", "-of", "csv=p=0", str(p)], capture_output=True, text=True).stdout
    vw, vh = map(int, probe.strip().split(","))
    h = round(vh * width / vw / 2) * 2
    arr = np.frombuffer(raw, dtype=np.uint8).reshape(-1, h, width, 3)
    return [Image.fromarray(a) for a in arr]


class Composer:
    def __init__(self, items: list[Item], footer: str) -> None:
        self.items = items
        self.footer = footer
        self.f = font(24)
        self.fb = font(26, bold=True)
        self.fs = font(18)
        self.vframes = {i: video_frames(it.video, 300) for i, it in enumerate(items) if it.video}

    def _bubble(self, it: Item, idx: int, t: float, draw_on: Image.Image | None):
        maxw = 470
        pad = 16
        probe = ImageDraw.Draw(Image.new("RGB", (1, 1)))
        lines = wrap(probe, it.text, self.f, maxw - 2 * pad) if it.text else []
        h = pad * 2 + 30 * len(lines)
        media = []
        for im in it.images:
            th = im.copy()
            th.thumbnail((300, 300))
            media.append(th)
        if it.video:
            frames = self.vframes[idx]
            k = int((t - it.at) * FPS) % len(frames) if t >= it.at else 0
            media.append(frames[k])
        h += sum(m.height + 10 for m in media)
        if it.file:
            h += 50
        if it.buttons:
            h += 52
        bw = maxw if (lines and max(probe.textlength(line, font=self.f) for line in lines) > maxw - 60) or media else \
            int(max([probe.textlength(line, font=self.f) for line in lines] + [120]) + 2 * pad)
        if draw_on is None:
            return h
        return h, bw, lines, media

    def frame(self, t: float, top_extra: int = 0) -> Image.Image:
        canvas = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(canvas)
        visible = [(i, it) for i, it in enumerate(self.items) if t >= it.at]
        heights = [self._bubble(it, i, t, None) for i, it in visible]
        total = sum(h + 16 for h in heights)
        top_area, bottom_area = 110, 100
        # Anchored to the bottom like a chat app: once the conversation is taller than the screen, older
        # bubbles scroll off the top (under the header). Pinning to the top instead hid every reply after
        # the first screenful, so the demo never showed the model.
        y = H - bottom_area - total
        for (i, it), _h in zip(visible, heights, strict=True):
            h, bw, lines, media = self._bubble(it, i, t, canvas)
            appear = min(1.0, (t - it.at) / 0.25)
            x = W - 24 - bw if it.who == "user" else 24
            color = USER_BUBBLE if it.who == "user" else BOT_BUBBLE
            if y + h > top_area - 40:
                d.rounded_rectangle([x, y + int((1 - appear) * 20), x + bw, y + h + int((1 - appear) * 20)], 22, fill=color)
                yy = y + 16 + int((1 - appear) * 20)
                for line in lines:
                    d.text((x + 16, yy), line, font=self.f, fill=TEXT)
                    yy += 30
                for m in media:
                    canvas.paste(m, (x + 16, yy))
                    yy += m.height + 10
                if it.file:
                    d.rounded_rectangle([x + 16, yy, x + bw - 16, yy + 40], 10, fill=(60, 62, 72))
                    d.text((x + 28, yy + 8), f"📎 {it.file}" if False else f"[file] {it.file}", font=self.f, fill=TEXT)
                    yy += 50
                if it.buttons:
                    bx = x + 16
                    for b in it.buttons:
                        tw = d.textlength(b, font=self.fs) + 24
                        d.rounded_rectangle([bx, yy + 6, bx + tw, yy + 42], 18, outline=(120, 170, 255), width=2)
                        d.text((bx + 12, yy + 14), b, font=self.fs, fill=(170, 205, 255))
                        bx += tw + 8
            y += h + 16
        # header and footer drawn last (over scrolled bubbles)
        d.rectangle([0, 0, W, top_area - 10], fill=(22, 23, 28))
        d.ellipse([24, 26, 72, 74], fill=(90, 200, 160))
        d.text((88, 26), "Forge 3D", font=self.fb, fill=TEXT)
        d.text((88, 58), "Automated · end-to-end encrypted chat", font=self.fs, fill=MUTED)
        d.rectangle([0, H - bottom_area + 10, W, H], fill=(22, 23, 28))
        for k, line in enumerate(wrap(d, self.footer, self.fs, W - 48)):
            d.text((24, H - bottom_area + 22 + k * 22), line, font=self.fs, fill=MUTED)
        return canvas


def run_conversation(photo: bytes, backend_url: str, token: str, work: Path, *, live_key: str = "",
                     style: str = "real", animate: bool = False) -> tuple[list[Item], float]:
    """Drive the bot through one conversation. With `live_key`, every xAI call (safety triage, the
    Imagine reference, the animation) goes to the real API; otherwise to the local stand-in."""
    from forge_bot.render.turntable import Renderer
    from tests.conftest import World

    env = {"LOCAL3D_URL": backend_url, "LOCAL3D_TOKEN": token, "JOB_TIMEOUT_S": "1800"}
    if live_key:
        env.update({"XAI_API_KEY": live_key, "XAI_API_BASE": "https://api.x.ai", "DAILY_SPEND_CAP_USD": "3"})
    world = World(work, **env)
    if live_key:
        world.xai.sleep = time.sleep  # real video polling must wait between polls
    else:
        from forge_bot.xai import Xai
        from sim.xai_sim import XaiSim

        world.xai_sim.stop()
        world.xai_sim = XaiSim(photo)  # "Imagine" returns the photo itself: realistic style, fixture
        s = world.settings
        xai = Xai(s.xai_api_key, world.xai_sim.url, vision_model=s.xai_vision_model, image_model=s.xai_image_model,
                  video_model=s.xai_video_model, price_vision=0.005, price_image=0.05, price_video_second=0.02,
                  sleep=lambda x: None)
        world.xai = xai
        world.conversation.safety.xai = xai
        world.pipeline.xai = xai
    world.pipeline.renderer = Renderer()
    from forge_bot.three_d.local_http import LocalHttp

    world.pipeline.backend = LocalHttp(backend_url, token, timeout=1800)
    alice = world.user()
    items: list[Item] = []

    def collect(msgs):
        for r in msgs:
            it = Item("bot", r.text)
            for m in r.media:
                if m["kind"] == "image":
                    it.images.append(Image.open(io.BytesIO(m["data"])).convert("RGB"))
                elif m["kind"] == "video":
                    it.video = m["data"]
                elif m["kind"] == "file":
                    it.file = m["filename"]
            req = (r.quick_reply or {}).get("request") or {}
            it.buttons = [o["label"] for o in (req.get("options") or {}).get("options") or []]
            items.append(it)

    try:
        items.append(Item("user", "hi"))
        alice.send_text("hi")
        world.step()
        collect(alice.wait_for(lambda g: len(g) >= 3))
        items.append(Item("user", images=[Image.open(io.BytesIO(photo)).convert("RGB")]))
        alice.send_photo(photo)
        world.step(jobs=False)
        got = alice.wait_for(lambda g: bool(g))
        if not any(r.quick_reply for r in got):
            raise SystemExit(f"the bot did not offer styles for this photo; it said: {[r.text for r in got]}")
        collect(got)
        from forge_bot import styles

        items.append(Item("user", styles.BY_ID[style].label))
        alice.choose(got[-1], style)
        t0 = time.time()
        world.step()
        collect(alice.wait_for(lambda g: any("Suggested post" in r.text for r in g), timeout=3600))
        print(f"model delivered in {time.time() - t0:.0f}s (wall clock)", flush=True)
        if animate:
            from forge_bot import copy as bot_copy

            items.append(Item("user", "make it dance"))
            alice.send_text("make it dance")
            t1 = time.time()
            world.step()
            collect(alice.wait_for(lambda g: any(r.text.startswith((bot_copy.ANIMATED, bot_copy.ANIMATE_FAILED))
                                                 for r in g), timeout=1200))
            print(f"animation delivered in {time.time() - t1:.0f}s (wall clock)", flush=True)
        items.append(Item("user", "print"))
        alice.send_text("print")
        world.step()
        collect(alice.wait_for(lambda g: any(r.media and r.media[0]["filename"].endswith(".stl") for r in g), timeout=600))
        spent = world.store.spent()
        for row in world.store.spend_breakdown():
            print("spend", row, flush=True)
    finally:
        world.stop()
    return items, spent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--photo", default=str(ROOT / "eval" / "subjects" / "dog-puppy.jpg"))
    ap.add_argument("--backend-url", default=os.environ.get("LOCAL3D_URL", "http://127.0.0.1:8090"))
    ap.add_argument("--out", default=str(ROOT / "demo" / "out" / "demo.mp4"))
    ap.add_argument("--live", action="store_true", help="real xAI calls (needs XAI_API_KEY in the environment)")
    ap.add_argument("--style", default="real", help="style id to pick (forge_bot/styles.py)")
    ap.add_argument("--animate", action="store_true", help="also ask the bot to make it dance")
    args = ap.parse_args()
    key = os.environ.get("XAI_API_KEY", "") if args.live else ""
    if args.live and not key:
        raise SystemExit("--live needs XAI_API_KEY in the environment")
    photo = Path(args.photo).read_bytes()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        items, spent = run_conversation(photo, args.backend_url, os.environ.get("LOCAL3D_TOKEN", ""), Path(tmp),
                                        live_key=key, style=args.style, animate=args.animate)
    # Timeline: compress waiting; ~36 s total.
    schedule = {"hi": 0.6}
    t = 0.6
    for it in items:
        if it.who == "user":
            t += 1.6
        elif it.text.startswith("Here's your model"):
            t += 3.0  # "On it" -> result: the real wait (minutes) is skipped and stated in the footer
        else:
            t += 1.1
        it.at = t
        if it.video:
            t += 7.0  # let the turntable play once
    duration = max(t + 3.0, 30.0)
    _ = schedule
    if key:
        footer = ("Recorded from the bot against a local X Chat simulator (real chatxdk crypto). Grok and "
                  "Grok Imagine: live API. 3D model: real TripoSR output. Waiting time cut.")
    else:
        footer = ("Recorded from the bot against a local X Chat simulator (real chatxdk crypto). 3D model: "
                  "real TripoSR output. xAI steps: local stand-in. Waiting time cut.")
    comp = Composer(items, footer)
    n = int(duration * FPS)
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
           "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", str(out)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(n):
        proc.stdin.write(comp.frame(i / FPS).tobytes())  # type: ignore[union-attr]
    proc.stdin.close()  # type: ignore[union-attr]
    proc.wait()
    comp.frame(duration - 0.1).save(out.with_suffix(".jpg"), quality=90)
    if key:
        print(f"wrote {out} ({duration:.0f}s); xAI + X API spend recorded by the bot: ${spent:.4f} "
              "(xAI as reported by the live API; X API sends and reads are estimates, X was the simulator)")
    else:
        print(f"wrote {out} ({duration:.0f}s); nothing was charged: xAI was the local stand-in and X the simulator "
              f"(the bot's simulated bill for this run: ${spent:.4f})")


if __name__ == "__main__":
    main()
