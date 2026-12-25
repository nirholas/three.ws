"""Point TripoSG's LayerNorm imports at torch, applied at image build time.

TripoSG imports LayerNorm from diffusers.models.normalization, which diffusers
0.43 no longer exposes. On every torch this image can run it was an alias of
torch.nn.LayerNorm, so importing that directly changes nothing at runtime. Each
target must match exactly once, so an upstream change fails the build instead of
shipping an image whose pipeline cannot import.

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
    for rel, old, new in PATCHES:
        path = root / rel
        text = path.read_text()
        count = text.count(old)
        if count != 1:
            raise SystemExit(f"{rel}: expected exactly one match for the patch target, found {count}")
        path.write_text(text.replace(old, new))
        print(f"patched {rel}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
