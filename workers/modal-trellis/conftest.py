"""Let the tests import this folder and the worker it wraps."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
for path in (HERE, HERE.parent / "model-trellis"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))
