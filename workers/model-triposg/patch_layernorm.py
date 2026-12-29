"""Make TripoSG import LayerNorm from torch. The Dockerfile runs this.

TripoSG imports LayerNorm from diffusers.models.normalization, which diffusers
0.43 no longer exposes. There it was an alias of torch.nn.LayerNorm. Each import
must match exactly once, so a change in TripoSG stops the build.

Usage: python3 patch_layernorm.py <triposg package dir>
"""
import sys
from pathlib import Path

PATCHES = [
    (
        "models/autoencoders/autoencoder_kl_triposg.py",
        "from diffusers.models.normalization import FP32LayerNorm, LayerNorm\n",
        "from diffusers.models.normalization import FP32LayerNorm\nfrom torch.nn import LayerNorm\n",
    ),
    (
        "models/transformers/triposg_transformer.py",
        "    FP32LayerNorm,\n    LayerNorm,\n)\n",
        "    FP32LayerNorm,\n)\nfrom torch.nn import LayerNorm\n",
    ),
]


def main(root: Path) -> None:
    patched = {}
    for rel, old, new in PATCHES:
        text = (root / rel).read_text(encoding="utf-8")
        count = text.count(old)
        if count != 1:
            raise SystemExit(f"{rel}: expected exactly one match for the patch target, found {count}")
        patched[rel] = text.replace(old, new)
    for rel, text in patched.items():
        (root / rel).write_text(text, encoding="utf-8")
        print(f"patched {rel}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
