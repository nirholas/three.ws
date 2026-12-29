"""Make TRELLIS.2 read DINOv3 the way transformers 5 lays it out. The Dockerfile runs this.

TRELLIS.2 walks the DINOv3 layers itself. transformers 5 moved them from
model.layer to model.model.layer and renamed rope_embeddings to rotary_emb. The
weights and the maths are the same. Each target must match exactly once, so a
change in TRELLIS.2 stops the build.

Usage: python3 patch_dinov3.py <trellis2 package dir>
"""
import sys
from pathlib import Path

TARGET = "modules/image_feature_extractor.py"
PATCHES = [
    ("self.model.rope_embeddings(image)", "self.model.rotary_emb(image)"),
    ("enumerate(self.model.layer)", "enumerate(self.model.model.layer)"),
]


def main(root: Path) -> None:
    path = root / TARGET
    text = path.read_text(encoding="utf-8")
    for old, new in PATCHES:
        count = text.count(old)
        if count != 1:
            raise SystemExit(f"{TARGET}: expected exactly one match for {old!r}, found {count}")
        text = text.replace(old, new)
    path.write_text(text, encoding="utf-8")
    print(f"patched {TARGET}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
