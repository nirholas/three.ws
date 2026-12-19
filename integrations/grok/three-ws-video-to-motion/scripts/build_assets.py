"""Generate the static assets that are derived from code: bundled rig GLBs and icons.

Usage: python scripts/build_assets.py
"""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
from PIL import Image, ImageDraw  # noqa: E402

from v2m import outputs  # noqa: E402

STATIC = os.path.join(os.path.dirname(__file__), "..", "src", "v2m", "service", "static")


def icon(size: int) -> Image.Image:
    s = 4  # supersample
    n = size * s
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for y in range(n):  # orange to yellow diagonal-ish gradient
        t = y / n
        c = (255, int(138 + (209 - 138) * t), int(61 + (102 - 61) * t), 255)
        d.line([(0, y), (n, y)], fill=c)
    mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=n // 5, fill=255)
    img.putalpha(mask)
    d = ImageDraw.Draw(img)
    ink = (21, 18, 15, 255)
    w = max(2, n // 18)
    cx = n * 0.5

    def P(x, y):
        return (cx + x * n, y * n)

    d.ellipse([cx - 0.075 * n, 0.14 * n, cx + 0.075 * n, 0.29 * n], fill=ink)  # head
    d.line([P(0, 0.30), P(0.02, 0.58)], fill=ink, width=w)  # spine
    d.line([P(-0.24, 0.30), P(-0.12, 0.40), P(0.0, 0.36)], fill=ink, width=w, joint="curve")  # raised arm
    d.line([P(0.0, 0.36), P(0.16, 0.44), P(0.27, 0.36)], fill=ink, width=w, joint="curve")
    d.line([P(0.02, 0.58), P(-0.12, 0.72), P(-0.08, 0.88)], fill=ink, width=w, joint="curve")  # legs
    d.line([P(0.02, 0.58), P(0.18, 0.70), P(0.26, 0.84)], fill=ink, width=w, joint="curve")
    return img.resize((size, size), Image.LANCZOS)


def og() -> Image.Image:
    img = Image.new("RGB", (1200, 630), (16, 19, 23))
    ic = icon(300)
    img.paste(ic, (90, 165), ic)
    d = ImageDraw.Draw(img)
    try:
        from PIL import ImageFont
        big = ImageFont.load_default(size=64)
        small = ImageFont.load_default(size=34)
    except TypeError:
        big = small = None
    d.text((440, 210), "Video to Motion", fill=(236, 238, 242), font=big)
    d.text((440, 300), "Video of a person in.", fill=(168, 176, 188), font=small)
    d.text((440, 345), "Animated 3D character, BVH and loops out.", fill=(168, 176, 188), font=small)
    d.text((440, 420), "three.ws", fill=(255, 138, 61), font=small)
    return img


def main() -> None:
    os.makedirs(os.path.join(STATIC, "rigs"), exist_ok=True)
    for key in ("mannequin", "blocky", "skeleton"):
        with open(os.path.join(STATIC, "rigs", f"{key}.glb"), "wb") as f:
            f.write(outputs.bundled_glb_bytes(key))
    for size in (64, 192, 512):
        icon(size).save(os.path.join(STATIC, f"icon-{size}.png"), optimize=True)
    og().save(os.path.join(STATIC, "og.png"), optimize=True)
    print("assets written to", os.path.abspath(STATIC))


if __name__ == "__main__":
    main()
