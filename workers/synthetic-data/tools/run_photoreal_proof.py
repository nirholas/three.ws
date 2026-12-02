"""Run the photoreal pass over a few images of a rendered dataset and print the alignment result.

Usage: COSMOS_URL=... COSMOS_KEY=... SAM2_CHECKPOINT=... python tools/run_photoreal_proof.py <dataset dir> [count]

The dataset dir must hold depth/ and instance/ (render a recipe with the depth and instance
channels). Writes photoreal/<name>.jpg for each image that passes the SAM 2 alignment gate.
"""
import json
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent.parent))
import photoreal  # noqa: E402


def main() -> int:
    if len(sys.argv) < 2 or not photoreal.configured():
        print(__doc__)
        return 2
    root = Path(sys.argv[1])
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    print(json.dumps(photoreal.run_pass(root, list(range(count)), 100, lambda i: f"{i:06d}"), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
