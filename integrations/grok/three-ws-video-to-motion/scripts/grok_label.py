"""Burn the "Created with Grok" credit into images and videos made from Grok Imagine footage.

xAI's brand guidelines ask that Grok-generated images and video carry "Created with Grok", legibly, wherever they
are published. Any Imagine clip, or media derived from one (a demo video, listing screenshots, README media), goes
through this before it is committed or published. Text only: no logos.

    python scripts/grok_label.py IN.mp4 OUT.mp4      # video: the credit on every frame
    python scripts/grok_label.py IN.png OUT.png      # image
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

TEXT = "Created with Grok"


def badge(width: int) -> Image.Image:
    """The credit as a translucent dark pill with white text, sized to the frame (about 2.2% of its width high)."""
    size = max(14, round(width * 0.022))
    font = ImageFont.load_default(size=size)
    box = ImageDraw.Draw(Image.new("RGBA", (1, 1))).textbbox((0, 0), TEXT, font=font)
    pad = round(size * 0.45)
    w, h = box[2] - box[0] + 2 * pad, box[3] - box[1] + 2 * pad
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius=pad, fill=(0, 0, 0, 170))
    d.text((pad - box[0], pad - box[1]), TEXT, font=font, fill=(255, 255, 255, 255))
    return img


def _position(frame_w: int, frame_h: int, b: Image.Image) -> tuple[int, int]:
    margin = max(8, round(frame_w * 0.015))
    return frame_w - b.width - margin, frame_h - b.height - margin


def label_image(src: str, dst: str) -> None:
    img = Image.open(src).convert("RGBA")
    b = badge(img.width)
    img.alpha_composite(b, _position(img.width, img.height, b))
    img.convert("RGB").save(dst)


def label_video(src: str, dst: str) -> None:
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "csv=p=0", src], capture_output=True, text=True, check=True).stdout
    w, h = (int(x) for x in probe.strip().split(",")[:2])
    b = badge(w)
    x, y = _position(w, h, b)
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "credit.png")
        b.save(png)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", src, "-i", png, "-filter_complex",
                        f"[0:v][1:v]overlay={x}:{y},format=yuv420p[v]", "-map", "[v]", "-map", "0:a?", "-c:a", "copy",
                        "-c:v", "libx264", "-crf", "23", "-preset", "medium", "-movflags", "+faststart", dst], check=True)


def label(src: str, dst: str) -> None:
    if os.path.splitext(src)[1].lower() in (".png", ".jpg", ".jpeg", ".webp"):
        label_image(src, dst)
    else:
        label_video(src, dst)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    label(sys.argv[1], sys.argv[2])
