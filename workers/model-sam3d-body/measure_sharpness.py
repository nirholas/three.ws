"""Print the sharpness metric the worker gates on, for any photos.

    python measure_sharpness.py photo1.jpg photo2.jpg

Each row shows the photo sharp and with Gaussian blur of sigma 1.5, 3 and 6 px,
which is how MIN_SHARPNESS in image_quality.py was calibrated.
"""

from __future__ import annotations

import sys

import numpy as np
from PIL import Image, ImageFilter

from image_quality import MIN_SHARPNESS, laplacian_variance

BLURS = (1.5, 3.0, 6.0)


def main(paths: list[str]) -> int:
    if not paths:
        print(__doc__)
        return 2
    print(f"{'photo':32} {'size':>11} {'sharp':>9} " + " ".join(f"{'s=' + str(b):>9}" for b in BLURS) + f"   (gate {MIN_SHARPNESS})")
    for path in paths:
        img = Image.open(path).convert("RGB")
        row = [laplacian_variance(np.asarray(img))]
        row += [laplacian_variance(np.asarray(img.filter(ImageFilter.GaussianBlur(b)))) for b in BLURS]
        print(f"{path.split('/')[-1][:32]:32} {img.width}x{img.height:<5} " + " ".join(f"{v:9.1f}" for v in row))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
