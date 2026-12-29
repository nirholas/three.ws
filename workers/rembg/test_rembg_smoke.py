"""A real cutout through real models: python test_rembg_smoke.py [model ...]

Removes a plain background with each model, by default the ones the Docker image
contains, and checks that the corners came back transparent and the subject
stayed opaque. A model that is not on disk yet is downloaded.
"""

from __future__ import annotations

import base64
import io
import os
import sys
import tempfile
import time

os.environ.setdefault("API_KEY", "smoke-test")
os.environ.pop("GCS_BUCKET", None)
os.environ["FILES_DIR"] = tempfile.mkdtemp(prefix="rembg-test-")

from PIL import Image, ImageDraw  # noqa: E402

import main  # noqa: E402

PASS = 0
MODELS = sys.argv[1:] or ["isnet-general-use", "u2net", "birefnet-general-lite"]


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def person_shape(size=(640, 480)) -> Image.Image:
    """A head and shoulders on a plain background, with clear corners."""
    img = Image.new("RGB", size, (232, 236, 240))
    draw = ImageDraw.Draw(img)
    draw.ellipse([220, 60, 420, 250], fill=(198, 86, 60))
    draw.rounded_rectangle([190, 240, 450, 460], radius=40, fill=(44, 90, 156))
    return img


def decoded(img: Image.Image, fmt: str, **save) -> Image.Image:
    buf = io.BytesIO()
    img.save(buf, format=fmt, **save)
    payload = base64.b64encode(buf.getvalue()).decode()
    return main._decode_image(f"data:image/{fmt.lower()};base64,{payload}")


source = decoded(person_shape(), "PNG")

for model in MODELS:
    main._get_session(model)
    started = time.time()
    cut = main._run_removal(source, model)
    elapsed = time.time() - started

    check(f"{model}: returns RGBA", cut.mode == "RGBA", cut.mode)
    check(f"{model}: preserves the source size", cut.size == source.size, str(cut.size))

    right, bottom = cut.width - 1, cut.height - 1
    corners = [cut.getpixel(xy)[3] for xy in ((0, 0), (right, 0), (0, bottom), (right, bottom))]
    check(f"{model}: corners are transparent", max(corners) <= 16, str(corners))

    subject_alpha = cut.getpixel((320, 150))[3]
    check(f"{model}: the subject stays opaque", subject_alpha >= 200, str(subject_alpha))

    reopened = Image.open(io.BytesIO(main._encode_png(cut)))
    check(f"{model}: the PNG keeps the alpha channel",
          reopened.mode == "RGBA" and reopened.getpixel((0, 0))[3] <= 16, reopened.mode)

    print(f"      {model}: {elapsed:.2f}s at {cut.width}x{cut.height}")

check("each model is loaded once and kept", set(main._sessions) == set(MODELS), str(sorted(main._sessions)))

# Phones store upright photos sideways, with a tag that says how to turn them.
exif = Image.Exif()
exif[0x0112] = 6
sideways = decoded(person_shape().transpose(Image.Transpose.ROTATE_90), "JPEG", exif=exif)
upright = main._run_removal(sideways, MODELS[0])
check("a photo with an orientation tag comes back upright", upright.size == (640, 480), str(upright.size))
check("with its subject in place",
      upright.getpixel((320, 150))[3] >= 200 and upright.getpixel((0, 0))[3] <= 16)

print(f"\n{PASS} checks passed")
