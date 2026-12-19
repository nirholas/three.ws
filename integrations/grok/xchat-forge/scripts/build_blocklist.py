"""Hash a plaintext word list into forge_bot/assets/blocklist.json.

The plaintext list is kept out of the repo; only SHA-256 digests of normalized tokens are
committed, so the source stays readable while the filter still matches exact (normalized)
tokens, including leetspeak and spaced-out spellings.

    python scripts/build_blocklist.py /path/to/words.txt
"""

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from forge_bot.textfilter import normalize_token  # noqa: E402

words = [w.strip() for w in Path(sys.argv[1]).read_text().splitlines() if w.strip() and not w.startswith("#")]
digests = sorted({hashlib.sha256(normalize_token(w).encode()).hexdigest() for w in words})
out = Path(__file__).resolve().parent.parent / "forge_bot" / "assets" / "blocklist.json"
out.write_text(json.dumps({"version": 1, "algo": "sha256(normalize_token)", "sha256": digests}, indent=0) + "\n")
print(f"wrote {len(digests)} digests to {out}")
